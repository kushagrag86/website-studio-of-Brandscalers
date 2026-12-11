-- Phase 2 Forward Migration 0005: Security audit hardening
-- Fixes:
-- 1. Uniform lock acquisition order in commit_credit_reservation (credit_accounts -> credit_transactions) to prevent deadlocks.
-- 2. Partial-index conflict safety in provision_initial_credits (ON CONFLICT DO NOTHING with #variable_conflict use_column).
-- 3. Explicit service_role check in create_website_revision when auth.uid() is NULL.
-- 4. Rate-limit bucket expires_at tracking and bounded expired-row cleanup in consume_rate_limit.

alter table public.rate_limit_buckets
  add column if not exists expires_at timestamptz not null default (timezone('utc', now()) + interval '1 hour');

create index if not exists idx_rate_limit_buckets_expires_at
  on public.rate_limit_buckets (expires_at);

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
#variable_conflict use_column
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

  -- Bounded opportunistic cleanup of expired buckets (>1h past window expiry)
  delete from public.rate_limit_buckets rb_old
   where rb_old.bucket_key in (
     select rb_exp.bucket_key
       from public.rate_limit_buckets rb_exp
      where rb_exp.expires_at <= (v_now - interval '1 hour')
        and rb_exp.bucket_key <> p_bucket_key
      limit 50
   );

  insert into public.rate_limit_buckets (
    bucket_key,
    window_started_at,
    request_count,
    updated_at,
    expires_at
  )
  values (
    p_bucket_key,
    v_now,
    0,
    v_now,
    v_now + make_interval(secs => p_window_seconds)
  )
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
         updated_at = v_now,
         expires_at = v_window_end
   where rb.bucket_key = p_bucket_key;

  return query select
    true,
    p_limit,
    greatest(0, p_limit - v_next_count),
    v_window_end,
    0;
end;
$$;

create or replace function public.provision_initial_credits(p_user_id uuid)
returns table (
  user_id uuid,
  balance integer,
  granted boolean
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
declare
  v_account public.credit_accounts%rowtype;
  v_inserted_tx_id uuid;
begin
  if p_user_id is null then
    raise exception 'p_user_id is required'
      using errcode = '22023';
  end if;

  insert into public.credit_accounts (user_id, balance)
  values (p_user_id, 0)
  on conflict on constraint credit_accounts_pkey do nothing;

  select *
    into v_account
    from public.credit_accounts ca
   where ca.user_id = p_user_id
   for update;

  -- Catch conflict across BOTH (user_id, idempotency_key) and partial initial_grant unique index
  insert into public.credit_transactions (
    user_id,
    project_id,
    idempotency_key,
    operation_type,
    credits_delta,
    status
  )
  values (
    p_user_id,
    null,
    'initial_grant:' || p_user_id::text,
    'initial_grant',
    1000,
    'committed'
  )
  on conflict do nothing
  returning id into v_inserted_tx_id;

  if v_inserted_tx_id is not null then
    update public.credit_accounts ca
       set balance = ca.balance + 1000,
           updated_at = timezone('utc', now())
     where ca.user_id = p_user_id
     returning * into v_account;

    return query select v_account.user_id, v_account.balance, true;
    return;
  end if;

  return query select v_account.user_id, v_account.balance, false;
end;
$$;

create or replace function public.commit_credit_reservation(
  p_transaction_id uuid,
  p_user_id uuid
)
returns table (
  transaction_id uuid,
  balance integer,
  status text,
  replayed boolean
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
declare
  v_tx public.credit_transactions%rowtype;
  v_account public.credit_accounts%rowtype;
begin
  -- Lock credit_accounts BEFORE credit_transactions to match reserve_credits / refund_credit_reservation lock order
  select *
    into v_account
    from public.credit_accounts ca
   where ca.user_id = p_user_id
   for update;

  if not found then
    raise exception 'Credit account not found'
      using errcode = 'P0002';
  end if;

  select *
    into v_tx
    from public.credit_transactions ct
   where ct.id = p_transaction_id
     and ct.user_id = p_user_id
   for update;

  if not found then
    raise exception 'Credit transaction not found'
      using errcode = 'P0002';
  end if;

  if v_tx.status = 'committed' then
    return query select v_tx.id, v_account.balance, v_tx.status, true;
    return;
  end if;

  if v_tx.status <> 'reserved' then
    raise exception 'Cannot commit credit transaction in status: %', v_tx.status
      using errcode = '22023';
  end if;

  update public.credit_transactions ct
     set status = 'committed'
   where ct.id = v_tx.id
   returning * into v_tx;

  return query select v_tx.id, v_account.balance, v_tx.status, false;
end;
$$;

create or replace function public.create_website_revision(
  p_project_id uuid,
  p_document_json jsonb,
  p_change_source text,
  p_expected_active_revision_id uuid default null,
  p_business_profile_json jsonb default null,
  p_user_id uuid default null
)
returns public.website_revisions
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_caller_uid uuid := auth.uid();
  v_caller_role text := coalesce(auth.role(), pg_catalog.current_setting('role', true), '');
  v_effective_user_id uuid;
  v_project public.projects%rowtype;
  v_next_version integer;
  v_revision public.website_revisions%rowtype;
begin
  if v_caller_uid is not null then
    if p_user_id is not null and p_user_id <> v_caller_uid then
      raise exception 'Forbidden: caller identity mismatch'
        using errcode = '42501';
    end if;
    v_effective_user_id := v_caller_uid;
  else
    if v_caller_role <> 'service_role' or p_user_id is null then
      raise exception 'Authentication required'
        using errcode = '28000';
    end if;
    v_effective_user_id := p_user_id;
  end if;

  if p_change_source not in ('ai_build', 'ai_edit', 'manual_edit', 'static_fallback', 'restore') then
    raise exception 'Invalid revision change_source'
      using errcode = '22023';
  end if;

  if p_document_json is null or jsonb_typeof(p_document_json) <> 'object' then
    raise exception 'document_json must be a JSON object'
      using errcode = '22023';
  end if;

  select *
    into v_project
    from public.projects
   where id = p_project_id
   for update;

  if not found or v_project.user_id <> v_effective_user_id then
    raise exception 'Project not found'
      using errcode = 'P0002';
  end if;

  if p_expected_active_revision_id is not null
     and v_project.active_draft_revision_id is distinct from p_expected_active_revision_id then
    raise exception 'Revision conflict: a newer draft revision already exists'
      using errcode = '40001';
  end if;

  select coalesce(max(version_number), 0) + 1
    into v_next_version
    from public.website_revisions
   where project_id = p_project_id;

  insert into public.website_revisions (
    project_id,
    user_id,
    version_number,
    document_json,
    change_source,
    is_published_snapshot
  )
  values (
    p_project_id,
    v_effective_user_id,
    v_next_version,
    p_document_json,
    p_change_source,
    false
  )
  returning * into v_revision;

  update public.projects
     set active_draft_revision_id = v_revision.id,
         business_profile_json = coalesce(p_business_profile_json, business_profile_json),
         updated_at = timezone('utc', now())
   where id = p_project_id
     and user_id = v_effective_user_id;

  return v_revision;
end;
$$;

-- Reassert strict execution privileges on all updated functions
revoke all on function public.consume_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, integer, integer) to service_role;

revoke all on function public.provision_initial_credits(uuid) from public, anon, authenticated;
grant execute on function public.provision_initial_credits(uuid) to service_role;

revoke all on function public.commit_credit_reservation(uuid, uuid) from public, anon, authenticated;
grant execute on function public.commit_credit_reservation(uuid, uuid) to service_role;

revoke all on function public.create_website_revision(uuid, jsonb, text, uuid, jsonb, uuid) from public, anon;
grant execute on function public.create_website_revision(uuid, jsonb, text, uuid, jsonb, uuid) to authenticated, service_role;
