import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { draw, explain } from '../draw.js';
import { createApp } from '../server.js';

const valid = (res, n, blocked) => {
  assert.equal(new Set(res).size, n);
  res.forEach((r, g) => {
    assert.notEqual(r, g);
    assert.ok(!blocked.some(([a, b]) => (a === g && b === r) || (b === g && a === r)));
  });
};

test('random rule sets: draw is valid, and fails only when truly impossible', () => {
  const perms = (a) => (a.length ? a.flatMap((x, i) => perms(a.toSpliced(i, 1)).map((p) => [x, ...p])) : [[]]);
  for (let t = 0; t < 600; t++) {
    const n = 3 + (t % 4);
    const blocked = [];
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) if (Math.random() < 0.35) blocked.push([a, b]);
    const ok = (p) => p.every((r, g) => r !== g && !blocked.some(([a, b]) => (a === g && b === r) || (b === g && a === r)));
    const possible = perms([...Array(n).keys()]).some(ok);
    const res = draw(n, blocked);
    assert.equal(Boolean(res), possible);
    if (res) valid(res, n, blocked);
    else assert.ok(explain([...'ABCDEF'].slice(0, n), blocked).why);
  }
});

test('large and tight draws still work', () => {
  const blocked = [];
  for (let i = 0; i < 100; i += 2) blocked.push([i, i + 1]);
  valid(draw(100, blocked), 100, blocked);
});

test('every valid draw of 4 people is about equally likely', () => {
  const count = {};
  for (let i = 0; i < 18000; i++) { const k = draw(4, []).join(''); count[k] = (count[k] || 0) + 1; }
  assert.equal(Object.keys(count).length, 9);
  for (const c of Object.values(count)) assert.ok(c > 1700 && c < 2300, String(c));
});

