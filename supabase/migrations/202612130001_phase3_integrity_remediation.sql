-- Phase 3 Integrity Remediation Migration
-- File: 202612130001_phase3_integrity_remediation.sql
--
-- Remediates:
--   REM-P1-01: Single-transaction settlement RPC finalize_generation_settlement() coupling
--              project creation/lock + immutable website_revisions insert + credit reservation commit +
--              generation_runs terminal state update + generation_stage_events audit insert.
--   REM-P1-02: Single-transaction state-machine RPC transition_generation_run_state() coupling
--              generation_runs update + generation_stage_events insert with DB state validation.
--   REM-P2-02: Append-only DELETE & cascade protection on internal accounting ledgers,
--              foreign-key hardening (ON DELETE RESTRICT on child ledger links, ON DELETE SET NULL
--              on user/credit pointers so user removal pseudonymizes rather than wiping ledgers),
--              and controlled retention maintenance RPC with minimum 365-day age policy.
--
-- Non-regression: Does not modify any Phase 2 migration or weaken RLS/grants.

-- ============================================================================
-- 1. Cascade & Foreign-Key Hardening on Phase 3 Accounting Tables
-- ============================================================================

-- Preserve generation_runs rows when an auth user or credit transaction is removed via GDPR/account closure
alter table public.generation_runs
  alter column user_id drop not null;

alter table public.generation_runs
  drop constraint if exists generation_runs_user_id_fkey;

alter table public.generation_runs
  add constraint generation_runs_user_id_fkey
  foreign key (user_id)
  references auth.users(id)
  on delete set null;

alter table public.generation_runs
  drop constraint if exists generation_runs_credit_transaction_id_fkey;

alter table public.generation_runs
  add constraint generation_runs_credit_transaction_id_fkey
  foreign key (credit_transaction_id)
  references public.credit_transactions(id)
  on delete set null;

-- Prevent cascading deletes from generation_runs or ai_usage_events into child ledger/audit tables
alter table public.generation_stage_events
  drop constraint if exists generation_stage_events_generation_run_id_fkey;

alter table public.generation_stage_events
  add constraint generation_stage_events_generation_run_id_fkey
  foreign key (generation_run_id)
  references public.generation_runs(id)
  on delete restrict;

alter table public.ai_usage_events
  drop constraint if exists ai_usage_events_generation_run_id_fkey;

alter table public.ai_usage_events
  add constraint ai_usage_events_generation_run_id_fkey
  foreign key (generation_run_id)
  references public.generation_runs(id)
  on delete restrict;

alter table public.ai_cost_events
  drop constraint if exists ai_cost_events_generation_run_id_fkey;

alter table public.ai_cost_events
  add constraint ai_cost_events_generation_run_id_fkey
  foreign key (generation_run_id)
  references public.generation_runs(id)
  on delete restrict;

alter table public.ai_cost_events
  drop constraint if exists ai_cost_events_usage_event_id_fkey;

alter table public.ai_cost_events
  add constraint ai_cost_events_usage_event_id_fkey
  foreign key (usage_event_id)
  references public.ai_usage_events(id)
  on delete restrict;

alter table public.generation_reconciliation_findings
  drop constraint if exists generation_reconciliation_findings_generation_run_id_fkey;

alter table public.generation_reconciliation_findings
  add constraint generation_reconciliation_findings_generation_run_id_fkey
  foreign key (generation_run_id)
  references public.generation_runs(id)
  on delete restrict;

-- ============================================================================
-- 2. Append-Only DELETE Protection, Finding Immutability & Retention Audit
-- ============================================================================

create or replace function public.prevent_immutable_accounting_delete()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if coalesce(pg_catalog.current_setting('app.allow_ledger_retention', true), '') = 'authorized_maintenance' then
    return old;
  end if;

  raise exception 'Accounting and audit ledger rows cannot be deleted outside controlled retention'
    using errcode = '42501';
end;
$$;

revoke all on function public.prevent_immutable_accounting_delete() from public, anon, authenticated;

drop trigger if exists trg_generation_runs_prevent_delete on public.generation_runs;
create trigger trg_generation_runs_prevent_delete
  before delete on public.generation_runs
  for each row
  execute function public.prevent_immutable_accounting_delete();

drop trigger if exists trg_generation_stage_events_prevent_delete on public.generation_stage_events;
create trigger trg_generation_stage_events_prevent_delete
  before delete on public.generation_stage_events
  for each row
  execute function public.prevent_immutable_accounting_delete();

