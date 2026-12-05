-- Wickcheck: the reading cache and the counters behind the limits.
-- Stored: the card's fields by the image's hash, and per reading a salted hash of the network,
-- the time and the cost. Never an image, a name or a network address.
-- Run once in the Supabase SQL editor; running it again changes nothing.
-- The tables are reached only through the functions below, and only the server's secret key
-- (the service_role) may run them.

create table if not exists public.read_cache (
  image_hash text primary key,
  is_pnl_card boolean not null,
  fields jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists read_cache_created_at on public.read_cache (created_at);

create table if not exists public.read_events (
  id bigint generated always as identity primary key,
  client_key text not null,
  at timestamptz not null default now(),
  cost_usd numeric(12, 6) not null
);
create index if not exists read_events_client_at on public.read_events (client_key, at desc);
create index if not exists read_events_at on public.read_events (at desc);

alter table public.read_cache enable row level security;
alter table public.read_events enable row level security;
revoke all on public.read_cache, public.read_events from anon, authenticated;

-- Reserve one reading, or say why not: the total and the day's budget in dollars, everyone's
-- readings this minute, the network's readings this hour. A refused request is counted nowhere.
create or replace function public.take_read(
  p_client text,
  p_per_hour int,
  p_per_minute int,
  p_daily_usd numeric,
  p_total_usd numeric,
  p_reserve_usd numeric
) returns table (allowed boolean, reason text, event_id bigint)
language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
  v_day timestamptz := date_trunc('day', now() at time zone 'utc') at time zone 'utc';
begin
  -- One decision at a time: two server instances can never both take the last reading.
  perform pg_advisory_xact_lock(hashtext('wickcheck.take_read'));
  if (select coalesce(sum(e.cost_usd), 0) from read_events e) >= p_total_usd
     or (select coalesce(sum(e.cost_usd), 0) from read_events e where e.at >= v_day) >= p_daily_usd then
    return query select false, 'paused'::text, null::bigint;
    return;
  end if;
  if (select count(*) from read_events e where e.at > now() - interval '1 minute') >= p_per_minute then
    return query select false, 'busy'::text, null::bigint;
    return;
  end if;
  if (select count(*) from read_events e where e.client_key = p_client and e.at > now() - interval '1 hour') >= p_per_hour then
    return query select false, 'rate_limited'::text, null::bigint;
    return;
  end if;
  insert into read_events (client_key, cost_usd) values (p_client, p_reserve_usd) returning id into v_id;
  return query select true, null::text, v_id;
end $$;

-- What the reading really cost, in place of the reservation.
create or replace function public.settle_read(p_id bigint, p_cost_usd numeric)
returns void language sql security definer set search_path = public as $$
  update read_events set cost_usd = greatest(p_cost_usd, 0) where id = p_id;
$$;

create or replace function public.cached_read(p_hash text, p_max_age_hours int)
returns table (is_pnl_card boolean, fields jsonb)
language sql stable security definer set search_path = public as $$
  select c.is_pnl_card, c.fields from read_cache c
  where c.image_hash = p_hash and c.created_at > now() - make_interval(hours => p_max_age_hours);
$$;

create or replace function public.save_read(p_hash text, p_is_pnl_card boolean, p_fields jsonb)
returns void language sql security definer set search_path = public as $$
  insert into read_cache (image_hash, is_pnl_card, fields) values (p_hash, p_is_pnl_card, p_fields)
  on conflict (image_hash) do update set is_pnl_card = excluded.is_pnl_card, fields = excluded.fields, created_at = now();
  -- Readings older than two days are of no use to anyone.
  delete from read_cache where created_at < now() - interval '2 days';
$$;

revoke execute on function public.take_read(text, int, int, numeric, numeric, numeric) from public, anon, authenticated;
revoke execute on function public.settle_read(bigint, numeric) from public, anon, authenticated;
revoke execute on function public.cached_read(text, int) from public, anon, authenticated;
revoke execute on function public.save_read(text, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.take_read(text, int, int, numeric, numeric, numeric) to service_role;
grant execute on function public.settle_read(bigint, numeric) to service_role;
grant execute on function public.cached_read(text, int) to service_role;
grant execute on function public.save_read(text, boolean, jsonb) to service_role;
