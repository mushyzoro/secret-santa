// Two stores with the same shape: a local JSON file, or Supabase (for Vercel, which has no disk).
// load() returns { ev, prev }. save() writes only if nobody else changed the event since, and says whether it did.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function fileStore(dir) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'events.json');
  const data = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { events: {} };
  const flush = () => {
    writeFileSync(`${file}.tmp`, JSON.stringify(data), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  };
  const write = (ev) => { data.events[ev.id] = structuredClone(ev); flush(); };
  const uses = new Map();
  return {
    async load(kind, token) {
      const found = Object.values(data.events).find((e) =>
        kind === 'host' ? e.hostToken === token
          : kind === 'join' ? e.joinToken === token
            : e.people.some((p) => p.token === token));
      return found && { ev: structuredClone(found), prev: JSON.stringify(found) };
    },
    async listOpen(fromDate) {
      return Object.values(data.events)
        .filter((e) => !e.assign && e.joinToken && e.listed !== false && e.date >= fromDate)
        .map((e) => ({ name: e.name, date: e.date, budget: e.budget, joinToken: e.joinToken }));
    },
    async create(ev) { write(ev); },
    async remove(id) { delete data.events[id]; flush(); },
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

// Tables are in supabase/schema.sql. Uses Supabase's REST API, so there is nothing to install.
export function supabaseStore(url, secret) {
  const headers = { apikey: secret, 'content-type': 'application/json' };
  // Older service_role keys are JWTs and also go in Authorization. New sb_secret_ keys do not.
  if (secret.startsWith('eyJ')) headers.authorization = `Bearer ${secret}`;
  const call = async (path, method = 'GET', body) => {
    const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/${path}`, {
      method,
      headers: { ...headers, prefer: 'return=representation' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`Supabase ${res.status}: ${await res.text()}`);
    return res.json();
  };
  const row = (ev) => ({ host_token: ev.hostToken, join_token: ev.joinToken ?? null, tokens: ev.people.map((p) => p.token), data: ev });
  return {
    async load(kind, token) {
      // Tokens come from the web address, so accept only the characters we generate.
      if (!/^[\w-]+$/.test(token)) return undefined;
      const filter = kind === 'host' ? `host_token=eq.${token}`
        : kind === 'join' ? `join_token=eq.${token}`
          : `tokens=cs.{"${token}"}`;
      const [found] = await call(`santa_events?select=rev,data&${filter}`);
      return found && { ev: found.data, prev: found.rev };
    },
    async listOpen(fromDate) {
      // Select only the listed fields, never the event's other tokens.
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) return [];
      return call('santa_events?select=joinToken:join_token,name:data->>name,date:data->>date,budget:data->budget'
        + `&join_token=not.is.null&data->>assign=is.null&data->>date=gte.${fromDate}`
        + '&or=(data->>listed.is.null,data->>listed.eq.true)&order=data->>date&limit=200');
    },
    async create(ev) { await call('santa_events', 'POST', { id: ev.id, ...row(ev) }); },
    async remove(id) { await call(`santa_events?id=eq.${encodeURIComponent(id)}`, 'DELETE'); },
    async save(ev, rev) {
      // Updates only if the revision is unchanged since it was read.
      const changed = await call(`santa_events?id=eq.${ev.id}&rev=eq.${rev}`, 'PATCH', { rev: rev + 1, ...row(ev) });
      return changed.length === 1;
    },
    async hit(key) { return call('rpc/santa_hit', 'POST', { k: key }); },
  };
}
