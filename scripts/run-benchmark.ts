import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_REQUEST_TIMEOUT_MS, GeminiBenchmarkClient, VERIFIED_MODEL_CATALOG } from '../benchmark/models';
import { DEFAULT_BENCHMARK_CONCURRENCY, runBenchmarkSuite } from '../benchmark/runner';
import { mergeHumanScoresWithAutomated } from '../benchmark/scoring';
import type {
  ArmBenchmarkSummary,
  BlindCandidateRecord,
  HumanRubricSubmission,
  StageThinkingLevel,
} from '../benchmark/types';

function loadDotEnvIfPresent(): void {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const rawVal = trimmed.slice(eqIdx + 1).trim();
    const val = rawVal.replace(/^["']|["']$/g, '');
    if (key !== 'NODE_ENV' && !process.env[key]) {
      process.env[key] = val;
    }
  }
}

function getArgValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

function printHelp(): void {
  console.log(`Website Studio 2.0 — Isolated AI Model Benchmark CLI

Usage:
  npx vite-node scripts/run-benchmark.ts --preflight-only
  npx vite-node scripts/run-benchmark.ts --phase standalone [--scenarios BM-01,BM-02] [--trials 1]
  npx vite-node scripts/run-benchmark.ts --phase hybrid --from-standalone benchmark-results/<runId>/telemetry-and-scores.json
  npx vite-node scripts/run-benchmark.ts --phase all [--trials 2] [--concurrency 1]
  npx vite-node scripts/run-benchmark.ts --merge-human <runDir>

Options:
  --preflight-only          Check live API entitlement & accessibility for configured models only.
  --phase <mode>            standalone | hybrid | all (default: standalone)
  --from-standalone <path>  Telemetry JSON from Phase A standalone run to derive hybrid combinations.
  --models <mA,mB>          Two verified Gemini model IDs (default: gemini-3.8-flash,gemini-3.5-flash-lite)
  --scenarios <ids>         Comma-separated IDs (e.g. BM-01,BM-08,BM-09). Default: all 9 business scenarios.
  --trials <n>              Trials per scenario (default: 1; recommended >= 2 for full run)
  --concurrency <n>         Bounded parallel requests per arm (default: 1)
  --timeout-ms <ms>         Per-attempt HTTP/SDK request timeout in ms (default: 60000)
  --thinking <level>        Optional override: minimal | low | medium | high
  --generation-only         Run website generation Stages 1–5 only (skip Stages 6–7 edit/repair suites)
  --merge-human <runDir>    Merge completed human-rubric-template.json with automated scores (0.65 / 0.35)
  --help                    Show this help text.
`);
}

async function main(): Promise<void> {
  loadDotEnvIfPresent();
  const args = process.argv.slice(2);

  if (args.includes('--help') || args.includes('-h')) {
    printHelp();
    return;
  }

  const mergeDir = getArgValue(args, '--merge-human');
  if (mergeDir) {
    const resolvedDir = path.resolve(process.cwd(), mergeDir);
    const telemetry = JSON.parse(
      fs.readFileSync(path.join(resolvedDir, 'telemetry-and-scores.json'), 'utf8')
    ) as { allSummaries: ArmBenchmarkSummary[] };
    const blindKey = JSON.parse(
      fs.readFileSync(path.join(resolvedDir, 'blind-key.private.json'), 'utf8')
    ) as BlindCandidateRecord[];
    const submissions = JSON.parse(
      fs.readFileSync(path.join(resolvedDir, 'blind-previews', 'human-rubric-template.json'), 'utf8')
    ) as HumanRubricSubmission[];

    const combined = mergeHumanScoresWithAutomated(
      telemetry.allSummaries,
      blindKey,
      submissions
    );
    fs.writeFileSync(
      path.join(resolvedDir, 'final-combined-scores.json'),
      JSON.stringify(combined, null, 2),
      'utf8'
    );
    console.log('Merged Final Scores = (Automated * 0.65) + (Human * 0.35):');
    console.table(combined);
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error('Error: GEMINI_API_KEY is not set in environment or .env.');
    process.exit(1);
  }

  const modelsArg = getArgValue(args, '--models');
  const modelsList = modelsArg
    ? modelsArg.split(',').map((s) => s.trim()).filter(Boolean)
    : ['gemini-3.8-flash', 'gemini-3.5-flash-lite'];

  if (modelsList.length === 0 || modelsList.some((m) => !VERIFIED_MODEL_CATALOG[m])) {
    console.error(
      `Unsupported model(s). Verified catalog models: ${Object.keys(VERIFIED_MODEL_CATALOG).join(', ')}`
    );
    process.exit(1);
  }

  const client = new GeminiBenchmarkClient(apiKey);

  // Always verify model accessibility before spending tokens
  console.log(`Checking live Gemini API accessibility for ${modelsList.join(', ')}...`);
  const accessChecks = await Promise.all(modelsList.map((m) => client.checkAccess(m)));
  console.table(accessChecks);

  if (args.includes('--preflight-only')) {
    if (accessChecks.some((c) => !c.accessible)) {
      process.exitCode = 1;
    }
    return;
  }

  if (accessChecks.some((c) => !c.accessible)) {
    console.error('Preflight failed: one or more benchmark models are not accessible with this API key.');
    process.exit(1);
  }

  const phase = (getArgValue(args, '--phase') ?? 'standalone') as 'standalone' | 'hybrid' | 'all';
  const scenarioIds = getArgValue(args, '--scenarios')
    ?.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const trials = Number(getArgValue(args, '--trials') ?? 1);
  const concurrency = Number(getArgValue(args, '--concurrency') ?? DEFAULT_BENCHMARK_CONCURRENCY);
  const timeoutMs = Number(getArgValue(args, '--timeout-ms') ?? DEFAULT_REQUEST_TIMEOUT_MS);
  const thinkingOverride = getArgValue(args, '--thinking') as StageThinkingLevel | undefined;
  const includeEditAndRepair = !args.includes('--generation-only');
  const fromStandalonePath = getArgValue(args, '--from-standalone');
  let baselineSummaries: ArmBenchmarkSummary[] | undefined;
  if (fromStandalonePath) {
    const parsedTelemetry = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), fromStandalonePath), 'utf8')
    ) as { standaloneSummaries?: ArmBenchmarkSummary[] };
    baselineSummaries = parsedTelemetry.standaloneSummaries;
  }

  const result = await runBenchmarkSuite(client, {
    phase,
    models: modelsList,
    scenarioIds,
    trials,
    concurrency,
    timeoutMs,
    thinkingOverride,
    includeEditAndRepair,
    baselineSummaries,
  });

  console.log(`Benchmark run completed: ${result.runId}`);
  console.log(`Artifacts written to: ${result.outputDir}`);
  console.log(`Blind previews exported: ${result.blindCandidates.length}`);
}

main().catch((err) => {
  console.error('Benchmark CLI failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
