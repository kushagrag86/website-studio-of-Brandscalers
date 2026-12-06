-- Phase 2 Migration 0001: Multi-tenant projects and immutable website revisions
-- Order: 1 of 4
-- Rollback note: Non-destructive additive schema; rollback requires explicitly dropping dependent triggers/functions/tables in reverse migration order (not automated on shared data).

create extension if not exists pgcrypto with schema extensions;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  new.updated_at := timezone('utc', now());
  return new;
end;
$$;

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 120),
  slug text not null unique check (
    slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
    and char_length(slug) between 2 and 80
  ),
  business_profile_json jsonb null check (
    business_profile_json is null or jsonb_typeof(business_profile_json) = 'object'
  ),
  status text not null default 'draft' check (status in ('draft', 'published')),
  active_draft_revision_id uuid null,
  published_revision_id uuid null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint uq_projects_id_user unique (id, user_id)
);

create index if not exists idx_projects_user_updated
  on public.projects (user_id, updated_at desc);

create trigger trg_projects_set_updated_at
  before update on public.projects
  for each row
  execute function public.set_updated_at();

create or replace function public.prevent_project_owner_change()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.user_id is distinct from old.user_id then
    raise exception 'Project ownership cannot be transferred'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger trg_projects_prevent_owner_change
  before update on public.projects
  for each row
  execute function public.prevent_project_owner_change();

create table if not exists public.website_revisions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  version_number integer not null check (version_number >= 1),
  document_json jsonb not null check (jsonb_typeof(document_json) = 'object'),
  change_source text not null check (
    change_source in ('ai_build', 'ai_edit', 'manual_edit', 'static_fallback', 'restore')
  ),
  is_published_snapshot boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  constraint uq_website_revisions_project_version unique (project_id, version_number),
  constraint uq_website_revisions_id_project unique (id, project_id),
  constraint fk_website_revisions_project_owner
    foreign key (project_id, user_id)
    references public.projects(id, user_id)
    on delete cascade
);

create index if not exists idx_website_revisions_project_version
  on public.website_revisions (project_id, version_number desc);

create index if not exists idx_website_revisions_user_project
  on public.website_revisions (user_id, project_id);

alter table public.projects
  add constraint fk_projects_active_draft_revision
    foreign key (active_draft_revision_id, id)
    references public.website_revisions(id, project_id)
    on delete no action
    deferrable initially deferred,
  add constraint fk_projects_published_revision
    foreign key (published_revision_id, id)
    references public.website_revisions(id, project_id)
    on delete no action
    deferrable initially deferred;

create or replace function public.prevent_website_revision_update()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  raise exception 'website_revisions rows are immutable and append-only'
    using errcode = '42501';
end;
$$;

create trigger trg_website_revisions_immutable
  before update on public.website_revisions
  for each row
  execute function public.prevent_website_revision_update();

-- Atomically appends the next sequential revision for an owned project and advances active_draft_revision_id
-- while leaving published_revision_id and status untouched.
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
    if p_user_id is null then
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
