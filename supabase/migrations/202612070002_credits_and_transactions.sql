-- Phase 2 Migration 0002: Customer credit accounts, transactions, signup provisioning & atomic credit RPCs
-- Order: 2 of 4
-- Strictly isolated from internal AI telemetry/provider USD tables (which belong to Phase 3 and must never be client-readable).

create table if not exists public.credit_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  balance integer not null default 0 check (balance >= 0),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create trigger trg_credit_accounts_set_updated_at
  before update on public.credit_accounts
  for each row
  execute function public.set_updated_at();

create table if not exists public.credit_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid null references public.projects(id) on delete set null,
  idempotency_key text not null check (char_length(trim(idempotency_key)) between 1 and 160),
  operation_type text not null check (
    operation_type in ('initial_grant', 'ai_build', 'ai_edit', 'static_fallback', 'refund', 'admin_adjustment')
  ),
  credits_delta integer not null,
  status text not null check (status in ('reserved', 'committed', 'rolled_back')),
  related_transaction_id uuid null references public.credit_transactions(id),
  created_at timestamptz not null default timezone('utc', now()),
  constraint uq_credit_transactions_user_idempotency unique (user_id, idempotency_key)
);

create index if not exists idx_credit_transactions_user_created
  on public.credit_transactions (user_id, created_at desc);

create unique index if not exists uq_credit_transactions_single_initial_grant
  on public.credit_transactions (user_id)
  where operation_type = 'initial_grant';

create unique index if not exists uq_credit_transactions_single_refund_per_tx
  on public.credit_transactions (related_transaction_id)
  where operation_type = 'refund' and related_transaction_id is not null;

-- Prevent cross-tenant project_id references in credit_transactions
create or replace function public.verify_credit_transaction_project_owner()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.project_id is not null then
    if not exists (
      select 1
        from public.projects p
       where p.id = new.project_id
         and p.user_id = new.user_id
    ) then
      raise exception 'Credit transaction project_id does not belong to user'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create trigger trg_credit_transactions_verify_project_owner
  before insert or update on public.credit_transactions
  for each row
  execute function public.verify_credit_transaction_project_owner();

-- Atomically and idempotently provision exactly 1,000 initial credits for a newly created Auth user.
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
  on conflict on constraint uq_credit_transactions_user_idempotency do nothing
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

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  perform public.provision_initial_credits(new.id);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_provision_credits on auth.users;
create trigger on_auth_user_created_provision_credits
  after insert on auth.users
  for each row
  execute function public.handle_new_auth_user();

-- Trusted server-only RPC: atomically reserve fixed billing credits (250 build / 2 ai_edit / 0 static_fallback)
create or replace function public.reserve_credits(
  p_user_id uuid,
  p_project_id uuid,
  p_operation_type text,
  p_idempotency_key text
)
returns table (
  transaction_id uuid,
  balance integer,
  credits_delta integer,
  status text,
  replayed boolean
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
declare
  v_cost integer;
  v_account public.credit_accounts%rowtype;
  v_existing public.credit_transactions%rowtype;
  v_new_tx public.credit_transactions%rowtype;
begin
  if p_user_id is null or char_length(trim(coalesce(p_idempotency_key, ''))) = 0 then
    raise exception 'user_id and idempotency_key are required'
      using errcode = '22023';
  end if;

  case p_operation_type
    when 'ai_build' then v_cost := 250;
    when 'ai_edit' then v_cost := 2;
    when 'static_fallback' then v_cost := 0;
    else
      raise exception 'Unsupported reservation operation_type: %', p_operation_type
        using errcode = '22023';
  end case;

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
    into v_existing
    from public.credit_transactions ct
   where ct.user_id = p_user_id
     and ct.idempotency_key = p_idempotency_key;

  if found then
    if v_existing.operation_type <> p_operation_type then
      raise exception 'Idempotency key already used for a different operation_type'
        using errcode = '23505';
    end if;
    return query select v_existing.id, v_account.balance, v_existing.credits_delta, v_existing.status, true;
    return;
  end if;

  if p_project_id is not null and not exists (
    select 1 from public.projects p where p.id = p_project_id and p.user_id = p_user_id
  ) then
    raise exception 'Project not found'
      using errcode = 'P0002';
  end if;

  if v_account.balance < v_cost then
    raise exception 'INSUFFICIENT_CREDITS'
      using errcode = 'P0001';
  end if;

  update public.credit_accounts ca
     set balance = ca.balance - v_cost,
         updated_at = timezone('utc', now())
   where ca.user_id = p_user_id
   returning * into v_account;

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
    p_project_id,
    p_idempotency_key,
    p_operation_type,
    -v_cost,
    'reserved'
  )
  returning * into v_new_tx;

  return query select v_new_tx.id, v_account.balance, v_new_tx.credits_delta, v_new_tx.status, false;
