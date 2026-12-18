import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, extname } from 'node:path';
import { draw, explain } from './draw.js';
import { fileStore } from './store.js';
import { aiEnabled, rewordHint, giftIdeas } from './ai.js';

const root = dirname(fileURLToPath(import.meta.url));
const token = () => randomBytes(18).toString('base64url');
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: process.env.SANTA_TZ || 'Asia/Kolkata' }).format(new Date());

class Problem extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
const need = (ok, message, status = 400) => { if (!ok) throw new Problem(status, message); };
const clean = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

function parseSetup(body) {
  const name = clean(body.name, 60);
  need(name, 'Give your event a name.');
  const budget = Number(body.budget);
  need(Number.isInteger(budget) && budget >= 50 && budget <= 1000000, 'Set a budget between ₹50 and ₹10,00,000.');
  const date = clean(body.date, 10);
  need(/^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)), 'Pick a gift date.');
  need(date >= today(), "The gift date can't be in the past.");
  need(Array.isArray(body.names), 'Add some names.');
  const names = body.names.map((n) => clean(n, 40)).filter(Boolean);
  need(names.length >= 3, 'You need at least 3 people, or there is no secret.');
  need(names.length <= 100, 'The limit is 100 people.');
  need(new Set(names.map((n) => n.toLowerCase())).size === names.length,
    'Two people have the same name. Add an initial to tell them apart.');
  need(Array.isArray(body.blocked ?? []), 'Rules are not valid.');
  const seen = new Set();
  const blocked = [];
  for (const pair of body.blocked ?? []) {
    need(Array.isArray(pair) && pair.length === 2 && pair.every((i) => Number.isInteger(i) && i >= 0 && i < names.length)
      && pair[0] !== pair[1], 'Rules are not valid.');
    const [a, b] = [...pair].sort((x, y) => x - y);
    if (!seen.has(`${a}-${b}`)) { seen.add(`${a}-${b}`); blocked.push([a, b]); }
  }
  return { name, budget, date, names, blocked };
}

class Conflict extends Error {}

