# Phase 3 Regression Report

All existing Phase 1, Phase 2, renderer, schema, QA, editor, exporter, inference, and isolated benchmark tests were re-executed after the final Phase 3 code edit.

| Suite / Area | Files | Passed | Failed | Evidence |
|---|---:|---:|---:|---|
| Phase 1 Security & Config (`env`, `http`, `url-safety`, `schema`) | 4 | 46 | 0 | `PHASE3-REPORTS/evidence/regression/phase1-2-regression-tests.txt` |
| Phase 2 Auth, Persistence, Rate Limit, SQL & API Protection | 5 | 24 | 0 | `PHASE3-REPORTS/evidence/regression/phase1-2-regression-tests.txt` + `phase3-security-tests.txt` |
| Core Engine (`generation`, `gemini`, `budget`, `renderer`, `qa`, `editor`, `publish`, `inference`, `adaptive-questions`) | 9 | 35 | 0 | `PHASE3-REPORTS/evidence/regression/phase1-2-regression-tests.txt` |
| Isolated AI Model Benchmark Suite | 1 | 10 | 0 | `PHASE3-REPORTS/evidence/unit/full-vitest-output.txt` |
| New Phase 3 Core Suite (`tests/phase3/*.test.ts`) | 5 | 22 | 0 | `PHASE3-REPORTS/evidence/integration/phase3-tests.txt` |
| **Total Offline Vitest Suite (`npm test`)** | **24** | **137** | **0** | `PHASE3-REPORTS/evidence/unit/full-vitest-output.txt` |

## Build & TypeScript Regression Checks

- `npx tsc --noEmit`: **PASSED** (0 errors; exit code 0).
- `npm run build` (`next build`): **PASSED** across all 17 routes including `/api/generate`, `/api/edit`, `/api/plan` (resolved a webpack bundling conflict where client hooks in `ContactForm`/`SiteHeader` would have leaked into Route Handler bundles by keeping `completeness-gate.ts` decoupled from React client component imports).
- `git diff --check`: **PASSED** (exit code 0, zero whitespace conflicts).

## Legacy Compatibility Preserved

- Legacy `GeminiProvider`, `FixtureProvider`, `UsageLedger`, and `generateWebsiteFromProfile` remain intact for `tests/gemini.test.ts`, `tests/generation.test.ts`, and `tests/budget.test.ts` (all passing cleanly).
- Uncommitted benchmark modules (`benchmark/`, `scripts/run-benchmark.ts`, `tests/benchmark.test.ts`) were preserved untouched (`10/10` passing).