drop trigger if exists trg_ai_usage_events_prevent_delete on public.ai_usage_events;
create trigger trg_ai_usage_events_prevent_delete
  before delete on public.ai_usage_events
  for each row
  execute function public.prevent_immutable_accounting_delete();

drop trigger if exists trg_ai_cost_events_prevent_delete on public.ai_cost_events;
create trigger trg_ai_cost_events_prevent_delete
  before delete on public.ai_cost_events
  for each row
  execute function public.prevent_immutable_accounting_delete();

drop trigger if exists trg_reconciliation_findings_prevent_delete on public.generation_reconciliation_findings;
create trigger trg_reconciliation_findings_prevent_delete
  before delete on public.generation_reconciliation_findings
  for each row
  execute function public.prevent_immutable_accounting_delete();

-- Protect reconciliation finding factual columns while permitting status triage updates
create or replace function public.prevent_reconciliation_finding_field_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.id is distinct from old.id
     or new.generation_run_id is distinct from old.generation_run_id
     or new.credit_transaction_id is distinct from old.credit_transaction_id
     or new.usage_event_id is distinct from old.usage_event_id
     or new.cost_event_id is distinct from old.cost_event_id
     or new.finding_code is distinct from old.finding_code
     or new.severity is distinct from old.severity
     or new.expected_state is distinct from old.expected_state
     or new.actual_state is distinct from old.actual_state
     or new.created_at is distinct from old.created_at then
    raise exception 'Reconciliation finding immutable evidence fields cannot be modified'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.prevent_reconciliation_finding_field_mutation() from public, anon, authenticated;
drop trigger if exists trg_reconciliation_findings_immutable_fields on public.generation_reconciliation_findings;
create trigger trg_reconciliation_findings_immutable_fields
  before update on public.generation_reconciliation_findings
  for each row
  execute function public.prevent_reconciliation_finding_field_mutation();

-- Revoke DELETE and TRUNCATE even from service_role on Phase 3 accounting/audit tables
revoke delete, truncate on public.generation_runs from public, anon, authenticated, service_role;
revoke delete, truncate on public.generation_stage_events from public, anon, authenticated, service_role;
revoke delete, truncate on public.ai_usage_events from public, anon, authenticated, service_role;
revoke delete, truncate on public.ai_cost_events from public, anon, authenticated, service_role;
revoke delete, truncate on public.generation_reconciliation_findings from public, anon, authenticated, service_role;

-- Retention execution audit table (append-only)
create table if not exists public.accounting_retention_audit (
  id uuid primary key default gen_random_uuid(),
  cutoff_timestamp timestamptz not null,
  reason text not null check (char_length(trim(reason)) between 5 and 300),
  executed_by text not null check (char_length(trim(executed_by)) between 2 and 120),
  deleted_findings integer not null default 0 check (deleted_findings >= 0),
  deleted_cost_events integer not null default 0 check (deleted_cost_events >= 0),
  deleted_usage_events integer not null default 0 check (deleted_usage_events >= 0),
  deleted_stage_events integer not null default 0 check (deleted_stage_events >= 0),
  deleted_runs integer not null default 0 check (deleted_runs >= 0),
  executed_at timestamptz not null default timezone('utc', now())
);

alter table public.accounting_retention_audit enable row level security;
alter table public.accounting_retention_audit force row level security;
revoke all on public.accounting_retention_audit from public, anon, authenticated;
grant select, insert on public.accounting_retention_audit to service_role;

create trigger trg_retention_audit_immutable_update
  before update on public.accounting_retention_audit
  for each row
  execute function public.prevent_immutable_accounting_update();

create trigger trg_retention_audit_immutable_delete
  before delete on public.accounting_retention_audit
  for each row
  execute function public.prevent_immutable_accounting_delete();

-- Controlled administrative retention RPC (not callable by anon, authenticated, or web service_role)
create or replace function public.purge_archived_accounting_before(
  p_cutoff timestamptz,
  p_reason text,
  p_operator text
)
returns public.accounting_retention_audit
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_findings_cnt integer := 0;
  v_cost_cnt integer := 0;
  v_usage_cnt integer := 0;
  v_stage_cnt integer := 0;
  v_runs_cnt integer := 0;
  v_audit public.accounting_retention_audit%rowtype;