end;
$$;

-- Trusted server-only RPC: commit a reserved credit transaction (idempotent if already committed)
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

  select *
    into v_account
    from public.credit_accounts ca
   where ca.user_id = p_user_id
   for update;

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

-- Trusted server-only RPC: roll back and refund an un-committed credit reservation atomically
create or replace function public.refund_credit_reservation(
  p_transaction_id uuid,
  p_user_id uuid,
  p_idempotency_key text
)
returns table (
  refund_transaction_id uuid,
  balance integer,
  refunded_credits integer,
  replayed boolean
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
declare
  v_account public.credit_accounts%rowtype;
  v_tx public.credit_transactions%rowtype;
  v_existing_refund public.credit_transactions%rowtype;
  v_refund_amount integer;
  v_refund_tx public.credit_transactions%rowtype;
begin
  if p_user_id is null or p_transaction_id is null or char_length(trim(coalesce(p_idempotency_key, ''))) = 0 then
    raise exception 'user_id, transaction_id, and idempotency_key are required'
      using errcode = '22023';
  end if;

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
    into v_existing_refund
    from public.credit_transactions ct
   where ct.user_id = p_user_id
     and ct.idempotency_key = p_idempotency_key;

  if found then
    if v_existing_refund.operation_type <> 'refund' or v_existing_refund.related_transaction_id <> p_transaction_id then
      raise exception 'Idempotency key mismatch on refund'
        using errcode = '23505';
    end if;
    return query select v_existing_refund.id, v_account.balance, v_existing_refund.credits_delta, true;
    return;
  end if;

  select *
    into v_tx
    from public.credit_transactions ct
   where ct.id = p_transaction_id
     and ct.user_id = p_user_id
   for update;

  if not found then
    raise exception 'Original reservation transaction not found'
      using errcode = 'P0002';
  end if;

  if v_tx.operation_type not in ('ai_build', 'ai_edit') or v_tx.credits_delta >= 0 then
    raise exception 'Transaction is not refundable'
      using errcode = '22023';
  end if;

  if v_tx.status <> 'reserved' then
    raise exception 'Only reserved transactions can be refunded (current status: %)', v_tx.status
      using errcode = '22023';
  end if;

  v_refund_amount := abs(v_tx.credits_delta);

  update public.credit_transactions ct
     set status = 'rolled_back'
   where ct.id = v_tx.id;

  update public.credit_accounts ca
     set balance = ca.balance + v_refund_amount,
         updated_at = timezone('utc', now())
   where ca.user_id = p_user_id
   returning * into v_account;

  insert into public.credit_transactions (
    user_id,
    project_id,
    idempotency_key,
    operation_type,
    credits_delta,
    status,
    related_transaction_id
  )
  values (
    p_user_id,
    v_tx.project_id,
    p_idempotency_key,
    'refund',
    v_refund_amount,
    'committed',
    v_tx.id
  )
  returning * into v_refund_tx;

  return query select v_refund_tx.id, v_account.balance, v_refund_amount, false;
end;
$$;