test('full flow keeps the secret', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'santa-'));
  delete process.env.SANTA_ANTHROPIC_API_KEY;
  let server = createApp({ dataDir: dir });
  let base;
  const start = async () => { await new Promise((r) => server.listen(0, r)); base = `http://127.0.0.1:${server.address().port}`; };
  await start();
  const call = async (path, method = 'GET', body) => {
    const res = await fetch(`${base}/api/${path}`, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  };
  const setup = { name: 'Party', budget: 500, date: '2099-12-24', names: ['Asha', 'Ravi', 'Meena'], blocked: [[0, 1], [0, 2]] };
  const { hostToken } = await call('events', 'POST', setup);
  const h = `host/${hostToken}`;

  // The home page lists the open event, with nothing secret in it.
  const listed = await call('events');
  assert.deepEqual(listed.events, [{ name: 'Party', date: '2099-12-24', budget: 500, path: (await call(h)).joinPath }]);
  assert.ok(!JSON.stringify(listed).includes(hostToken));
  // The host can hide it from the list; the join link keeps working.
  assert.equal((await call(`${h}/listed`, 'PUT', { listed: 'no' })).status, 400);
  assert.equal((await call(`${h}/listed`, 'PUT', { listed: false })).listed, false);
  assert.deepEqual((await call('events')).events, []);
  assert.equal((await call(`join/${listed.events[0].path.slice(6)}`)).open, true);
  assert.equal((await call(`${h}/listed`, 'PUT', { listed: true })).listed, true);
  assert.equal((await call('events')).events.length, 1);

  // Dev registers with the join link instead of being typed in by the host.
  const j = `join/${(await call(h)).joinPath.slice(6)}`;
  assert.deepEqual(await call(j), { status: 200, event: 'Party', budget: 500, date: '2099-12-24', open: true });
  assert.ok(!JSON.stringify(await call(j)).match(/Asha|token/));
  const before = (await call(h)).names;
  const dev = await call(j, 'POST', { name: '  Dev ' });
  assert.equal(dev.name, 'Dev');
  assert.match(dev.path, /^\/p\/[\w-]+$/);
  assert.equal((await call(j, 'POST', { name: 'dev' })).status, 409);
  assert.equal((await call(j, 'POST', { name: ' ' })).status, 400);
  assert.equal((await call('join/nope')).status, 404);
  // A host save based on the list from before Dev joined must not drop Dev.
  assert.equal((await call(h, 'PUT', { ...setup, base: before })).status, 409);
  setup.names.push('Dev');
  setup.blocked.push([0, 3]);
  assert.equal((await call(h, 'PUT', { ...setup, base: [...before, 'Dev'] })).status, 200);

  const stuck = await call(`${h}/draw`, 'POST', {});
  assert.equal(stuck.status, 422);
  assert.match(stuck.error, /Asha/);
  assert.ok(stuck.ask);
  await call(h, 'PUT', { ...setup, blocked: [[0, 1]] });
  const drawn = await call(`${h}/draw`, 'POST', {});
  assert.equal(drawn.status, 200);
  assert.equal((await call(`${h}/draw`, 'POST', {})).status, 409);
  assert.equal((await call(h, 'PUT', setup)).status, 409);
  assert.equal((await call(j, 'POST', { name: 'Late' })).status, 409);
  assert.equal((await call(j)).open, false);
  assert.deepEqual((await call('events')).events, []);
  assert.equal((await call(`${h}/listed`, 'PUT', { listed: true })).status, 409);
  assert.equal(drawn.joinPath, null);
  assert.equal(drawn.links.find((l) => l.name === 'Dev').path, dev.path);
  assert.ok(!JSON.stringify(drawn).match(/assign|receiver|wishlist|notes/));
  assert.equal((await call(`${h}/reveal`)).status, 403);

  const tokens = Object.fromEntries(drawn.links.map((l) => [l.name, l.path.slice(3)]));
  const views = {};
  for (const [n, t] of Object.entries(tokens)) views[n] = await call(`p/${t}`);
  assert.equal(new Set(Object.values(views).map((v) => v.match.name)).size, 4);

  const target = views.Asha.match.name;
  await call(`p/${tokens[target]}/wishlist`, 'PUT', { items: ['Mug'] });
  assert.equal((await call(`p/${tokens[target]}/wishlist`, 'PUT', { items: ['a', 'b', 'c', 'd'] })).status, 400);
  assert.deepEqual((await call(`p/${tokens.Asha}`)).match.wishlist, ['Mug']);
  assert.equal((await call(`p/${tokens[target]}/note`, 'POST', { to: 'santa', text: 'hi' })).status, 409);
  await call(`p/${tokens.Asha}/note`, 'POST', { to: 'match', text: 'Do you like blue?' });
  const got = await call(`p/${tokens[target]}`);
  assert.deepEqual(got.fromSanta.map((n) => [n.text, n.mine]), [['Do you like blue?', false]]);
  assert.deepEqual(Object.keys(got.fromSanta[0]).sort(), ['id', 'mine', 'text']);
  await call(`p/${tokens[target]}/note`, 'POST', { to: 'santa', text: 'Yes!' });
  assert.equal((await call(`p/${tokens.Asha}`)).toMatch[1].text, 'Yes!');
  for (const [n, t] of Object.entries(tokens)) {
    if (n !== 'Asha' && n !== target) {
      const v = await call(`p/${t}`);
      assert.ok(![...v.toMatch, ...v.fromSanta].some((m) => m.text === 'Yes!'));
    }
  }
  assert.equal((await call(`p/${tokens.Asha}/ideas`, 'POST', {})).status, 503);
  assert.equal((await call('p/nope')).status, 404);
  assert.equal((await fetch(`${base}/data/events.json`)).status, 404);
  // The setup page lives on /admin; both it and the front page serve the app shell.
  for (const page of ['/', '/admin', '/join/abc']) assert.equal((await fetch(`${base}${page}`)).status, 200);
  assert.equal((await fetch(`${base}/admin/x`)).status, 404);

  // Survives a restart, and reveal opens on the gift date.
  server.close();
  const file = join(dir, 'events.json');
  writeFileSync(file, readFileSync(file, 'utf8').replace('2099-12-24', '2000-01-01'));
  server = createApp({ dataDir: dir });
  await start();
  const { pairs } = await call(`${h}/reveal`);
  assert.equal(pairs.length, 4);
  for (const p of pairs) assert.equal(views[p.giver].match.name, p.receiver);

  // Removing the event closes every link, and it survives a restart.
  assert.deepEqual(await call(h, 'DELETE'), { status: 200, removed: true });
  for (const path of [h, `p/${tokens.Asha}`, j]) assert.equal((await call(path)).status, 404);
  assert.equal((await call(h, 'DELETE')).status, 404);
  server.close();
  server = createApp({ dataDir: dir });
  await start();
  assert.equal((await call(h)).status, 404);
  server.close();
});
