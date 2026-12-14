-- Phase 5 (P5.1-P5.4) Migration: Private customer-assets storage bucket,
-- asset metadata, atomic storage quota accounting, RLS, storage policies & retention RPCs.
-- Additive migration only. Historical Phase 1-4 migrations remain unmodified.

-- ==========================================
-- 1. Private Supabase Storage Bucket
-- ==========================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'customer-assets',
  'customer-assets',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/avif']
)
on conflict (id) do update
  set public = false,
      file_size_limit = 5242880,
      allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/avif'];

-- ==========================================
-- 2. Strict Storage Object RLS Policies
-- ==========================================
-- Drop and recreate idempotently so migration is safely re-runnable
drop policy if exists "customer_assets_storage_select_own" on storage.objects;
create policy "customer_assets_storage_select_own"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'customer-assets'
    and auth.uid() is not null
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "customer_assets_storage_insert_own" on storage.objects;
create policy "customer_assets_storage_insert_own"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'customer-assets'
    and auth.uid() is not null
    and owner = auth.uid()
    and (storage.foldername(name))[1] = auth.uid()::text
    and name ~ ('^' || auth.uid()::text || '/[0-9a-fA-F-]{36}/original$')
  );

-- Note: authenticated role has NO direct UPDATE or DELETE on storage.objects.
-- Variant writes and verified lifecycle deletions execute strictly through trusted server handlers
-- after reference and quota safety checks.

-- ==========================================
-- 3. Customer Storage Quota Ledger (100 MB default per customer)
-- ==========================================
create table if not exists public.customer_storage_quotas (
  user_id uuid primary key references auth.users(id) on delete cascade,
  quota_limit_bytes bigint not null default 104857600 check (quota_limit_bytes > 0),
  used_bytes bigint not null default 0 check (used_bytes >= 0),
  reserved_bytes bigint not null default 0 check (reserved_bytes >= 0),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint chk_customer_quota_ceiling check (used_bytes + reserved_bytes <= quota_limit_bytes)
);

alter table public.customer_storage_quotas enable row level security;
alter table public.customer_storage_quotas force row level security;

revoke all on public.customer_storage_quotas from public, anon, authenticated;
grant select on public.customer_storage_quotas to authenticated;
grant all on public.customer_storage_quotas to service_role;

drop policy if exists "customer_storage_quotas_select_own" on public.customer_storage_quotas;
create policy "customer_storage_quotas_select_own"
  on public.customer_storage_quotas
  for select
  to authenticated
  using (auth.uid() = user_id);

create trigger trg_customer_storage_quotas_set_updated_at
  before update on public.customer_storage_quotas
  for each row
  execute function public.set_updated_at();

-- ==========================================
-- 4. Customer Assets Metadata Table
-- ==========================================
create table if not exists public.customer_assets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid null references public.projects(id) on delete set null,
  original_filename text not null check (char_length(trim(original_filename)) between 1 and 255),
  display_name text not null check (char_length(trim(display_name)) between 1 and 120),
  alt_text text not null default '' check (char_length(alt_text) <= 300),
  storage_bucket text not null default 'customer-assets',
  storage_path text not null unique,
  web_storage_path text null,
  thumb_storage_path text null,
  mime_type text not null check (
    mime_type in ('image/jpeg', 'image/png', 'image/webp', 'image/avif')
  ),
  file_size_bytes bigint not null check (file_size_bytes > 0 and file_size_bytes <= 5242880),
  web_size_bytes bigint null check (web_size_bytes is null or web_size_bytes > 0),
  thumb_size_bytes bigint null check (thumb_size_bytes is null or thumb_size_bytes > 0),
  total_stored_bytes bigint not null default 0 check (total_stored_bytes >= 0),
  reserved_bytes bigint not null default 0 check (reserved_bytes >= 0),
  width integer null check (width is null or width > 0),
  height integer null check (height is null or height > 0),
  asset_category text not null default 'photo' check (
    asset_category in ('logo', 'photo', 'hero', 'gallery', 'product', 'service', 'team', 'background', 'general')
  ),
  processing_status text not null default 'pending' check (
    processing_status in ('pending', 'processing', 'ready', 'failed')
  ),
  content_hash text null check (content_hash is null or content_hash ~ '^[a-f0-9]{64}$'),
  failure_reason text null,
  quota_released boolean not null default false,
  reservation_expires_at timestamptz not null default (timezone('utc', now()) + interval '15 minutes'),
  deleted_at timestamptz null,
  storage_deleted_at timestamptz null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint chk_customer_assets_storage_prefix check (
    storage_path = (owner_id::text || '/' || id::text || '/original')
  )
);

