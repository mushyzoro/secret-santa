import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, extname } from 'node:path';
import { draw, explain } from './draw.js';
import { openStore } from './store.js';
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

export function createApp({ dataDir = join(root, 'data') } = {}) {
  const store = openStore(dataDir);
  const { events } = store.data;
  const aiUse = new Map();

  const hostEvent = (t) => {
    const ev = Object.values(events).find((e) => e.hostToken === t);
    need(ev, "This host link doesn't open any event.", 404);
    return ev;
  };
  const participant = (t) => {
    for (const ev of Object.values(events)) {
      const i = ev.people.findIndex((p) => p.token === t);
      if (i !== -1) return { ev, i, me: ev.people[i] };
    }
    throw new Problem(404, "This secret link doesn't open anything.");
  };

  // What the host may see. Never assignments, wishlists or notes.
  const hostView = (ev) => ({
    name: ev.name, budget: ev.budget, date: ev.date, drawn: Boolean(ev.assign),
    names: ev.people.map((p) => p.name), blocked: ev.blocked,
    links: ev.assign ? ev.people.map((p) => ({ name: p.name, path: `/p/${p.token}` })) : [],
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

  function limitAi(t) {
    need(aiEnabled(), "The AI helper isn't switched on yet.", 503);
    const hour = Date.now() - 3600000;
    const used = (aiUse.get(t) || []).filter((x) => x > hour);
    need(used.length < 20, 'The elves need a break. Try again in an hour.', 429);
    aiUse.set(t, [...used, Date.now()]);
  }
  const callAi = async (fn) => {
    try { return await fn(); } catch (e) {
      console.error(e.message);
      throw new Problem(502, 'The AI helper got tangled in tinsel. Try again.');
    }
  };

  async function api(method, parts, body) {
    const [kind, t, action] = parts;
    if (kind === 'events' && method === 'POST' && !t) {
      const s = parseSetup(body);
      need(Object.keys(events).length < 5000, 'This server is full.', 503);
      const id = token();
      events[id] = {
        id, hostToken: token(), name: s.name, budget: s.budget, date: s.date, blocked: s.blocked,
        people: s.names.map((name) => ({ name, token: token(), wishlist: [] })), assign: null, notes: [],
      };
      store.save();
      return { hostToken: events[id].hostToken };
    }
    if (kind === 'host') {
      const ev = hostEvent(t);
      if (method === 'GET' && !action) return hostView(ev);
      if (method === 'PUT' && !action) {
        need(!ev.assign, 'The draw is done, so the list is sealed.', 409);
        const s = parseSetup(body);
        Object.assign(ev, { name: s.name, budget: s.budget, date: s.date, blocked: s.blocked });
        ev.people = s.names.map((name) => ev.people.find((p) => p.name === name) || { name, token: token(), wishlist: [] });
        store.save();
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
        store.save();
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
    if (kind === 'p') {
      const who = participant(t);
      const { ev, i, me } = who;
      if (method === 'GET' && !action) return personView(who);
      if (method === 'PUT' && action === 'wishlist') {
        need(Array.isArray(body.items) && body.items.length <= 3, 'Up to three wishes, please.');
        me.wishlist = body.items.map((x) => clean(x, 100)).filter(Boolean);
        store.save();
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
        store.save();
        return personView(who);
      }
      if (method === 'POST' && action === 'reword') {
        const text = clean(body.text, 300);
        need(text, 'Write a rough hint first.');
        limitAi(t);
        return { text: await callAi(() => rewordHint(text)) };
      }
      if (method === 'POST' && action === 'ideas') {
        limitAi(t);
        return { ideas: await callAi(() => giftIdeas(ev.people[ev.assign[i]].wishlist, ev.budget)) };
      }
    }
    throw new Problem(404, 'Nothing here.');
  }

  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
  const files = new Set(['index.html', 'app.js', 'style.css', 'fonts/heading.woff2', 'fonts/body-400.woff2', 'fonts/body-700.woff2', 'fonts/body-800.woff2']);

  return createServer(async (req, res) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noindex');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'");
    const send = (status, obj) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(obj));
    };
    try {
      const path = new URL(req.url, 'http://x').pathname;
      if (path.startsWith('/api/')) {
        let body = {};
        if (req.method === 'POST' || req.method === 'PUT') {
          // Requiring JSON blocks cross-site form posts.
          need((req.headers['content-type'] || '').startsWith('application/json'), 'Send JSON.', 415);
          const chunks = [];
          let size = 0;
          for await (const c of req) {
            size += c.length;
            need(size <= 50000, 'That is too much to send.', 413);
            chunks.push(c);
          }
          try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { need(false, 'Bad request.'); }
          need(body && typeof body === 'object', 'Bad request.');
        }
        return send(200, await api(req.method, path.slice(5).split('/'), body));
      }
      let name = path.slice(1);
      if (path === '/' || /^\/(host|p)\/[\w-]+$/.test(path)) name = 'index.html';
      if (!files.has(name)) { res.writeHead(404); return res.end('Not found'); }
      const content = await readFile(join(root, 'public', name));
      res.writeHead(200, { 'content-type': types[extname(name)], 'cache-control': name.startsWith('fonts/') ? 'max-age=604800' : 'no-cache' });
      res.end(content);
    } catch (e) {
      if (e instanceof Problem) return send(e.status, { error: e.message, ...e.extra });
      console.error(e);
      send(500, { error: 'Something broke. Please try again.' });
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const port = Number(process.env.PORT) || 3000;
  createApp({ dataDir: process.env.SANTA_DATA_DIR || join(root, 'data') })
    .listen(port, () => console.log(`Secret Santa is open on http://localhost:${port}  (AI ${aiEnabled() ? 'on' : 'off'})`));
}
