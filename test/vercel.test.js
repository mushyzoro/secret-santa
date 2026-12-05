// Runs the Vercel entry point against a stand-in for Supabase.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

// Stand-in for Supabase's REST API.
const rows = [];
const supabase = createServer(async (req, res) => {
  let raw = '';
  for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : undefined;
  const url = new URL(req.url, 'http://x');
  const eq = (name) => url.searchParams.get(name)?.replace(/^eq\./, '');
  assert.equal(req.headers.apikey, 'sb_secret_test');
  let out = [];
  if (req.method === 'POST') { rows.push({ rev: 1, ...body }); out = [rows.at(-1)]; }
  if (req.method === 'GET') {
    const member = url.searchParams.get('tokens')?.match(/^cs\.\{"(.+)"\}$/)[1];
    out = rows.filter((r) => (member ? r.tokens.includes(member) : r.host_token === eq('host_token')));
  }
  if (req.method === 'PATCH') {
    const found = rows.find((r) => r.id === eq('id') && r.rev === Number(eq('rev')));
    if (found) out = [Object.assign(found, body)];
  }
  res.end(JSON.stringify(out));
});
const listen = async (s) => { await new Promise((r) => s.listen(0, r)); return `http://127.0.0.1:${s.address().port}`; };

test('Vercel entry point: full flow on Supabase, including writes at the same moment', async () => {
  process.env.SUPABASE_URL = await listen(supabase);
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_test';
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
  supabase.close();
});