begin
  if p_cutoff is null or p_cutoff > (v_now - interval '365 days') then
    raise exception 'Retention purge cutoff must be at least 365 days in the past'
      using errcode = '22023';
  end if;

  if char_length(trim(coalesce(p_reason, ''))) < 5 or char_length(trim(coalesce(p_operator, ''))) < 2 then
    raise exception 'Explicit retention reason and operator identity are required'
      using errcode = '22023';
  end if;

  perform pg_catalog.set_config('app.allow_ledger_retention', 'authorized_maintenance', true);

  with target_runs as (
    select id
      from public.generation_runs
     where completed_at is not null
       and completed_at < p_cutoff
       and state in ('SUCCEEDED', 'STATIC_FALLBACK_SUCCEEDED', 'FAILED', 'CANCELLED', 'REFUNDED')
  ),
  del_findings as (
    delete from public.generation_reconciliation_findings
     where generation_run_id in (select id from target_runs)
       and resolution_status = 'resolved'
     returning 1
  ),
  del_costs as (
    delete from public.ai_cost_events
     where generation_run_id in (select id from target_runs)
     returning 1
  ),
  del_usage as (
    delete from public.ai_usage_events
     where generation_run_id in (select id from target_runs)
     returning 1
  ),
  del_stage as (
    delete from public.generation_stage_events
     where generation_run_id in (select id from target_runs)
     returning 1
  ),
  del_runs as (
    delete from public.generation_runs gr
     where gr.id in (select id from target_runs)
       and not exists (select 1 from public.generation_reconciliation_findings f where f.generation_run_id = gr.id)
     returning 1
  )
  select
    (select count(*) from del_findings),
    (select count(*) from del_costs),
    (select count(*) from del_usage),
    (select count(*) from del_stage),
    (select count(*) from del_runs)
    into v_findings_cnt, v_cost_cnt, v_usage_cnt, v_stage_cnt, v_runs_cnt;

  insert into public.accounting_retention_audit (
    cutoff_timestamp,
    reason,
    executed_by,
    deleted_findings,
    deleted_cost_events,
    deleted_usage_events,
    deleted_stage_events,
    deleted_runs
  )
  values (
    p_cutoff,
    trim(p_reason),
    trim(p_operator),
    v_findings_cnt,
    v_cost_cnt,
    v_usage_cnt,
    v_stage_cnt,
    v_runs_cnt
  )
  returning * into v_audit;

  return v_audit;
end;
$$;

revoke all on function public.purge_archived_accounting_before(timestamptz, text, text)
  from public, anon, authenticated, service_role;

-- ============================================================================
-- 3. Atomic Generation State Transition RPC (REM-P1-02)
-- ============================================================================

create or replace function public.is_valid_generation_transition(
  p_from_state text,
  p_to_state text
)
returns boolean
language sql
immutable
set search_path = pg_catalog, public
as $$
  select case p_from_state
    when 'CREATED' then p_to_state in ('AUTHORIZED', 'FAILED', 'CANCELLED')
    when 'AUTHORIZED' then p_to_state in ('CREDITS_RESERVED', 'PERSISTING', 'STATIC_FALLBACK_SUCCEEDED', 'FAILED', 'CANCELLED')
    when 'CREDITS_RESERVED' then p_to_state in ('UNDERSTANDING', 'PROMPT_SYNTHESIS', 'SITE_PLANNING', 'SECTION_GENERATION', 'VALIDATING', 'STATIC_FALLBACK_SUCCEEDED', 'FAILED', 'CANCELLED', 'REFUNDED')
    when 'UNDERSTANDING' then p_to_state in ('PROMPT_SYNTHESIS', 'STATIC_FALLBACK_SUCCEEDED', 'FAILED', 'CANCELLED', 'REFUNDED')
    when 'PROMPT_SYNTHESIS' then p_to_state in ('SITE_PLANNING', 'STATIC_FALLBACK_SUCCEEDED', 'FAILED', 'CANCELLED', 'REFUNDED')
    when 'SITE_PLANNING' then p_to_state in ('SECTION_GENERATION', 'STATIC_FALLBACK_SUCCEEDED', 'FAILED', 'CANCELLED', 'REFUNDED')
    when 'SECTION_GENERATION' then p_to_state in ('ASSEMBLING', 'VALIDATING', 'STATIC_FALLBACK_SUCCEEDED', 'FAILED', 'CANCELLED', 'REFUNDED')
    when 'ASSEMBLING' then p_to_state in ('VALIDATING', 'STATIC_FALLBACK_SUCCEEDED', 'FAILED', 'CANCELLED', 'REFUNDED')
    when 'VALIDATING' then p_to_state in ('PERSISTING', 'STATIC_FALLBACK_SUCCEEDED', 'FAILED', 'CANCELLED', 'REFUNDED')
    when 'PERSISTING' then p_to_state in ('SUCCEEDED', 'STATIC_FALLBACK_SUCCEEDED', 'FAILED', 'CANCELLED', 'REFUNDED')
    when 'FAILED' then p_to_state in ('REFUNDED')
    when 'CANCELLED' then p_to_state in ('REFUNDED')
    else false
  end;
