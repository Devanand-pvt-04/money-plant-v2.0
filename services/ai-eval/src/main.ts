// Model test for the hosted AI runner (decisions 0047 and 0051), ported from
// v1's PC worker eval (decision 0012).
//
//   pnpm --filter @money-plant/ai-eval eval                  Groq, then Cloudflare
//   pnpm --filter @money-plant/ai-eval eval -- --service groq
//   pnpm --filter @money-plant/ai-eval eval -- --review      month review write-ups
//   pnpm --filter @money-plant/ai-eval eval -- --explain     "What is this?" on cryptic payees (AI-3)
//   pnpm --filter @money-plant/ai-eval eval -- --draft       "Type it" on typed lines (AI-1)
//   pnpm --filter @money-plant/ai-eval eval -- --ask         "Ask your money" on questions (AI-2)
//
// It sends the runner's own prompts, schemas and checks to the services, so a
// score here is what the app would get. The test set is v1's built-in sample
// of made-up Indian shops the dictionary doesn't know, and the month review
// uses a made-up month: no one's data is sent.
//
// Keys come from the environment or services/ai-eval/.env (git ignores it):
//   GROQ_API_KEY, and optionally GROQ_MODEL
//   CLOUDFLARE_AI_ACCOUNT_ID, CLOUDFLARE_AI_TOKEN, and optionally CLOUDFLARE_AI_MODEL
// A run uses about 4 requests per service from the shared free allowance;
// --explain uses 12, --draft 10 and --ask 10.
//
// The summary printed at the end has no shop names, so it is safe to paste
// into a PR. The full report goes to eval-data/, which git ignores.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runAsk, type AskResult } from '../../../supabase/functions/ai-runner/ask.ts';
import { runCategorise, type CategoriseAnswer } from '../../../supabase/functions/ai-runner/categorise.ts';
import { runDraft, type DraftResult } from '../../../supabase/functions/ai-runner/draft.ts';
import { runExplain, type ExplainResult } from '../../../supabase/functions/ai-runner/explain.ts';
import { cloudflare, groq, type Model } from '../../../supabase/functions/ai-runner/model.ts';
import { runMonthReview } from '../../../supabase/functions/ai-runner/month-review.ts';
import { BATCH } from '../../../supabase/functions/ai-runner/run.ts';
import { SAMPLE_FACTS } from '../../../supabase/tests/functions/sample.ts';
import { askCases, askTable, scoreAsk, type AskScore } from './ask-sample';
import { draftCases, draftTable, scoreDrafts, type DraftScore } from './draft-sample';
import { explainCases, explainTable, scoreExplain, type ExplainScore } from './explain-sample';
import { sampleDataset, type Dataset } from './sample';
import { score, summaryTable, type Miss, type Score } from './score';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const envFile = here('../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
const dataDir = here('../eval-data/');

type Service = 'groq' | 'cloudflare';

/** The services asked, by name, with the model each runs. Missing keys leave a service out. */
export function models(services: readonly Service[], env: NodeJS.ProcessEnv): Model[] {
  const found: Model[] = [];
  for (const service of services) {
    if (service === 'groq') {
      if (env.GROQ_API_KEY) found.push(groq(env.GROQ_API_KEY, env.GROQ_MODEL || undefined));
      else console.log('Skipping Groq: GROQ_API_KEY is not set');
    } else if (env.CLOUDFLARE_AI_ACCOUNT_ID && env.CLOUDFLARE_AI_TOKEN) {
      found.push(cloudflare(env.CLOUDFLARE_AI_ACCOUNT_ID, env.CLOUDFLARE_AI_TOKEN, env.CLOUDFLARE_AI_MODEL || undefined));
    } else {
      console.log('Skipping Cloudflare: CLOUDFLARE_AI_ACCOUNT_ID or CLOUDFLARE_AI_TOKEN is not set');
    }
  }
  return found;
}

async function answer(model: Model, dataset: Dataset): Promise<{ answers: CategoriseAnswer[]; seconds: number }> {
  const answers: CategoriseAnswer[] = [];
  const started = Date.now();
  for (let i = 0; i < dataset.merchants.length; i += BATCH) {
    const batch = dataset.merchants.slice(i, i + BATCH);
    try {
      // The runner sends one request per batch of jobs that share a category list; so does this.
      answers.push(...(await runCategorise(model, { items: batch.map((m) => m.item), categories: dataset.categories })).results);
    } catch (error) {
      // A batch that fails its checks counts as unknown, as it would in the app after its retry.
      console.log(`  ${model.name}: a batch failed (${(error as Error).message})`);
    }
    process.stdout.write(`  ${model.name}: ${Math.min(i + BATCH, dataset.merchants.length)} of ${dataset.merchants.length}\r`);
  }
  process.stdout.write('\n');
  return { answers, seconds: (Date.now() - started) / 1000 };
}

/** Each service writes the month review for a made-up month, through the runner's checks, to compare by eye. */
async function compareReviews(list: readonly Model[]): Promise<void> {
  for (const model of list) {
    const started = Date.now();
    console.log(`\n### ${model.name}`);
    try {
      const review = await runMonthReview(model, SAMPLE_FACTS);
      console.log(JSON.stringify(review, null, 2));
    } catch (error) {
      console.log(`Failed the checks: ${(error as Error).message}`);
    }
    console.log(`(${((Date.now() - started) / 1000).toFixed(1)} s)`);
  }
}

/** AI-3: each service explains the cryptic payees one at a time, as the phone asks. */
async function compareExplains(list: readonly Model[]): Promise<void> {
  const cases = explainCases();
  const scores: ExplainScore[] = [];
  for (const model of list) {
    const answers: (ExplainResult | null)[] = [];
    const started = Date.now();
    for (const c of cases) {
      answers.push(await runExplain(model, c.payload).catch(() => null));
      process.stdout.write(`  ${model.name}: ${answers.length} of ${cases.length}\r`);
    }
    process.stdout.write('\n');
    scores.push(scoreExplain(model.name, cases, answers, (Date.now() - started) / 1000));
  }
  console.log(`\n${explainTable(scores)}`);
}

/** AI-1: each service turns the typed lines into drafts, one at a time, as the phone asks. */
async function compareDrafts(list: readonly Model[]): Promise<void> {
  const cases = draftCases();
  const scores: DraftScore[] = [];
  for (const model of list) {
    const answers: (DraftResult | null)[] = [];
    const started = Date.now();
    for (const c of cases) {
      answers.push(await runDraft(model, c.payload).catch(() => null));
      process.stdout.write(`  ${model.name}: ${answers.length} of ${cases.length}\r`);
    }
    process.stdout.write('\n');
    scores.push(scoreDrafts(model.name, cases, answers, (Date.now() - started) / 1000));
  }
  console.log(`\n${draftTable(scores)}`);
}

/** AI-2: each service turns the questions into queries, one at a time, as the phone asks. */
async function compareAsks(list: readonly Model[]): Promise<void> {
  const cases = askCases();
  const scores: AskScore[] = [];
  for (const model of list) {
    const answers: (AskResult | null)[] = [];
    const started = Date.now();
    for (const c of cases) {
      answers.push(await runAsk(model, c.payload).catch(() => null));
      process.stdout.write(`  ${model.name}: ${answers.length} of ${cases.length}\r`);
    }
    process.stdout.write('\n');
    scores.push(scoreAsk(model.name, cases, answers, (Date.now() - started) / 1000));
  }
  console.log(`\n${askTable(scores)}`);
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { service: { type: 'string' }, review: { type: 'boolean', default: false }, explain: { type: 'boolean', default: false }, draft: { type: 'boolean', default: false }, ask: { type: 'boolean', default: false } } });
  const services: Service[] = values.service === 'groq' || values.service === 'cloudflare' ? [values.service] : ['groq', 'cloudflare'];
  if (values.service && services.length !== 1) throw new Error('--service is groq or cloudflare');
  const list = models(services, process.env);
  if (list.length === 0) throw new Error('No service to test: set GROQ_API_KEY or the Cloudflare keys (see the top of src/main.ts)');

  if (values.review) return compareReviews(list);
  if (values.explain) return compareExplains(list);
  if (values.draft) return compareDrafts(list);
  if (values.ask) return compareAsks(list);

  const dataset = sampleDataset();
  const unseen = dataset.merchants.filter((m) => !m.inDictionary);
  console.log(`Built-in sample: ${dataset.merchants.length} made-up shops, ${unseen.length} of them unknown to the dictionary.`);
  for (const [reason, count] of Object.entries(dataset.skipped)) console.log(`  Left out ${count}: ${reason}`);

  const aiScores: Score[] = [];
  const misses = new Map<string, Miss[]>();
  for (const model of list) {
    const { answers, seconds } = await answer(model, dataset);
    const result = score(model.name, unseen, answers, seconds * (unseen.length / dataset.merchants.length));
    aiScores.push(result.score);
    misses.set(model.name, result.misses);
  }

  const summary = summaryTable('Shops the AI would see (not in the dictionary)', aiScores);
  const details = [...misses].map(([name, list]) =>
    [
      `### Wrong or unknown: ${name}`,
      '',
      '| Shop | Expected | Model said | Confidence |',
      '| --- | --- | --- | --- |',
      ...list.map((m) => `| ${m.merchant} | ${m.expected} | ${m.answer} | ${Math.round(m.confidence * 100)}% |`),
    ].join('\n'),
  );
  mkdirSync(dataDir, { recursive: true });
  const reportFile = `${dataDir}report-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.md`;
  writeFileSync(reportFile, [`# Model test, ${new Date().toISOString().slice(0, 10)}`, '', summary, '', ...details].join('\n\n'));
  console.log(`\n${summary}\n\nFull report: ${reportFile}`);
  // v1's chosen model scored 84% parent right with 6% of applied answers wrong on this sample (decision 0012).
  console.log("To beat: v1's qwen2.5:7b, 84% parent right and 6% applied but wrong (decision 0012).");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error: Error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
