// Runs the Vercel entry point against a stand-in for Redis REST.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

const db = new Map();
const redis = createServer(async (req, res) => {
  let raw = '';
  for await (const c of req) raw += c;
  const [cmd, ...a] = JSON.parse(raw);
  let result = null;
  if (cmd === 'GET') result = db.get(a[0]) ?? null;
  if (cmd === 'MSET') for (let i = 0; i < a.length; i += 2) db.set(a[i], a[i + 1]);
  if (cmd === 'EVAL') {
    const n = a[1];
    const keys = a.slice(2, 2 + n);
    const [prev, next, id] = a.slice(2 + n);
    result = db.get(keys[0]) === prev ? 1 : 0;
    if (result) { db.set(keys[0], next); keys.slice(1).forEach((k) => db.set(k, id)); }
  }
  res.end(JSON.stringify({ result }));
});
const listen = async (s) => { await new Promise((r) => s.listen(0, r)); return `http://127.0.0.1:${s.address().port}`; };

test('Vercel entry point: full flow on Redis, including writes at the same moment', async () => {
  process.env.KV_REST_API_URL = await listen(redis);
  process.env.KV_REST_API_TOKEN = 'test';
  const { default: handler } = await import('../api/index.js');
  // Like Vercel: the path arrives as ?route= and the body is already parsed.
  const fn = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    req.body = raw ? JSON.parse(raw) : undefined;
    req.url = `/api?route=${req.url.slice(5)}`;
    handler(req, res);
  });
  const base = await listen(fn);
  const call = async (path, method = 'GET', body) => {
    const res = await fetch(`${base}/api/${path}`, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  };
  const { hostToken } = await call('events', 'POST', { name: 'Party', budget: 500, date: '2099-12-24', names: ['A', 'B', 'C'], blocked: [] });
  const drawn = await call(`host/${hostToken}/draw`, 'POST', {});
  assert.equal(drawn.status, 200);
  const tokens = drawn.links.map((l) => l.path.slice(3));
  const results = await Promise.all(tokens.map((t, i) => call(`p/${t}/wishlist`, 'PUT', { items: [`wish ${i}`] })));
  assert.deepEqual(results.map((r) => r.status), [200, 200, 200]);
  for (const [i, t] of tokens.entries()) assert.deepEqual((await call(`p/${t}`)).wishlist, [`wish ${i}`]);
  assert.equal((await call('p/nope')).status, 404);
  fn.close();
  redis.close();
});
