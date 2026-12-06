-- Phase 2 Migration 0003: Strict Row-Level Security (RLS), column grants & function execution privileges
-- Order: 3 of 4

alter table public.projects enable row level security;
alter table public.projects force row level security;

alter table public.website_revisions enable row level security;
alter table public.website_revisions force row level security;

alter table public.credit_accounts enable row level security;
alter table public.credit_accounts force row level security;

alter table public.credit_transactions enable row level security;
alter table public.credit_transactions force row level security;

-- Revoke baseline broad grants from public/anon/authenticated
revoke all on public.projects from public, anon, authenticated;
revoke all on public.website_revisions from public, anon, authenticated;
revoke all on public.credit_accounts from public, anon, authenticated;
revoke all on public.credit_transactions from public, anon, authenticated;

-- Least-privilege table grants for authenticated users (never direct mutations on credit tables or revisions)
grant select, insert, delete on public.projects to authenticated;
grant update (name, slug, business_profile_json, updated_at) on public.projects to authenticated;

grant select on public.website_revisions to authenticated;
grant select on public.credit_accounts to authenticated;
grant select on public.credit_transactions to authenticated;

-- Service role full access for trusted backend jobs/RPCs
grant all on public.projects to service_role;
grant all on public.website_revisions to service_role;
grant all on public.credit_accounts to service_role;
grant all on public.credit_transactions to service_role;

-- RLS Policies: projects (strict auth.uid() = user_id ownership)
create policy "projects_select_own"
  on public.projects
  for select
  to authenticated
  using (auth.uid() = user_id);

create policy "projects_insert_own"
  on public.projects
  for insert
  to authenticated
  with check (auth.uid() = user_id);

create policy "projects_update_own"
  on public.projects
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "projects_delete_own"
  on public.projects
  for delete
  to authenticated
  using (auth.uid() = user_id);

-- RLS Policies: website_revisions (must match BOTH revision user_id AND parent project user_id)
create policy "website_revisions_select_own"
  on public.website_revisions
  for select
  to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1
        from public.projects p
       where p.id = website_revisions.project_id
         and p.user_id = auth.uid()
    )
  );

-- RLS Policies: credit_accounts (read-only own balance; no client inserts/updates/deletes)
create policy "credit_accounts_select_own"
  on public.credit_accounts
  for select
  to authenticated
  using (auth.uid() = user_id);

-- RLS Policies: credit_transactions (read-only own ledger; no client inserts/updates/deletes)
create policy "credit_transactions_select_own"
  on public.credit_transactions
  for select
  to authenticated
  using (auth.uid() = user_id);

-- Lock down SECURITY DEFINER functions strictly
revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.prevent_project_owner_change() from public, anon, authenticated;
revoke all on function public.prevent_website_revision_update() from public, anon, authenticated;
revoke all on function public.verify_credit_transaction_project_owner() from public, anon, authenticated;

revoke all on function public.create_website_revision(uuid, jsonb, text, uuid, jsonb, uuid) from public, anon;
grant execute on function public.create_website_revision(uuid, jsonb, text, uuid, jsonb, uuid) to authenticated, service_role;

revoke all on function public.provision_initial_credits(uuid) from public, anon, authenticated;
grant execute on function public.provision_initial_credits(uuid) to service_role;

revoke all on function public.handle_new_auth_user() from public, anon, authenticated;
grant execute on function public.handle_new_auth_user() to service_role;

revoke all on function public.reserve_credits(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.reserve_credits(uuid, uuid, text, text) to service_role;

revoke all on function public.commit_credit_reservation(uuid, uuid) from public, anon, authenticated;
grant execute on function public.commit_credit_reservation(uuid, uuid) to service_role;

revoke all on function public.refund_credit_reservation(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.refund_credit_reservation(uuid, uuid, text) to service_role;