export function createHandler(store) {
  // Each request loads one event, so any server instance can answer it.
  const open = async (kind, t, missing) => {
    const rec = t && await store.load(kind, t);
    need(rec, missing, 404);
    const save = async () => { if (!await store.save(rec.ev, rec.prev)) throw new Conflict(); };
    return { ev: rec.ev, save };
  };
  const hostEvent = (t) => open('host', t, "This host link doesn't open any event.");
  const joinEvent = (t) => open('join', t, "This join link doesn't open any event. Ask your host for a new one.");
  const participant = async (t) => {
    const missing = "This secret link doesn't open anything.";
    const { ev, save } = await open('p', t, missing);
    const i = ev.people.findIndex((p) => p.token === t);
    need(i !== -1, missing, 404);
    return { ev, i, me: ev.people[i], save };
  };

  // What the host may see. Never assignments, wishlists or notes.
  const hostView = (ev) => ({
    name: ev.name, budget: ev.budget, date: ev.date, drawn: Boolean(ev.assign),
    names: ev.people.map((p) => p.name), blocked: ev.blocked,
    links: ev.assign ? ev.people.map((p) => ({ name: p.name, path: `/p/${p.token}` })) : [],
    joinPath: !ev.assign && ev.joinToken ? `/join/${ev.joinToken}` : null,
    listed: ev.listed !== false,
    revealOpen: Boolean(ev.assign) && today() >= ev.date,
  });

  // What one participant may see: their match, and two note threads with no sender identity.
  const personView = ({ ev, i, me }) => {
    const base = { event: ev.name, budget: ev.budget, date: ev.date, me: me.name, wishlist: me.wishlist, drawn: Boolean(ev.assign), ai: aiEnabled() };
    if (!ev.assign) return base;
    const to = ev.assign[i];
    const from = ev.assign.indexOf(i);
    const thread = (giver, mine) => ev.notes.filter((n) => n.giver === giver)
      .map((n) => ({ id: n.id, text: n.text, mine: n.by === mine }));
    return {
      ...base,
      match: { name: ev.people[to].name, wishlist: ev.people[to].wishlist },
      toMatch: thread(i, 'giver'),
      fromSanta: thread(from, 'match'),
    };
  };

  async function limitAi(t) {
    need(aiEnabled(), "The AI helper isn't switched on yet.", 503);
    need(await store.hit(t) <= 20, 'The elves need a break. Try again in an hour.', 429);
  }
  const callAi = async (fn) => {
    try { return await fn(); } catch (e) {
      console.error(e.message);
      throw new Problem(502, 'The AI helper got tangled in tinsel. Try again.');
    }
  };

  async function api(method, parts, body) {
    const [kind, t, action] = parts;
    if (kind === 'events' && method === 'GET' && !t) {
      // Public list for the home page: only what is needed to pick one, and only events people can still join.
      const now = today();
      const events = (await store.listOpen(now))
        .filter((e) => e.date >= now)
        .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name))
        .slice(0, 50)
        .map((e) => ({ name: e.name, date: e.date, budget: e.budget, path: `/join/${e.joinToken}` }));
      return { events };
    }
    if (kind === 'events' && method === 'POST' && !t) {
      const s = parseSetup(body);
      const id = token();
      const ev = {
        id, hostToken: token(), joinToken: token(), listed: true, name: s.name, budget: s.budget, date: s.date, blocked: s.blocked,
        people: s.names.map((name) => ({ name, token: token(), wishlist: [] })), assign: null, notes: [],
      };
      await store.create(ev);
      return { hostToken: ev.hostToken };
    }
    if (kind === 'host') {
      const { ev, save } = await hostEvent(t);
      if (method === 'GET' && !action) return hostView(ev);
      if (method === 'DELETE' && !action) {
        // Gone for good: the host link, the join link and every secret link stop working.
        await store.remove(ev.id);
        return { removed: true };
      }
      if (method === 'PUT' && !action) {
        need(!ev.assign, 'The draw is done, so the list is sealed.', 409);
        // People can join while the host edits. Don't let a save drop them without the host seeing.
        need(!Array.isArray(body.base) || body.base.join('\n') === ev.people.map((p) => p.name).join('\n'),
          'Someone joined while you were editing. Reload to see them, then save again.', 409);
        const s = parseSetup(body);
        Object.assign(ev, { name: s.name, budget: s.budget, date: s.date, blocked: s.blocked });
        ev.people = s.names.map((name) => ev.people.find((p) => p.name === name) || { name, token: token(), wishlist: [] });
        await save();
        return hostView(ev);
      }
      if (method === 'PUT' && action === 'listed') {
        // Hidden events drop off the home page list; their join link still works.
        need(!ev.assign, 'The draw is done, so the event is no longer listed.', 409);
        need(typeof body.listed === 'boolean', 'Choose whether to show the event.');
        ev.listed = body.listed;
        await save();
        return hostView(ev);
      }
      if (method === 'POST' && action === 'draw') {
        need(!ev.assign, 'The draw has already happened.', 409);
        const names = ev.people.map((p) => p.name);
        const result = draw(names.length, ev.blocked);
        if (!result) {
          const x = explain(names, ev.blocked);
          throw new Problem(422, x.why, { ask: x.ask });
        }
        ev.assign = result;
        await save();
        return hostView(ev);
      }
      if (method === 'GET' && action === 'reveal') {
        need(ev.assign, 'Run the draw first.', 409);
        need(today() >= ev.date, 'Reveal day is locked until the gift date.', 403);
        // Walk the gift chains so each reveal leads into the next.
        const pairs = [];
        const done = new Set();
        for (let s = 0; s < ev.people.length; s++) {
          for (let g = s; !done.has(g); g = ev.assign[g]) {
            done.add(g);
            pairs.push({ giver: ev.people[g].name, receiver: ev.people[ev.assign[g]].name });
          }
        }
        return { pairs };
      }
    }
    if (kind === 'join' && !action) {
      const { ev, save } = await joinEvent(t);
      if (method === 'GET') return { event: ev.name, budget: ev.budget, date: ev.date, open: !ev.assign };
      if (method === 'POST') {
        need(!ev.assign, 'The names have already been drawn, so this event is closed.', 409);
        const name = clean(body.name, 40);
        need(name, 'Tell us your name.');
        need(ev.people.length < 100, 'This event is full.', 409);
        need(!ev.people.some((p) => p.name.toLowerCase() === name.toLowerCase()),
          `Someone called ${name} is already in. Add an initial to tell you apart.`, 409);
        const person = { name, token: token(), wishlist: [] };
        ev.people.push(person);
        await save();
        return { name, path: `/p/${person.token}` };
      }
    }
    if (kind === 'p') {
      const who = await participant(t);
      const { ev, i, me, save } = who;
      if (method === 'GET' && !action) return personView(who);
      if (method === 'PUT' && action === 'wishlist') {
        need(Array.isArray(body.items) && body.items.length <= 3, 'Up to three wishes, please.');
        me.wishlist = body.items.map((x) => clean(x, 100)).filter(Boolean);
        await save();
        return personView(who);
      }
      need(ev.assign, "The draw hasn't happened yet.", 409);
      if (method === 'POST' && action === 'note') {
        const text = clean(body.text, 300);
        need(text, 'Write something first.');
        need(body.to === 'match' || body.to === 'santa', 'Choose who the note is for.');
        const giver = body.to === 'match' ? i : ev.assign.indexOf(i);
        const by = body.to === 'match' ? 'giver' : 'match';
        const thread = ev.notes.filter((n) => n.giver === giver);
        need(by === 'giver' || thread.some((n) => n.by === 'giver'), 'Wait for your Santa to write first.', 409);
        need(thread.filter((n) => n.by === by).length < 50, "That's plenty of notes for one season.", 429);
        ev.notes.push({ id: token(), giver, by, text });
        await save();
        return personView(who);
      }
      if (method === 'POST' && action === 'reword') {
        const text = clean(body.text, 300);
        need(text, 'Write a rough hint first.');
        await limitAi(t);
        return { text: await callAi(() => rewordHint(text)) };
      }
      if (method === 'POST' && action === 'ideas') {
        await limitAi(t);
        return { ideas: await callAi(() => giftIdeas(ev.people[ev.assign[i]].wishlist, ev.budget)) };
      }
    }
    throw new Problem(404, 'Nothing here.');
  }

  async function readBody(req) {
    need((req.headers['content-type'] || '').startsWith('application/json'), 'Send JSON.', 415);
    let body;
    try {
      if ('body' in req) body = req.body; // Vercel has already read and parsed it.
      else {
        const chunks = [];
        let size = 0;
        for await (const c of req) {
          size += c.length;
          need(size <= 50000, 'That is too much to send.', 413);
          chunks.push(c);
        }
        body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
      }
    } catch (e) {
      if (e instanceof Problem) throw e;
      need(false, 'Bad request.');
    }
    need(body && typeof body === 'object', 'Bad request.');
    need(JSON.stringify(body).length <= 50000, 'That is too much to send.', 413);
    return body;
  }

  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png' };
  const files = new Set(['index.html', 'app.js', 'style.css', 'logo.png','fonts/heading.woff2', 'fonts/body-400.woff2', 'fonts/body-700.woff2', 'fonts/body-800.woff2']);

  return async (req, res) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noindex');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'");
    const send = (status, obj) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(obj));
    };
    try {
      const url = new URL(req.url, 'http://x');
      // On Vercel the rewrite in vercel.json passes the API path as ?route=
      const route = url.searchParams.get('route');
      const path = route === null ? url.pathname : `/api/${route}`;
      if (path.startsWith('/api/')) {
        need(store, 'Storage is not set up yet. Add the Supabase settings to this project, then redeploy.', 503);
        const body = req.method === 'POST' || req.method === 'PUT' ? await readBody(req) : {};
        for (let attempt = 0; ; attempt++) {
          try {
            return send(200, await api(req.method, path.slice(5).split('/'), body));
          } catch (e) {
            if (!(e instanceof Conflict)) throw e;
            need(attempt < 5, 'Lots of elves at once. Please try again.', 409);
          }
        }
      }
      let name = path.slice(1);
      if (path === '/' || path === '/admin' || /^\/(host|p|join)\/[\w-]+$/.test(path)) name = 'index.html';
      if (!files.has(name)) { res.writeHead(404); return res.end('Not found'); }
      const content = await readFile(join(root, 'public', name));
      res.writeHead(200, { 'content-type': types[extname(name)], 'cache-control': name.startsWith('fonts/') || name === 'logo.png' ? 'max-age=604800' : 'no-cache' });
      res.end(content);
    } catch (e) {
      if (e instanceof Problem) return send(e.status, { error: e.message, ...e.extra });
      console.error(e);
      send(500, { error: 'Something broke. Please try again.' });
    }
  };
}

export function createApp({ dataDir = join(root, 'data') } = {}) {
  return createServer(createHandler(fileStore(dataDir)));
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const port = Number(process.env.PORT) || 3000;
  createApp({ dataDir: process.env.SANTA_DATA_DIR || join(root, 'data') })
    .listen(port, () => console.log(`Secret Santa is open on http://localhost:${port}  (AI ${aiEnabled() ? 'on' : 'off'})`));
}
