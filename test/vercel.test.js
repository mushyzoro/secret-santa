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
  if (req.method === 'GET' && url.searchParams.get('join_token') === 'not.is.null') {
    // The home page list: open events, only the selected fields.
    assert.match(url.searchParams.get('select'), /^joinToken:join_token,name:data->>name,date:data->>date,budget:data->budget$/);
    assert.equal(url.searchParams.get('or'), '(data->>listed.is.null,data->>listed.eq.true)');
    out = rows.filter((r) => r.join_token && !r.data.assign && r.data.listed !== false)
      .map((r) => ({ joinToken: r.join_token, name: r.data.name, date: r.data.date, budget: r.data.budget }));
  } else if (req.method === 'GET') {
    const member = url.searchParams.get('tokens')?.match(/^cs\.\{"(.+)"\}$/)[1];
    const join = eq('join_token');
    out = rows.filter((r) => (member ? r.tokens.includes(member) : join ? r.join_token === join : r.host_token === eq('host_token')));
  }
  if (req.method === 'DELETE') {
    const i = rows.findIndex((r) => r.id === eq('id'));
    if (i !== -1) out = rows.splice(i, 1);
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
  const { joinPath } = await call(`host/${hostToken}`);
  assert.deepEqual((await call('events')).events, [{ name: 'Party', date: '2099-12-24', budget: 500, path: joinPath }]);
  await call(`host/${hostToken}/listed`, 'PUT', { listed: false });
  assert.deepEqual((await call('events')).events, []);
  await call(`host/${hostToken}/listed`, 'PUT', { listed: true });
  const joined = await Promise.all(['D', 'E'].map((name) => call(`join/${joinPath.slice(6)}`, 'POST', { name })));
  assert.deepEqual(joined.map((r) => r.status), [200, 200]);
  const drawn = await call(`host/${hostToken}/draw`, 'POST', {});
  assert.equal(drawn.status, 200);
  assert.deepEqual(drawn.links.map((l) => l.name).sort(), ['A', 'B', 'C', 'D', 'E']);
  assert.deepEqual((await call('events')).events, []);
  const tokens = drawn.links.map((l) => l.path.slice(3));
  const results = await Promise.all(tokens.map((t, i) => call(`p/${t}/wishlist`, 'PUT', { items: [`wish ${i}`] })));
  assert.deepEqual(results.map((r) => r.status), [200, 200, 200, 200, 200]);
  for (const [i, t] of tokens.entries()) assert.deepEqual((await call(`p/${t}`)).wishlist, [`wish ${i}`]);
  assert.equal((await call('p/nope')).status, 404);
  assert.equal((await call(`host/${hostToken}`, 'DELETE')).removed, true);
  assert.equal(rows.length, 0);
  assert.equal((await call(`p/${tokens[0]}`)).status, 404);
  fn.close();
  supabase.close();
});
