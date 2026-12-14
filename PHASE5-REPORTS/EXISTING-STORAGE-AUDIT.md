# Phase 5 — Existing Storage & Database Audit

## 1. Storage Implementation Inventory

Full-repository search across `src/`, `supabase/`, and `tests/` confirms that **Supabase Storage object management is completely unimplemented** as of commit `079ace0c10a513a3c855144302f26d6c925d92c1`.

| Capability | Current Status | Evidence / Code Reference |
|---|---|---|
| Storage Buckets (`storage.buckets`) | **MISSING** | Zero bucket SQL definitions across all 7 files in `supabase/migrations/`; `supabase/config.toml` has no `[storage]` block. |
| Storage RLS Policies (`storage.objects`) | **MISSING** | No SQL policies on `storage.objects` or `storage.buckets`. |
| Asset Metadata Table (`project_assets` / `user_assets`) | **MISSING** | Existing tables cover only projects, revisions, credits, rate limits, and AI telemetry. |
| Supabase Storage Client Calls (`.storage.from(...)`) | **MISSING** | Zero occurrences of `.storage`, `createBucket`, `upload(`, `createSignedUrl`, `getPublicUrl`, or `remove(` in `src/`. |
| Upload / Download API Routes (`/api/assets*`) | **MISSING** | No upload, signed-URL, rename, replace, or delete asset route handlers exist. |
| Upload UI / Asset Library / Picker | **MISSING** | [`IntakeModal.tsx`](file:///e:/website-builder-2.0/src/components/intake/IntakeModal.tsx) and [`profile-mapper.ts`](file:///e:/website-builder-2.0/src/engine/onboarding/profile-mapper.ts) hardcode `assets: []` (`P4-DEFER-01`); [`SectionEditor.tsx`](file:///e:/website-builder-2.0/src/components/editor/SectionEditor.tsx) has no media picker. |
| Domain Asset Contract (`AssetSchema`) | **EXISTS (Schema Stub)** | [`AssetSchema`](file:///e:/website-builder-2.0/src/engine/schemas/business-profile.ts#L144-L166) validates `{ id, kind: 'logo'|'photo'|'document', source: 'user'|'stock'|'demo', url, alt?, attribution? }`. |
| URL & Host Safety Guards | **EXISTS** | [`validateImageUrl`](file:///e:/website-builder-2.0/src/lib/url-safety.ts#L180-L198) and `validateDisplayWebsiteUrl` block `javascript:`, `data:`, `blob:`, `file:`, localhost, private IPs, and credentials. |

## 2. Database & Ownership Foundations Reusable for Phase 5

Verified in [`202612070001_projects_and_revisions.sql`](file:///e:/website-builder-2.0/supabase/migrations/202612070001_projects_and_revisions.sql) and [`202612070003_rls_and_grants.sql`](file:///e:/website-builder-2.0/supabase/migrations/202612070003_rls_and_grants.sql):
- **`projects`:** Multi-tenant table keyed by `(id, user_id)` with `user_id uuid not null references auth.users(id) on delete cascade`, immutable owner trigger `trg_projects_prevent_owner_change`, strict RLS (`projects_select_own`, `projects_insert_own`, `projects_update_own`, `projects_delete_own`), and column-level UPDATE grant (`name`, `slug`, `business_profile_json`, `updated_at`).
- **`website_revisions`:** Immutable append-only table with foreign key `(project_id, user_id) references public.projects(id, user_id) on delete cascade`, monotonic `version_number`, and `document_json`.
- **Auth & Persistence Patterns:**
  - Server-side `authenticateRequest(req, cookieContext)` in [`src/lib/auth.ts`](file:///e:/website-builder-2.0/src/lib/auth.ts) always calls Supabase `auth.getUser()`.
  - RLS queries use user-scoped [`createSupabaseServerClient`](file:///e:/website-builder-2.0/src/lib/supabase/server.ts), while narrow privileged operations use [`createSupabaseAdminClient`](file:///e:/website-builder-2.0/src/lib/supabase/admin.ts).
  - [`WorkspaceRepository`](file:///e:/website-builder-2.0/src/lib/persistence/repository.ts) cleanly isolates production PostgreSQL storage from [`LocalMemoryWorkspaceStore`](file:///e:/website-builder-2.0/src/lib/persistence/local-memory-store.ts) for offline tests.

## 3. Direct Answers to Storage Audit Questions (1–12)

1. **Which buckets already exist?** None in SQL migrations; [`PROPOSED-PRODUCTION-ARCHITECTURE.md`](file:///e:/website-builder-2.0/PROPOSED-PRODUCTION-ARCHITECTURE.md#L93) previously outlined `customer-assets`, but it has not been created.
2. **Are they public or private?** N/A (not yet created). Private-by-default is recommended for Phase 5 (`public = false`).
3. **Which file types are supported today?** `AssetSchema` recognizes `kind: 'logo' | 'photo' | 'document'` as string URLs only; no server MIME/magic-byte upload validation exists yet.
4. **Are file size limits enforced?** Only JSON body limits (`MAX_JSON_BODY_BYTES = 64 * 1024`) exist in [`src/lib/http.ts`](file:///e:/website-builder-2.0/src/lib/http.ts#L4); no multipart binary upload size enforcement exists.
5. **Are uploads authenticated?** N/A (no upload route exists).
6. **Are ownership checks enforced server-side?** Strong pattern exists for projects/revisions (`auth.getUser()` + `.eq('user_id', user.id)` + RLS); equivalent asset ownership checks must be built.
7. **Are storage object paths predictable or safely generated?** N/A (no upload path generator exists yet).
8. **Are signed URLs used where appropriate?** Missing (`createSignedUrl` unused).
9. **Can users access another user's files?** Currently no files exist on storage; once added, private bucket + user-scoped prefix `{userId}/...` + DB/storage RLS will block cross-tenant reads.
10. **What happens when a project or asset is deleted?** Currently `projects` cascade-deletes `website_revisions` (leaving accounting runs pseudonymized); deleting a project with storage assets will require explicit lifecycle coordination so objects do not orphan in Supabase Storage and retained revisions do not silently break.
11. **Are orphaned storage objects possible?** Yes—without two-phase metadata tracking, failed uploads or direct deletes will orphan blobs unless lifecycle cleanup runs.
12. **Are storage metadata and database records consistent?** Not implemented yet; requires transactional/compensated upload flow.

## 4. Ownership Scope Assessment: Account-Scoped Reusable Library vs Project-Scoped
- **Recommendation:** Store assets with **mandatory `owner_user_id` (`auth.users.id`)** and **optional `project_id` (`projects(id, user_id)` nullable or many-to-many attribution / primary project provenance)**.
- **Rationale:** Matches User Requirement #8 (*"Reuse eligible assets across their own projects"*) while preserving strict single-tenant ownership (`owner_user_id = auth.uid()`). A customer uploading a company logo or team photo once can reuse it across a second website without re-uploading, while RLS and API queries strictly forbid reading or binding any `user_id !== auth.uid()` asset.
