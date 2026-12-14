import fs from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';

const MIGRATIONS_DIR = path.resolve(__dirname, '../supabase/migrations');

function readAllMigrations(): Array<{ file: string; sql: string }> {
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  return files.map((file) => ({
    file,
    sql: fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'),
  }));
}

describe('Phase 2: SQL Migration Structure, RLS & Security Definer Static Audit', () => {
  const migrations = readAllMigrations();
  const combinedSql = migrations.map((m) => m.sql).join('\n\n');

  it('orders versioned SQL migrations sequentially across Phase 2 and Phase 3 additive files', () => {
    expect(migrations.map((m) => m.file)).toEqual([
      '202612070001_projects_and_revisions.sql',
      '202612070002_credits_and_transactions.sql',
      '202612070003_rls_and_grants.sql',
      '202612070004_rate_limits.sql',
      '202612070005_audit_hardening.sql',
      '202612120001_phase3_generation_accounting.sql',
      '202612130001_phase3_integrity_remediation.sql',
      '202612130002_phase5_customer_assets.sql',
      '202612140001_phase5_remediation.sql',
    ]);
  });

  it('enables and forces RLS on all customer and server-side rate-limit tables without USING (true)', () => {
    const requiredTables = [
      'public.projects',
      'public.website_revisions',
      'public.credit_accounts',
      'public.credit_transactions',
      'public.rate_limit_buckets',
      'public.customer_storage_quotas',
      'public.customer_assets',
    ];

    for (const table of requiredTables) {
      expect(combinedSql).toContain(`alter table ${table} enable row level security;`);
      expect(combinedSql).toContain(`alter table ${table} force row level security;`);
    }

    expect(combinedSql.toLowerCase()).not.toContain('using (true)');
    expect(combinedSql.toLowerCase()).not.toContain('with check (true)');
    expect(combinedSql.toLowerCase()).not.toContain('drop table');
  });

  it('fixes search_path on every SECURITY DEFINER function and revokes privileged RPCs from anon/authenticated', () => {
    const securityDefinerBlocks = combinedSql.split(/security definer/gi).length - 1;
    const fixedSearchPathCount =
      combinedSql.split(/set search_path = pg_catalog, public/gi).length - 1;

    expect(securityDefinerBlocks).toBeGreaterThanOrEqual(6);
    expect(fixedSearchPathCount).toBeGreaterThanOrEqual(securityDefinerBlocks);
    expect(combinedSql).toContain('expires_at');

    // Privileged credit and rate-limit RPCs must never be executable by anon or authenticated clients
    const serverOnlyRpcs = [
      'public.provision_initial_credits(uuid)',
      'public.reserve_credits(uuid, uuid, text, text)',
      'public.commit_credit_reservation(uuid, uuid)',
      'public.refund_credit_reservation(uuid, uuid, text)',
      'public.consume_rate_limit(text, integer, integer)',
    ];

    for (const fnSig of serverOnlyRpcs) {
      expect(combinedSql).toContain(
        `revoke all on function ${fnSig} from public, anon, authenticated;`
      );
      expect(combinedSql).toContain(`grant execute on function ${fnSig} to service_role;`);
    }
  });

  it('enforces single initial_grant, single refund per tx, revision immutability, and strict isolation of internal AI cost/token columns', () => {
    expect(combinedSql).toContain('uq_credit_transactions_single_initial_grant');
    expect(combinedSql).toContain('uq_credit_transactions_single_refund_per_tx');
    expect(combinedSql).toContain('trg_website_revisions_immutable');
    expect(combinedSql).toContain('trg_projects_prevent_owner_change');

    // Privacy invariant: internal AI telemetry/USD fields must never exist on Phase 2 customer tables
    const phase2Sql = migrations
      .filter((m) => m.file.startsWith('20261207'))
      .map((m) => m.sql)
      .join('\n\n')
      .toLowerCase();
    expect(phase2Sql).not.toContain('usd_cost');
    expect(phase2Sql).not.toContain('prompt_tokens');
    expect(phase2Sql).not.toContain('thoughts_tokens');
    expect(phase2Sql).not.toContain('model_id');

    // Phase 3 internal telemetry/cost tables must lock out public, anon, and authenticated completely
    const phase3Sql = (
      migrations.find((m) => m.file === '202612120001_phase3_generation_accounting.sql')?.sql ?? ''
    ).toLowerCase();
    expect(phase3Sql).toContain('revoke all on public.ai_usage_events from public, anon, authenticated;');
    expect(phase3Sql).toContain('revoke all on public.ai_cost_events from public, anon, authenticated;');
    expect(phase3Sql).toContain('revoke all on public.generation_stage_events from public, anon, authenticated;');
    expect(phase3Sql).toContain('revoke all on public.generation_reconciliation_findings from public, anon, authenticated;');

    const remediationSql = (
      migrations.find((m) => m.file === '202612130001_phase3_integrity_remediation.sql')?.sql ?? ''
    ).toLowerCase();
    expect(remediationSql).toContain('prevent_immutable_accounting_delete');
    expect(remediationSql).toContain('on delete restrict');
    expect(remediationSql).toContain('on delete set null');
    expect(remediationSql).toContain('revoke delete, truncate on public.ai_usage_events from public, anon, authenticated, service_role;');
    expect(remediationSql).toContain('function public.finalize_generation_settlement');
    expect(remediationSql).toContain('function public.transition_generation_run_state');
    expect(remediationSql).toContain('function public.purge_archived_accounting_before');

    // Phase 5 private bucket, asset metadata RLS, and SECURITY DEFINER quota/retention RPCs
    const phase5Sql = (
      migrations.find((m) => m.file === '202612130002_phase5_customer_assets.sql')?.sql ?? ''
    ).toLowerCase();
    expect(phase5Sql).toContain("'customer-assets'");
    expect(phase5Sql).toContain('false');
    expect(phase5Sql).toContain('5242880');
    expect(phase5Sql).toContain('revoke all on public.customer_assets from public, anon, authenticated;');
    expect(phase5Sql).toContain('grant select on public.customer_assets to authenticated;');
    expect(phase5Sql).toContain('revoke all on function public.reserve_customer_asset_upload');
    expect(phase5Sql).toContain('revoke all on function public.finalize_customer_asset');
    expect(phase5Sql).toContain('revoke all on function public.release_customer_asset_reservation');
    expect(phase5Sql).toContain('revoke all on function public.archive_or_delete_customer_asset');

    const phase5RemSql = (
      migrations.find((m) => m.file === '202612140001_phase5_remediation.sql')?.sql ?? ''
    ).toLowerCase();
    expect(phase5RemSql).toContain('from public.customer_storage_quotas q');
    expect(phase5RemSql).toContain('coalesce(ca.reserved_bytes, 0)');
    expect(phase5RemSql).toContain('function public.finalize_customer_asset_checked');
    expect(phase5RemSql).toContain('revoke all on function public.finalize_customer_asset_checked');
  });
});