$$;

revoke all on function public.is_valid_generation_transition(text, text) from public, anon, authenticated;

create or replace function public.transition_generation_run_state(
  p_run_id uuid,
  p_to_state text,
  p_stage text,
  p_status text,
  p_expected_from_state text default null,
  p_project_id uuid default null,
  p_set_project_id boolean default false,
  p_revision_id uuid default null,
  p_set_revision_id boolean default false,
  p_credit_transaction_id uuid default null,
  p_set_credit_transaction_id boolean default false,
  p_error_code text default null,
  p_set_error_code boolean default false,
  p_safe_error_message text default null,
  p_set_safe_error_message boolean default false,
  p_diagnostics_json jsonb default null
)
returns public.generation_runs
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_run public.generation_runs%rowtype;
  v_from_state text;
  v_is_terminal boolean;
  v_now timestamptz := timezone('utc', now());
begin
  if p_run_id is null or char_length(trim(coalesce(p_to_state, ''))) = 0 or char_length(trim(coalesce(p_stage, ''))) = 0 then
    raise exception 'run_id, to_state, and stage are required'
      using errcode = '22023';
  end if;

  if p_status not in ('entered', 'succeeded', 'failed', 'skipped') then
    raise exception 'Invalid stage event status: %', p_status
      using errcode = '22023';
  end if;

  select *
    into v_run
    from public.generation_runs gr
   where gr.id = p_run_id
   for update;

  if not found then
    raise exception 'Generation run not found'
      using errcode = 'P0002';
  end if;

  v_from_state := v_run.state;

  if p_expected_from_state is not null and v_from_state <> p_expected_from_state then
    raise exception 'Generation run state conflict: expected % found %', p_expected_from_state, v_from_state
      using errcode = '40001';
  end if;

  if p_to_state <> v_from_state and not public.is_valid_generation_transition(v_from_state, p_to_state) then
    raise exception 'Invalid generation state transition from % to %', v_from_state, p_to_state
      using errcode = '22023';
  end if;

  v_is_terminal := p_to_state in ('SUCCEEDED', 'STATIC_FALLBACK_SUCCEEDED', 'FAILED', 'CANCELLED', 'REFUNDED');

  update public.generation_runs gr
     set state = p_to_state,
         project_id = case when p_set_project_id then p_project_id else gr.project_id end,
         revision_id = case when p_set_revision_id then p_revision_id else gr.revision_id end,
         credit_transaction_id = case when p_set_credit_transaction_id then p_credit_transaction_id else gr.credit_transaction_id end,
         error_code = case when p_set_error_code then p_error_code else gr.error_code end,
         safe_error_message = case when p_set_safe_error_message then p_safe_error_message else gr.safe_error_message end,
         completed_at = case when v_is_terminal then v_now else gr.completed_at end,
         updated_at = v_now
   where gr.id = p_run_id
   returning * into v_run;

  insert into public.generation_stage_events (
    generation_run_id,
    from_state,
    to_state,
    stage,
    status,
    error_code,
    diagnostics_json
  )
  values (
    p_run_id,
    v_from_state,
    p_to_state,
    p_stage,
    p_status,
    case when p_set_error_code then p_error_code else null end,
    p_diagnostics_json
  );

  return v_run;
end;
$$;

revoke all on function public.transition_generation_run_state(
  uuid, text, text, text, text, uuid, boolean, uuid, boolean, uuid, boolean, text, boolean, text, boolean, jsonb
) from public, anon, authenticated;