create index if not exists idx_customer_assets_owner_active
  on public.customer_assets (owner_id, created_at desc)
  where deleted_at is null;

create index if not exists idx_customer_assets_owner_project
  on public.customer_assets (owner_id, project_id, created_at desc)
  where deleted_at is null;

create index if not exists idx_customer_assets_owner_hash
  on public.customer_assets (owner_id, content_hash)
  where deleted_at is null and processing_status = 'ready';

create index if not exists idx_customer_assets_pending_expiry
  on public.customer_assets (owner_id, reservation_expires_at)
  where processing_status in ('pending', 'processing') and quota_released = false;

alter table public.customer_assets enable row level security;
alter table public.customer_assets force row level security;

revoke all on public.customer_assets from public, anon, authenticated;
grant select on public.customer_assets to authenticated;
grant all on public.customer_assets to service_role;

drop policy if exists "customer_assets_select_own" on public.customer_assets;
create policy "customer_assets_select_own"
  on public.customer_assets
  for select
  to authenticated
  using (auth.uid() = owner_id);

-- Enforce project ownership cleanly at the DB layer without cascading nullification on owner_id
create or replace function public.verify_customer_asset_project_owner()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.owner_id is distinct from coalesce(old.owner_id, new.owner_id) then
    raise exception 'Asset ownership cannot be transferred'
      using errcode = '42501';
  end if;

  if new.project_id is not null then
    if not exists (
      select 1
        from public.projects p
       where p.id = new.project_id
         and p.user_id = new.owner_id
    ) then
      raise exception 'Project does not belong to asset owner'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_customer_assets_verify_project_owner on public.customer_assets;
create trigger trg_customer_assets_verify_project_owner
  before insert or update on public.customer_assets
  for each row
  execute function public.verify_customer_asset_project_owner();

drop trigger if exists trg_customer_assets_set_updated_at on public.customer_assets;
create trigger trg_customer_assets_set_updated_at
  before update on public.customer_assets
  for each row
  execute function public.set_updated_at();

revoke all on function public.verify_customer_asset_project_owner() from public, anon, authenticated;

-- ==========================================
-- 5. Atomic Quota Reservation, Finalization, Release & Reference-Safe Delete RPCs
-- ==========================================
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
     returning ca.id, coalesce(ca.file_size_bytes, 0) as prev_reserved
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

