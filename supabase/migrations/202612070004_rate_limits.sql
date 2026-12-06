-- Phase 2 Migration 0004: Atomic persistent Postgres rate-limiting buckets & RPC
-- Order: 4 of 4
-- Strictly server-side (service_role only); zero anon or authenticated policies.

create table if not exists public.rate_limit_buckets (
  bucket_key text primary key check (char_length(trim(bucket_key)) between 1 and 200),
  window_started_at timestamptz not null,
  request_count integer not null check (request_count >= 0),
  updated_at timestamptz not null default timezone('utc', now())
);

alter table public.rate_limit_buckets enable row level security;
alter table public.rate_limit_buckets force row level security;

revoke all on public.rate_limit_buckets from public, anon, authenticated;
grant all on public.rate_limit_buckets to service_role;

create or replace function public.consume_rate_limit(
  p_bucket_key text,
  p_limit integer,
  p_window_seconds integer
)
returns table (
  allowed boolean,
  request_limit integer,
  remaining integer,
  reset_at timestamptz,
  retry_after_seconds integer
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_bucket public.rate_limit_buckets%rowtype;
  v_window_end timestamptz;
  v_next_count integer;
begin
  if char_length(trim(coalesce(p_bucket_key, ''))) = 0 then
    raise exception 'p_bucket_key is required'
      using errcode = '22023';
  end if;

  if p_limit is null or p_limit <= 0 or p_window_seconds is null or p_window_seconds <= 0 then
    raise exception 'p_limit and p_window_seconds must be positive integers'
      using errcode = '22023';
  end if;

  insert into public.rate_limit_buckets (bucket_key, window_started_at, request_count, updated_at)
  values (p_bucket_key, v_now, 0, v_now)
  on conflict (bucket_key) do nothing;

  select *
    into v_bucket
    from public.rate_limit_buckets rb
   where rb.bucket_key = p_bucket_key
   for update;

  v_window_end := v_bucket.window_started_at + make_interval(secs => p_window_seconds);

  if v_window_end <= v_now then
    v_bucket.window_started_at := v_now;
    v_bucket.request_count := 0;
    v_window_end := v_now + make_interval(secs => p_window_seconds);
  end if;

  if v_bucket.request_count >= p_limit then
    return query select
      false,
      p_limit,
      0,
      v_window_end,
      greatest(1, ceil(extract(epoch from (v_window_end - v_now)))::integer);
    return;
  end if;

  v_next_count := v_bucket.request_count + 1;

  update public.rate_limit_buckets rb
     set window_started_at = v_bucket.window_started_at,
         request_count = v_next_count,
         updated_at = v_now
   where rb.bucket_key = p_bucket_key;

  return query select
    true,
    p_limit,
    greatest(0, p_limit - v_next_count),
    v_window_end,
    0;
end;
$$;

revoke all on function public.consume_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, integer, integer) to service_role;
