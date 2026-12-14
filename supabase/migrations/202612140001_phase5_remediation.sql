-- Phase 5 Remediation Migration (B1–B4)
-- Additive forward migration only. Historical Phase 1–5 migrations remain unmodified.

-- 1. Fix lock ordering & reserved-bytes accounting in reconcile_expired_asset_reservations
create or replace function public.reconcile_expired_asset_reservations(
  p_user_id uuid,
  p_now timestamptz default timezone('utc', now())
)
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_released_sum bigint := 0;
begin
  if p_user_id is null then
    return 0;
  end if;

  -- Acquire quota lock first to match reserve/finalize/release/archive_or_delete lock ordering
  perform 1
    from public.customer_storage_quotas q
   where q.user_id = p_user_id
   for update;

  with expired as (
    update public.customer_assets ca
       set processing_status = 'failed',
           failure_reason = coalesce(ca.failure_reason, 'Upload authorization expired before finalization.'),
           quota_released = true,
           reserved_bytes = 0,
           updated_at = p_now
     where ca.owner_id = p_user_id
       and ca.quota_released = false
       and ca.processing_status in ('pending', 'processing')
       and ca.reservation_expires_at <= p_now
     returning ca.id, coalesce(ca.reserved_bytes, 0) as prev_reserved
  ),
  summed as (
    select coalesce(sum(prev_reserved), 0)::bigint as total_released
      from expired
  )
  select total_released into v_released_sum from summed;

  if v_released_sum > 0 then
    update public.customer_storage_quotas q
       set reserved_bytes = greatest(0, q.reserved_bytes - v_released_sum),
           updated_at = p_now
     where q.user_id = p_user_id;
  end if;

  return v_released_sum;
end;
$$;

revoke all on function public.reconcile_expired_asset_reservations(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.reconcile_expired_asset_reservations(uuid, timestamptz) to service_role;

-- 2. Clean finalize_customer_asset QUOTA_EXCEEDED branch (no dead rolled-back updates)
create or replace function public.finalize_customer_asset(
  p_owner_id uuid,
  p_asset_id uuid,
  p_mime_type text,
  p_actual_file_bytes bigint,
  p_web_storage_path text,
  p_web_size_bytes bigint,
  p_thumb_storage_path text,
  p_thumb_size_bytes bigint,
  p_width integer,
  p_height integer,
  p_content_hash text
)
returns public.customer_assets
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_quota public.customer_storage_quotas%rowtype;
  v_asset public.customer_assets%rowtype;
  v_total_stored bigint;
  v_remaining_reserved bigint;
begin
  select *
    into v_quota
    from public.customer_storage_quotas q
   where q.user_id = p_owner_id
   for update;

  if not found then
    raise exception 'ASSET_NOT_FOUND'
      using errcode = 'P0002';
  end if;

  select *
    into v_asset
    from public.customer_assets ca
   where ca.id = p_asset_id
     and ca.owner_id = p_owner_id
     and ca.deleted_at is null
   for update;

  if not found then
    raise exception 'ASSET_NOT_FOUND'
      using errcode = 'P0002';
  end if;

  if v_asset.processing_status = 'ready' then
    return v_asset;
  end if;

  if v_asset.processing_status = 'failed' then
    raise exception 'ASSET_FAILED'
      using errcode = '22023';
  end if;

  v_total_stored := greatest(1, p_actual_file_bytes + coalesce(p_web_size_bytes, 0) + coalesce(p_thumb_size_bytes, 0));
  v_remaining_reserved := greatest(0, v_quota.reserved_bytes - v_asset.reserved_bytes);

  if (v_quota.used_bytes + v_remaining_reserved + v_total_stored) > v_quota.quota_limit_bytes then
    raise exception 'QUOTA_EXCEEDED'
      using errcode = 'P0001';
  end if;

  update public.customer_storage_quotas q
     set reserved_bytes = v_remaining_reserved,
         used_bytes = q.used_bytes + v_total_stored,
         updated_at = v_now
   where q.user_id = p_owner_id;

  update public.customer_assets ca
     set mime_type = p_mime_type,
         file_size_bytes = p_actual_file_bytes,
         web_storage_path = p_web_storage_path,
         web_size_bytes = p_web_size_bytes,
         thumb_storage_path = p_thumb_storage_path,
         thumb_size_bytes = p_thumb_size_bytes,
         total_stored_bytes = v_total_stored,
         reserved_bytes = 0,
         quota_released = true,
         width = p_width,
         height = p_height,
         content_hash = p_content_hash,
         processing_status = 'ready',
         failure_reason = null,
         updated_at = v_now
   where ca.id = p_asset_id
   returning * into v_asset;

  return v_asset;
end;
$$;

revoke all on function public.finalize_customer_asset(uuid, uuid, text, bigint, text, bigint, text, bigint, integer, integer, text) from public, anon, authenticated;
grant execute on function public.finalize_customer_asset(uuid, uuid, text, bigint, text, bigint, text, bigint, integer, integer, text) to service_role;

-- 3. Checked finalization wrapper returning explicit concurrent replay status atomically
create or replace function public.finalize_customer_asset_checked(
  p_owner_id uuid,
  p_asset_id uuid,
  p_mime_type text,
  p_actual_file_bytes bigint,
  p_web_storage_path text,
  p_web_size_bytes bigint,
  p_thumb_storage_path text,
  p_thumb_size_bytes bigint,
  p_width integer,
  p_height integer,
  p_content_hash text
)
returns table (
  asset public.customer_assets,
  replayed boolean
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_existing_status text;
  v_res public.customer_assets%rowtype;
begin
  select ca.processing_status
    into v_existing_status
    from public.customer_assets ca
   where ca.id = p_asset_id
     and ca.owner_id = p_owner_id
     and ca.deleted_at is null
   for update;

  v_res := public.finalize_customer_asset(
    p_owner_id,
    p_asset_id,
    p_mime_type,
    p_actual_file_bytes,
    p_web_storage_path,
    p_web_size_bytes,
    p_thumb_storage_path,
    p_thumb_size_bytes,
    p_width,
    p_height,
    p_content_hash
  );

  return query select v_res, (v_existing_status = 'ready');
end;
$$;

revoke all on function public.finalize_customer_asset_checked(uuid, uuid, text, bigint, text, bigint, text, bigint, integer, integer, text) from public, anon, authenticated;
grant execute on function public.finalize_customer_asset_checked(uuid, uuid, text, bigint, text, bigint, text, bigint, integer, integer, text) to service_role;
