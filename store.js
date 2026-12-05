// Two stores with the same shape: a local JSON file, or Redis over REST (for Vercel, which has no disk).
// load() returns { ev, prev }. save() writes only if nobody else changed the event since, and says whether it did.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const indexKeys = (ev) => [`santa:host:${ev.hostToken}`, ...ev.people.map((p) => `santa:p:${p.token}`)];

export function fileStore(dir) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'events.json');
  const data = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { events: {} };
  const write = (ev) => {
    data.events[ev.id] = structuredClone(ev);
    writeFileSync(`${file}.tmp`, JSON.stringify(data), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  };
  const uses = new Map();
  return {
    async load(kind, token) {
      const found = Object.values(data.events).find((e) =>
        kind === 'host' ? e.hostToken === token : e.people.some((p) => p.token === token));
      return found && { ev: structuredClone(found), prev: JSON.stringify(found) };
    },
    async create(ev) { write(ev); },
    async save(ev, prev) {
      if (JSON.stringify(data.events[ev.id]) !== prev) return false;
      write(ev);
      return true;
    },
    async hit(key) {
      const recent = (uses.get(key) || []).filter((t) => t > Date.now() - 3600000);
      uses.set(key, [...recent, Date.now()]);
      return recent.length + 1;
    },
  };
}

// Compare and write in one step. KEYS: event, then index keys. ARGV: previous, next, id.
const SAVE = `if redis.call('get', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('set', KEYS[1], ARGV[2])
for i = 2, #KEYS do redis.call('set', KEYS[i], ARGV[3]) end
return 1`;

export function redisStore(url, secret) {
  const run = async (...command) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(10000),
    });
    const body = await res.json();
    if (!res.ok || body.error) throw new Error(`Redis: ${body.error || res.status}`);
    return body.result;
  };
  return {
    async load(kind, token) {
      const id = await run('GET', `santa:${kind}:${token}`);
      const prev = id && await run('GET', `santa:ev:${id}`);
      return prev ? { ev: JSON.parse(prev), prev } : undefined;
    },
    async create(ev) {
      await run('MSET', `santa:ev:${ev.id}`, JSON.stringify(ev), ...indexKeys(ev).flatMap((k) => [k, ev.id]));
    },
    async save(ev, prev) {
      const keys = [`santa:ev:${ev.id}`, ...indexKeys(ev)];
      return (await run('EVAL', SAVE, keys.length, ...keys, prev, JSON.stringify(ev), ev.id)) === 1;
    },
    async hit(key) {
      const n = await run('INCR', `santa:uses:${key}`);
      if (n === 1) await run('EXPIRE', `santa:uses:${key}`, 3600);
      return n;
    },
  };
}
