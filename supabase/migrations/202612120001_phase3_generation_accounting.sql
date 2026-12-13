-- Phase 3 Additive Migration 0001: Generation Lifecycle, Internal AI Usage Ledger (System B),
-- Provider Expenditure Ledger (System C), Cross-Ledger Reconciliation & Strict Access Isolation.
--
-- Safety guarantees:
-- 1. Purely additive: does not alter or weaken existing Phase 2 tables, constraints, RLS, or credit RPCs.
-- 2. Strict internal privacy: ai_usage_events, ai_cost_events, generation_stage_events, and
--    generation_reconciliation_findings are restricted exclusively to service_role (zero anon/authenticated access).
-- 3. Immutable accounting: update operations on append-only telemetry tables are blocked at trigger level.

create or replace function public.prevent_immutable_accounting_update()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  raise exception 'Accounting and audit ledger rows are append-only and immutable'
    using errcode = '42501';
end;
$$;

-- ============================================================================
-- 1. Generation Runs (15-State Lifecycle + Request Idempotency Uniqueness)
-- ============================================================================
create table if not exists public.generation_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid null references public.projects(id) on delete set null,
  revision_id uuid null references public.website_revisions(id) on delete set null,
  credit_transaction_id uuid null references public.credit_transactions(id),
  operation_type text not null check (operation_type in ('ai_build', 'ai_edit', 'static_fallback')),
  idempotency_key text not null check (char_length(trim(idempotency_key)) between 1 and 160),
  request_payload_hash text not null check (char_length(trim(request_payload_hash)) between 16 and 128),
  state text not null check (
    state in (
      'CREATED',
      'AUTHORIZED',
      'CREDITS_RESERVED',
      'UNDERSTANDING',
      'PROMPT_SYNTHESIS',
      'SITE_PLANNING',
      'SECTION_GENERATION',
      'VALIDATING',
      'ASSEMBLING',
      'PERSISTING',
      'SUCCEEDED',
      'STATIC_FALLBACK_SUCCEEDED',
      'FAILED',
      'CANCELLED',
      'REFUNDED'
    )
  ),
  model_config_version text not null,
  error_code text null,
  safe_error_message text null,
  started_at timestamptz not null default timezone('utc', now()),
  completed_at timestamptz null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint uq_generation_runs_user_op_idempotency unique (user_id, operation_type, idempotency_key)
);

create index if not exists idx_generation_runs_user_created
  on public.generation_runs (user_id, created_at desc);

create index if not exists idx_generation_runs_project_created
  on public.generation_runs (project_id, created_at desc);

create trigger trg_generation_runs_set_updated_at
  before update on public.generation_runs
  for each row
  execute function public.set_updated_at();

-- ============================================================================
-- 2. Generation Stage Events (Internal State Machine Audit Log)
-- ============================================================================
create table if not exists public.generation_stage_events (
  id uuid primary key default gen_random_uuid(),
  generation_run_id uuid not null references public.generation_runs(id) on delete cascade,
  from_state text null,
  to_state text not null,
  stage text not null,
  status text not null check (status in ('entered', 'succeeded', 'failed', 'skipped')),
  error_code text null,
  diagnostics_json jsonb null,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_generation_stage_events_run
  on public.generation_stage_events (generation_run_id, created_at asc);

create trigger trg_generation_stage_events_immutable
  before update on public.generation_stage_events
  for each row
  execute function public.prevent_immutable_accounting_update();

-- ============================================================================
-- 3. System B — Actual AI Usage Events (INTERNAL ONLY)
-- ============================================================================
create table if not exists public.ai_usage_events (
  id uuid primary key default gen_random_uuid(),
  generation_run_id uuid null references public.generation_runs(id) on delete cascade,
  logical_request_id uuid not null,
  parent_request_id uuid null,
  attempt_number integer not null check (attempt_number >= 1),
  stage text not null,
  provider text not null check (provider = 'google-gemini'),
  model_id text not null,
  model_config_version text not null,
  provider_request_id text null,
  started_at timestamptz not null,
  completed_at timestamptz not null,
  duration_ms integer not null check (duration_ms >= 0),
  outcome text not null check (
    outcome in ('succeeded', 'failed', 'cancelled', 'timed_out', 'rate_limited', 'quota_exhausted')
  ),
  error_classification text null,
  prompt_tokens integer null check (prompt_tokens is null or prompt_tokens >= 0),
  candidates_tokens integer null check (candidates_tokens is null or candidates_tokens >= 0),
  thoughts_tokens integer null check (thoughts_tokens is null or thoughts_tokens >= 0),
  total_tokens integer null check (total_tokens is null or total_tokens >= 0),
  usage_source text not null check (usage_source in ('provider_reported', 'unavailable')),
  usage_availability_status text not null check (usage_availability_status in ('COMPLETE', 'PARTIAL', 'UNAVAILABLE')),
  pricing_version text null,
  created_at timestamptz not null default timezone('utc', now()),
  constraint uq_ai_usage_events_request_attempt unique (logical_request_id, attempt_number)
);

create index if not exists idx_ai_usage_events_run
  on public.ai_usage_events (generation_run_id, created_at asc);

create index if not exists idx_ai_usage_events_model_created
  on public.ai_usage_events (model_id, created_at desc);

create trigger trg_ai_usage_events_immutable
  before update on public.ai_usage_events
  for each row
  execute function public.prevent_immutable_accounting_update();

-- ============================================================================
-- 4. System C — Actual AI Provider Expenditure Events (INTERNAL ONLY)
-- ============================================================================
create table if not exists public.ai_cost_events (
  id uuid primary key default gen_random_uuid(),
  generation_run_id uuid null references public.generation_runs(id) on delete cascade,
  usage_event_id uuid not null references public.ai_usage_events(id) on delete cascade,
  provider text not null check (provider = 'google-gemini'),
  model_id text not null,
  pricing_version text not null,
  pricing_effective_date date not null,
  currency text not null default 'USD' check (currency = 'USD'),
  input_tokens_qty integer null check (input_tokens_qty is null or input_tokens_qty >= 0),
  output_tokens_qty integer null check (output_tokens_qty is null or output_tokens_qty >= 0),
  thinking_tokens_qty integer null check (thinking_tokens_qty is null or thinking_tokens_qty >= 0),
  input_unit_price_per_1m numeric(14,6) null check (input_unit_price_per_1m is null or input_unit_price_per_1m >= 0),
  output_unit_price_per_1m numeric(14,6) null check (output_unit_price_per_1m is null or output_unit_price_per_1m >= 0),
  input_cost_usd numeric(14,8) null check (input_cost_usd is null or input_cost_usd >= 0),
  output_cost_usd numeric(14,8) null check (output_cost_usd is null or output_cost_usd >= 0),
  other_cost_usd numeric(14,8) null check (other_cost_usd is null or other_cost_usd >= 0),
  total_known_cost_usd numeric(14,8) null check (total_known_cost_usd is null or total_known_cost_usd >= 0),
  cost_completeness text not null check (cost_completeness in ('COMPLETE', 'PARTIAL', 'UNAVAILABLE')),
  incompleteness_reason text null,
  calculated_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now()),
  constraint uq_ai_cost_events_usage_event unique (usage_event_id)
);

