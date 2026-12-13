# Website Studio 2.0 — AI Model Benchmark Execution Guide

This guide explains how to run the isolated **Gemini 3.8 Flash vs. Gemini 3.5 Flash-Lite** benchmark safely, inspect telemetry and blind HTML previews, score human quality, and merge final results.

> **Important:** Live benchmark runs make real Gemini API calls and incur API usage charges under your `GEMINI_API_KEY`. Run Step 1 (`--preflight-only`) before executing paid runs.

---

## 1. Prerequisites

1. A valid server-side `GEMINI_API_KEY` set in `.env` (or exported in your shell session).
2. Dependencies installed (`npm install` — uses the repository's existing `vite-node` and `@google/genai@2.30.0`).
3. Verify `--help` works offline without consuming any API calls:

```powershell
npx vite-node scripts/run-benchmark.ts --help
```

---

## 2. Step 1 — Mandatory Model Access Preflight Check

Official documentation lists `gemini-3.8-flash` and `gemini-3.5-flash-lite`, which does not guarantee your project API key has active entitlement for both IDs. Always check live access first:

```powershell
npx vite-node scripts/run-benchmark.ts --preflight-only
```

This checks `models.get` for both configured model IDs without generating website content or spending generation tokens. Stop if either model reports `accessible: false`.

---

## 3. Step 2 — Run Phase A (Independent Standalone Baselines)

First evaluate both models completely independently across Stages 1–7 so neither model's results bias hybrid selection:

### Optional low-cost smoke subset (2 scenarios: clinic + photography portfolio)
```powershell
npx vite-node scripts/run-benchmark.ts --phase standalone --scenarios BM-01,BM-09 --trials 1
```

### Full Phase A standalone benchmark (all 9 business scenarios `BM-01`–`BM-09` + 6 edits + 6 repairs, 2 trials)
```powershell
npx vite-node scripts/run-benchmark.ts --phase standalone --trials 2 --concurrency 1 --timeout-ms 60000
```

> **Note:** Default `--concurrency 1` runs requests sequentially per model arm (with bounded retries on transient `503`/`504`/RPM `429` and immediate halt on exhausted daily/billing quota). Only raise `--concurrency` on paid tier keys with sufficient RPM and RPD headroom.

Artifacts are written to gitignored `benchmark-results/<runId>/`:
- `benchmark-report.md`: Stage 1–7 scores, latency (`p50`/`p95`), exact token counts (`prompt`, `candidates`, `thoughts`), and USD expenditure under 2026 intro and 2027 standard pricing.
- `telemetry-and-scores.json`: Complete machine-readable telemetry and `standaloneSummaries`.
- `raw-outputs/`: Unedited provider responses and error classifications per arm.
- `blind-previews/`: Anonymized `Candidate-<hash>.html` static website previews and `human-rubric-template.json`.

---

## 4. Step 3 — Run Phase B (Hypothesis & Data-Driven Hybrid Combinations)

After inspecting Phase A results in `benchmark-results/<standaloneRunId>/benchmark-report.md`, test hybrid and reverse combinations using those baseline metrics:

```powershell
npx vite-node scripts/run-benchmark.ts --phase hybrid --from-standalone benchmark-results/<standaloneRunId>/telemetry-and-scores.json --trials 2 --concurrency 3
```

Or run both Phase A standalone and Phase B hybrids sequentially in one command:

```powershell
npx vite-node scripts/run-benchmark.ts --phase all --trials 2 --concurrency 3
```

Phase B automatically evaluates:
- **Arm C (Hypothesis):** `gemini-3.8-flash` for Stages 1, 2, 3, 5, 6, 7 + `gemini-3.5-flash-lite` for Stage 4 (bulk section content).
- **Arm D (Reverse Hypothesis):** `gemini-3.5-flash-lite` for Stages 1, 2, 3 + `gemini-3.8-flash` for Stages 4, 5, 6, 7.
- **Arm E (Data-Driven Hybrid):** Stage-by-stage assignment derived directly from Phase A standalone scores (tie-broken by `p50` latency).

---

## 5. Step 4 — Blind Human Quality Review & Final Score Merge

1. Open each file in `benchmark-results/<runId>/blind-previews/Candidate-*.html` in a browser (do **not** open `blind-key.private.json` until scoring is complete).
2. Inspect desktop and mobile layouts, switch pages using the preview header tabs, and fill out `1`–`5` integer ratings in `benchmark-results/<runId>/blind-previews/human-rubric-template.json` across all four dimensions:
   - `copyRelevanceAndTone` (`1–5`)
   - `goalAndRequirementAlignment` (`1–5`)
   - `visualDesignAndLayoutCoherence` (`1–5`)
   - `editNaturalness` (`1–5`)
3. Merge blind human scores with automated scores:

```powershell
npx vite-node scripts/run-benchmark.ts --merge-human benchmark-results/<runId>
```

This normalizes human ratings onto `[0, 100]` via `((sum - 4) / 16) * 100`, merges using:

`Final Score = (Automated Score * 0.65) + (Human Score * 0.35)`

and writes `benchmark-results/<runId>/final-combined-scores.json`.
