-- Run once in Supabase: SQL Editor, New query, paste, Run. Safe to run again.
create table if not exists public.santa_events (
  id text primary key,
  rev integer not null default 1,
  host_token text not null unique,
  tokens text[] not null,
  data jsonb not null
);
create index if not exists santa_events_tokens on public.santa_events using gin (tokens);
-- Join links, so people can add themselves before the draw.
alter table public.santa_events add column if not exists join_token text unique;

create table if not exists public.santa_uses (
  key text not null,
  hour timestamptz not null,
  n integer not null,
  primary key (key, hour)
);

-- Counts AI button use per link per clock hour.
create or replace function public.santa_hit(k text) returns integer language sql as $$
  insert into public.santa_uses as u (key, hour, n) values (k, date_trunc('hour', now()), 1)
  on conflict (key, hour) do update set n = u.n + 1
  returning n;
$$;

-- Secrecy: only the server's secret key may touch these. The public key gets nothing.
alter table public.santa_events enable row level security;
alter table public.santa_uses enable row level security;
revoke all on public.santa_events, public.santa_uses from anon, authenticated;
revoke all on function public.santa_hit(text) from public, anon, authenticated;
grant all on public.santa_events, public.santa_uses to service_role;
grant execute on function public.santa_hit(text) to service_role;