create index if not exists idx_ai_cost_events_run
  on public.ai_cost_events (generation_run_id, created_at asc);

create trigger trg_ai_cost_events_immutable
  before update on public.ai_cost_events
  for each row
  execute function public.prevent_immutable_accounting_update();

-- ============================================================================
-- 5. Cross-Ledger Reconciliation Findings (INTERNAL ONLY)
-- ============================================================================
create table if not exists public.generation_reconciliation_findings (
  id uuid primary key default gen_random_uuid(),
  generation_run_id uuid null references public.generation_runs(id) on delete cascade,
  credit_transaction_id uuid null references public.credit_transactions(id) on delete set null,
  usage_event_id uuid null references public.ai_usage_events(id) on delete set null,
  cost_event_id uuid null references public.ai_cost_events(id) on delete set null,
  finding_code text not null,
  severity text not null check (severity in ('P0', 'P1', 'P2')),
  expected_state text not null,
  actual_state text not null,
  resolution_status text not null default 'open' check (resolution_status in ('open', 'acknowledged', 'resolved')),
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_reconciliation_findings_status_created
  on public.generation_reconciliation_findings (resolution_status, created_at desc);

-- ============================================================================
-- 6. Strict RLS, Least-Privilege Grants & Internal Table Lockdown
-- ============================================================================
alter table public.generation_runs enable row level security;
alter table public.generation_runs force row level security;

alter table public.generation_stage_events enable row level security;
alter table public.generation_stage_events force row level security;

alter table public.ai_usage_events enable row level security;
alter table public.ai_usage_events force row level security;

alter table public.ai_cost_events enable row level security;
alter table public.ai_cost_events force row level security;

alter table public.generation_reconciliation_findings enable row level security;
alter table public.generation_reconciliation_findings force row level security;

-- Revoke ALL from public, anon, authenticated across all Phase 3 tables
revoke all on public.generation_runs from public, anon, authenticated;
revoke all on public.generation_stage_events from public, anon, authenticated;
revoke all on public.ai_usage_events from public, anon, authenticated;
revoke all on public.ai_cost_events from public, anon, authenticated;
revoke all on public.generation_reconciliation_findings from public, anon, authenticated;

-- Grant ONLY customer-safe status columns on generation_runs to authenticated users (read-only own rows)
grant select (
  id,
  user_id,
  project_id,
  revision_id,
  operation_type,
  state,
  safe_error_message,
  started_at,
  completed_at,
  created_at,
  updated_at
) on public.generation_runs to authenticated;

create policy "generation_runs_select_own_safe"
  on public.generation_runs
  for select
  to authenticated
  using (auth.uid() = user_id);

-- Internal telemetry tables have ZERO client/authenticated policies and ZERO client grants.
-- Service role retains backend administrative privileges.
grant all on public.generation_runs to service_role;
grant all on public.generation_stage_events to service_role;
grant all on public.ai_usage_events to service_role;
grant all on public.ai_cost_events to service_role;
grant all on public.generation_reconciliation_findings to service_role;

revoke all on function public.prevent_immutable_accounting_update() from public, anon, authenticated;