create or replace function public.reserve_customer_asset_upload(
  p_owner_id uuid,
  p_asset_id uuid,
  p_project_id uuid,
  p_original_filename text,
  p_display_name text,
  p_mime_type text,
  p_file_size_bytes bigint,
  p_asset_category text,
  p_quota_limit_bytes bigint default 104857600,
  p_max_file_bytes bigint default 5242880,
  p_reserve_ttl_seconds integer default 900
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
  v_storage_path text;
  v_expires_at timestamptz;
begin
  if p_owner_id is null or p_asset_id is null then
    raise exception 'Owner and asset identifiers are required'
      using errcode = '22023';
  end if;

  if p_file_size_bytes is null or p_file_size_bytes <= 0 or p_file_size_bytes > p_max_file_bytes then
    raise exception 'File size exceeds allowed image limit'
      using errcode = '22023';
  end if;

  if p_mime_type not in ('image/jpeg', 'image/png', 'image/webp', 'image/avif') then
    raise exception 'Unsupported image format'
      using errcode = '22023';
  end if;

  if p_project_id is not null then
    if not exists (
      select 1
        from public.projects p
       where p.id = p_project_id
         and p.user_id = p_owner_id
    ) then
      raise exception 'PROJECT_NOT_FOUND'
        using errcode = 'P0002';
    end if;
  end if;

  insert into public.customer_storage_quotas (user_id, quota_limit_bytes, used_bytes, reserved_bytes, updated_at)
  values (p_owner_id, p_quota_limit_bytes, 0, 0, v_now)
  on conflict (user_id) do nothing;

  select *
    into v_quota
    from public.customer_storage_quotas q
   where q.user_id = p_owner_id
   for update;

  perform public.reconcile_expired_asset_reservations(p_owner_id, v_now);

  select *
    into v_quota
    from public.customer_storage_quotas q
   where q.user_id = p_owner_id;

  if (v_quota.used_bytes + v_quota.reserved_bytes + p_file_size_bytes) > v_quota.quota_limit_bytes then
    raise exception 'QUOTA_EXCEEDED'
      using errcode = 'P0001';
  end if;

  update public.customer_storage_quotas q
     set reserved_bytes = q.reserved_bytes + p_file_size_bytes,
         quota_limit_bytes = p_quota_limit_bytes,
         updated_at = v_now
   where q.user_id = p_owner_id;

  v_storage_path := p_owner_id::text || '/' || p_asset_id::text || '/original';
  v_expires_at := v_now + make_interval(secs => greatest(60, coalesce(p_reserve_ttl_seconds, 900)));

  insert into public.customer_assets (
    id,
    owner_id,
    project_id,
    original_filename,
    display_name,
    alt_text,
    storage_bucket,
    storage_path,
    mime_type,
    file_size_bytes,
    total_stored_bytes,
    reserved_bytes,
    asset_category,
    processing_status,
    quota_released,
    reservation_expires_at,
    created_at,
    updated_at
  )
  values (
    p_asset_id,
    p_owner_id,
    p_project_id,
    p_original_filename,
    p_display_name,
    '',
    'customer-assets',
    v_storage_path,
    p_mime_type,
    p_file_size_bytes,
    0,
    p_file_size_bytes,
    p_asset_category,
    'pending',
    false,
    v_expires_at,
    v_now,
    v_now
  )
  returning * into v_asset;

  return v_asset;
end;
$$;

revoke all on function public.reserve_customer_asset_upload(uuid, uuid, uuid, text, text, text, bigint, text, bigint, bigint, integer) from public, anon, authenticated;
grant execute on function public.reserve_customer_asset_upload(uuid, uuid, uuid, text, text, text, bigint, text, bigint, bigint, integer) to service_role;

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

  -- Idempotent completion check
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
    update public.customer_storage_quotas q
       set reserved_bytes = v_remaining_reserved,
           updated_at = v_now
     where q.user_id = p_owner_id;

    update public.customer_assets ca
       set processing_status = 'failed',
           failure_reason = 'Processed image variants exceed remaining storage quota.',
           reserved_bytes = 0,
           quota_released = true,
           updated_at = v_now
     where ca.id = p_asset_id;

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

create or replace function public.release_customer_asset_reservation(
  p_owner_id uuid,
  p_asset_id uuid,
  p_reason text default 'Upload failed or cancelled.'
)
returns public.customer_assets
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_asset public.customer_assets%rowtype;
begin
  perform 1
    from public.customer_storage_quotas q
   where q.user_id = p_owner_id
   for update;

  select *
    into v_asset
    from public.customer_assets ca
   where ca.id = p_asset_id
     and ca.owner_id = p_owner_id
   for update;

  if not found then
    raise exception 'ASSET_NOT_FOUND'
      using errcode = 'P0002';
  end if;

  if v_asset.processing_status = 'ready' or v_asset.quota_released = true then
    return v_asset;
  end if;

  if v_asset.reserved_bytes > 0 then
    update public.customer_storage_quotas q
       set reserved_bytes = greatest(0, q.reserved_bytes - v_asset.reserved_bytes),
           updated_at = v_now
     where q.user_id = p_owner_id;
  end if;

  update public.customer_assets ca
     set processing_status = 'failed',
         failure_reason = left(coalesce(nullif(trim(p_reason), ''), 'Upload validation failed.'), 300),
         reserved_bytes = 0,
         quota_released = true,
         updated_at = v_now
   where ca.id = p_asset_id
   returning * into v_asset;

  return v_asset;
end;
$$;

revoke all on function public.release_customer_asset_reservation(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.release_customer_asset_reservation(uuid, uuid, text) to service_role;

create or replace function public.is_customer_asset_referenced(
  p_owner_id uuid,
  p_asset_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select
    exists (
      select 1
        from public.website_revisions wr
       where wr.user_id = p_owner_id
         and jsonb_path_exists(
           wr.document_json,
           '$.** ? (@.assetId == $id)',
           jsonb_build_object('id', p_asset_id::text)
         )
    )
    or exists (
      select 1
        from public.projects pr
       where pr.user_id = p_owner_id
         and pr.business_profile_json is not null
         and jsonb_path_exists(
           pr.business_profile_json,
           '$.** ? (@.id == $id || @.assetId == $id || @.logoAssetId == $id)',
           jsonb_build_object('id', p_asset_id::text)
         )
    );
$$;

revoke all on function public.is_customer_asset_referenced(uuid, uuid) from public, anon, authenticated;
grant execute on function public.is_customer_asset_referenced(uuid, uuid) to service_role;

create or replace function public.archive_or_delete_customer_asset(
  p_owner_id uuid,
  p_asset_id uuid
)
returns table (
  action text,
  referenced boolean,
  paths_to_remove text[]
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_asset public.customer_assets%rowtype;
  v_is_referenced boolean;
  v_paths text[] := array[]::text[];
begin
  perform 1
    from public.customer_storage_quotas q
   where q.user_id = p_owner_id
   for update;

  select *
    into v_asset
    from public.customer_assets ca
   where ca.id = p_asset_id
     and ca.owner_id = p_owner_id
   for update;

  if not found then
    raise exception 'ASSET_NOT_FOUND'
      using errcode = 'P0002';
  end if;

  if v_asset.processing_status in ('pending', 'processing') and v_asset.quota_released = false then
    perform public.release_customer_asset_reservation(p_owner_id, p_asset_id, 'Deleted while upload pending.');
  end if;

  v_is_referenced := public.is_customer_asset_referenced(p_owner_id, p_asset_id);

  if v_is_referenced then
    update public.customer_assets ca
       set deleted_at = coalesce(ca.deleted_at, v_now),
           updated_at = v_now
     where ca.id = p_asset_id;

    return query select 'archived'::text, true, v_paths;
    return;
  end if;

  -- Unreferenced asset: collect non-null storage paths and release used_bytes idempotently
  if v_asset.storage_path is not null then
    v_paths := array_append(v_paths, v_asset.storage_path);
  end if;
  if v_asset.web_storage_path is not null then
    v_paths := array_append(v_paths, v_asset.web_storage_path);
  end if;
  if v_asset.thumb_storage_path is not null then
    v_paths := array_append(v_paths, v_asset.thumb_storage_path);
  end if;

  if v_asset.storage_deleted_at is null and v_asset.total_stored_bytes > 0 then
    update public.customer_storage_quotas q
       set used_bytes = greatest(0, q.used_bytes - v_asset.total_stored_bytes),
           updated_at = v_now
     where q.user_id = p_owner_id;
  end if;

  update public.customer_assets ca
     set deleted_at = coalesce(ca.deleted_at, v_now),
         storage_deleted_at = coalesce(ca.storage_deleted_at, v_now),
         updated_at = v_now
   where ca.id = p_asset_id;

  return query select 'deleted'::text, false, coalesce(v_paths, array[]::text[]);
end;
$$;

revoke all on function public.archive_or_delete_customer_asset(uuid, uuid) from public, anon, authenticated;
grant execute on function public.archive_or_delete_customer_asset(uuid, uuid) to service_role;