grant execute on function public.transition_generation_run_state(
  uuid, text, text, text, text, uuid, boolean, uuid, boolean, uuid, boolean, text, boolean, text, boolean, jsonb
) to service_role;

-- ============================================================================
-- 4. Atomic Revision Persistence + Credit Commit + Final Settlement RPC (REM-P1-01)
-- ============================================================================

create or replace function public.finalize_generation_settlement(
  p_run_id uuid,
  p_user_id uuid,
  p_expected_from_state text,
  p_target_final_state text,
  p_change_source text,
  p_document_json jsonb,
  p_stage text,
  p_project_id uuid default null,
  p_new_project_name text default null,
  p_new_project_slug text default null,
  p_business_profile_json jsonb default null,
  p_expected_active_revision_id uuid default null,
  p_credit_transaction_id uuid default null,
  p_diagnostics_json jsonb default null
)
returns table (
  project_id uuid,
  project_user_id uuid,
  project_name text,
  project_slug text,
  project_business_profile jsonb,
  project_status text,
  project_active_draft_revision_id uuid,
  project_published_revision_id uuid,
  project_created_at timestamptz,
  project_updated_at timestamptz,
  revision_id uuid,
  revision_version_number integer,
  revision_change_source text,
  revision_is_published_snapshot boolean,
  revision_created_at timestamptz,
  revision_document_json jsonb,
  credit_transaction_id uuid,
  credit_status text,
  credit_balance integer,
  run_id uuid
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
declare
  v_now timestamptz := timezone('utc', now());
  v_run public.generation_runs%rowtype;
  v_from_state text;
  v_project public.projects%rowtype;
  v_revision public.website_revisions%rowtype;
  v_next_version integer;
  v_account public.credit_accounts%rowtype;
  v_tx public.credit_transactions%rowtype;
  v_patched_doc jsonb;
  v_slug_candidate text;
begin
  if p_run_id is null or p_user_id is null or p_target_final_state not in ('SUCCEEDED', 'STATIC_FALLBACK_SUCCEEDED') then
    raise exception 'Invalid settlement parameters'
      using errcode = '22023';
  end if;

  if p_change_source not in ('ai_build', 'ai_edit', 'static_fallback') then
    raise exception 'Invalid settlement change_source: %', p_change_source
      using errcode = '22023';
  end if;

  if p_document_json is null or jsonb_typeof(p_document_json) <> 'object' then
    raise exception 'document_json must be a valid JSON object'
      using errcode = '22023';
  end if;

  -- 1. Lock generation run and validate pre-settlement state
  select *
    into v_run
    from public.generation_runs gr
   where gr.id = p_run_id
   for update;

  if not found or v_run.user_id is distinct from p_user_id then
    raise exception 'Generation run not found'
      using errcode = 'P0002';
  end if;

  v_from_state := v_run.state;

  if p_expected_from_state is not null and v_from_state <> p_expected_from_state then
    raise exception 'Generation run state conflict: expected % found %', p_expected_from_state, v_from_state
      using errcode = '40001';
  end if;

  if not public.is_valid_generation_transition(v_from_state, p_target_final_state) then
    raise exception 'Invalid settlement transition from % to %', v_from_state, p_target_final_state
      using errcode = '22023';
  end if;

  -- 2. Lock or create owned project with optimistic revision concurrency check
  if p_project_id is not null then
    select *
      into v_project
      from public.projects p
     where p.id = p_project_id
     for update;

    if not found or v_project.user_id <> p_user_id then
      raise exception 'Project not found'
        using errcode = 'P0002';
    end if;

    if p_expected_active_revision_id is not null
       and v_project.active_draft_revision_id is distinct from p_expected_active_revision_id then
      raise exception 'Revision conflict: a newer draft revision already exists'
        using errcode = '40001';
    end if;
  else
    v_slug_candidate := coalesce(nullif(trim(p_new_project_slug), ''), 'site-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
    insert into public.projects (
      user_id,
      name,
      slug,
      business_profile_json,
      status
    )
    values (
      p_user_id,
      coalesce(nullif(trim(p_new_project_name), ''), 'Generated Website'),
      v_slug_candidate,
      p_business_profile_json,
      'draft'
    )
    returning * into v_project;
  end if;

  -- Ensure document_json projectId strictly matches persisted project_id
  v_patched_doc := jsonb_set(p_document_json, '{projectId}', to_jsonb(v_project.id::text), true);

  -- 3. Append immutable website revision and advance active draft pointer
  select coalesce(max(wr.version_number), 0) + 1
    into v_next_version
    from public.website_revisions wr
   where wr.project_id = v_project.id;

  insert into public.website_revisions (
    project_id,
    user_id,
    version_number,
    document_json,
    change_source,
    is_published_snapshot
  )
  values (
    v_project.id,
    p_user_id,
    v_next_version,
    v_patched_doc,
    p_change_source,
    false
  )
  returning * into v_revision;

  update public.projects p
     set active_draft_revision_id = v_revision.id,
         business_profile_json = coalesce(p_business_profile_json, p.business_profile_json),
         updated_at = v_now
   where p.id = v_project.id
     and p.user_id = p_user_id
   returning * into v_project;

  -- 4. Settle credits atomically in uniform lock order (credit_accounts -> credit_transactions)
  select *
    into v_account
    from public.credit_accounts ca
   where ca.user_id = p_user_id
   for update;

  if not found then
    raise exception 'Credit account not found'
      using errcode = 'P0002';
  end if;

  if p_target_final_state = 'SUCCEEDED' then
    if p_credit_transaction_id is null then
      raise exception 'credit_transaction_id is required for SUCCEEDED settlement'
        using errcode = '22023';
    end if;

    select *
      into v_tx
      from public.credit_transactions ct
     where ct.id = p_credit_transaction_id
       and ct.user_id = p_user_id
     for update;

    if not found then
      raise exception 'Reserved credit transaction not found'
        using errcode = 'P0002';
    end if;

    if v_tx.status <> 'reserved' then
      raise exception 'Cannot commit credit transaction in status: %', v_tx.status
        using errcode = '22023';
    end if;

    if not (
      (v_run.operation_type = 'ai_build' and v_tx.operation_type = 'ai_build' and v_tx.credits_delta = -250)
      or
      (v_run.operation_type = 'ai_edit' and v_tx.operation_type = 'ai_edit' and v_tx.credits_delta = -2)
    ) then
      raise exception 'Credit transaction operation/amount mismatch for settlement'
        using errcode = '22023';
    end if;

    update public.credit_transactions ct
       set status = 'committed',
           project_id = coalesce(ct.project_id, v_project.id)
     where ct.id = v_tx.id
     returning * into v_tx;
  else
    -- Free static fallback must NEVER commit a negative paid credit charge
    if p_credit_transaction_id is not null then
      select *
        into v_tx
        from public.credit_transactions ct
       where ct.id = p_credit_transaction_id
         and ct.user_id = p_user_id
       for update;

      if not found or v_tx.status <> 'rolled_back' then
        raise exception 'Static fallback cannot settle with an un-refunded credit reservation'
          using errcode = '22023';
      end if;
    end if;
  end if;

  -- 5. Finalize generation run and insert stage audit event in the exact same transaction
  update public.generation_runs gr
     set state = p_target_final_state,
         project_id = v_project.id,
         revision_id = v_revision.id,
         completed_at = v_now,
         updated_at = v_now
   where gr.id = p_run_id
   returning * into v_run;

  insert into public.generation_stage_events (
    generation_run_id,
    from_state,
    to_state,
    stage,
    status,
    error_code,
    diagnostics_json
  )
  values (
    p_run_id,
    v_from_state,
    p_target_final_state,
    p_stage,
    'succeeded',
    v_run.error_code,
    p_diagnostics_json
  );

  return query select
    v_project.id,
    v_project.user_id,
    v_project.name,
    v_project.slug,
    v_project.business_profile_json,
    v_project.status,
    v_project.active_draft_revision_id,
    v_project.published_revision_id,
    v_project.created_at,
    v_project.updated_at,
    v_revision.id,
    v_revision.version_number,
    v_revision.change_source,
    v_revision.is_published_snapshot,
    v_revision.created_at,
    v_revision.document_json,
    v_tx.id,
    coalesce(v_tx.status, 'none'),
    v_account.balance,
    v_run.id;
end;
$$;

revoke all on function public.finalize_generation_settlement(
  uuid, uuid, text, text, text, jsonb, text, uuid, text, text, jsonb, uuid, uuid, jsonb
) from public, anon, authenticated;

grant execute on function public.finalize_generation_settlement(
  uuid, uuid, text, text, text, jsonb, text, uuid, text, text, jsonb, uuid, uuid, jsonb
) to service_role;
