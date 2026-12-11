// The hosted models the AI runner asks (decision 0047): Groq first, then
// Cloudflare Workers AI. Both are asked for JSON that matches a schema; the
// answer is still checked by each job's own rules before it is kept.
//
// No Deno APIs here, so the tests run under Node (supabase/tests/functions).

export interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

export interface JsonRequest {
  /** A short name for the schema, letters and underscores. */
  name: string;
  messages: ChatMessage[];
  schema: object;
  /** Room for the answer, and for gpt-oss's reasoning before it. */
  maxTokens: number;
}

export interface Model {
  /** For log lines: which service answered. */
  readonly name: string;
  /** Asks for JSON matching the request's schema and returns it parsed. */
  json(request: JsonRequest): Promise<unknown>;
}

/**
 * The service can't answer now: its free limit is used up, it is down, or its
 * key was refused. The next service is tried; with none left, jobs wait.
 */
export class Unavailable extends Error {
  constructor(
    readonly service: string,
    reason: string,
    /** Seconds the service asked us to wait, when it said. */
    readonly retryAfter: number | null = null,
  ) {
    super(`${service}: ${reason}`);
  }
}

/** Every service is at its limit or down: the claimed jobs go back to the queue. */
export class AllUnavailable extends Error {
  constructor(reasons: readonly string[]) {
    super(`No AI service can answer now (${reasons.join('; ')})`);
  }
}

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
export const GROQ_MODEL = 'openai/gpt-oss-120b';
export const CLOUDFLARE_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const TIMEOUT_MS = 45_000;

/**
 * Groq's strict mode needs every object closed (decision 0047): each object
 * gets `additionalProperties: false`. Every schema here already lists all its
 * properties as required.
 */
export function strictSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(strictSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) out[key] = key === 'enum' ? value : strictSchema(value);
  if (out.type === 'object') out.additionalProperties = false;
  return out;
}

function retryAfter(response: Response): number | null {
  const value = Number(response.headers.get('retry-after'));
  return Number.isFinite(value) && value >= 0 ? value : null;
}

async function send(service: string, fetchImpl: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    throw new Unavailable(service, `unreachable (${(error as Error).name})`);
  }
}

function parseJson(text: unknown): unknown {
  if (text && typeof text === 'object') return text;
  if (typeof text !== 'string') throw new Error('The model gave no answer');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('The model did not answer in JSON');
  }
}

/** Groq's OpenAI-style API with a strict JSON schema. */
export function groq(apiKey: string, model: string = GROQ_MODEL, fetchImpl: typeof fetch = fetch): Model {
  const name = 'groq';
  return {
    name,
    async json(request) {
      const response = await send(name, fetchImpl, GROQ_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: request.messages,
          // Same input, same answer: categorising should be repeatable.
          temperature: 0,
          reasoning_effort: 'low',
          max_completion_tokens: request.maxTokens,
          response_format: { type: 'json_schema', json_schema: { name: request.name, strict: true, schema: strictSchema(request.schema) } },
        }),
      });
      // 429: the minute's or the day's limit. 413: more tokens than a minute allows. 401/403: a bad key. 5xx: down.
      if (response.status === 429 || response.status === 413 || response.status === 401 || response.status === 403 || response.status >= 500) {
        throw new Unavailable(name, `HTTP ${response.status}`, retryAfter(response));
      }
      if (!response.ok) throw new Error(`The model refused the request (HTTP ${response.status})`);
      const body = (await response.json()) as { choices?: { message?: { content?: string }; finish_reason?: string }[] };
      const choice = body.choices?.[0];
      if (choice?.finish_reason === 'length') throw new Error('The answer was cut off');
      return parseJson(choice?.message?.content);
    },
  };
}

/** Cloudflare Workers AI's own API in JSON mode. */
export function cloudflare(accountId: string, token: string, model: string = CLOUDFLARE_MODEL, fetchImpl: typeof fetch = fetch): Model {
  const name = 'cloudflare';
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${model}`;
  return {
    name,
    async json(request) {
      const response = await send(name, fetchImpl, url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          messages: request.messages,
          temperature: 0,
          max_tokens: request.maxTokens,
          response_format: { type: 'json_schema', json_schema: request.schema },
        }),
      });
      const body = (await response.json().catch(() => null)) as {
        success?: boolean;
        result?: { response?: unknown };
        errors?: { code?: number; message?: string }[];
      } | null;
      const message = body?.errors?.map((e) => e.message ?? '').join(' ') ?? '';
      // The day's free neurons used up comes back as 429, or as an error that says so.
      if (response.status === 429 || response.status === 401 || response.status === 403 || response.status >= 500 || /neurons|daily free|rate limit/i.test(message)) {
        throw new Unavailable(name, `HTTP ${response.status}`, retryAfter(response));
      }
      if (!response.ok || body?.success === false) throw new Error(`The model refused the request (HTTP ${response.status})`);
      return parseJson(body?.result?.response);
    },
  };
}

/** The longest wait for a per-minute limit before moving to the next service. */
const MAX_WAIT_SECONDS = 10;

/**
 * Asks each service in turn. A service at its limit is skipped until the time
 * it gave (or for `restSeconds` when it gave none); a short per-minute wait is
 * waited out once instead, so Groq's minute limit doesn't spend Cloudflare's
 * day. `blocked` can outlive one run, so a warm function remembers.
 */
export function fallback(
  models: readonly Model[],
  options: { blocked?: Map<string, number>; now?: () => number; sleep?: (ms: number) => Promise<void>; restSeconds?: number } = {},
): Model & { lastAnswered(): string | null } {
  const blocked = options.blocked ?? new Map<string, number>();
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const rest = (options.restSeconds ?? 300) * 1000;
  let answered: string | null = null;
  return {
    name: models.map((m) => m.name).join('+'),
    lastAnswered: () => answered,
    async json(request) {
      const reasons: string[] = [];
      for (const model of models) {
        if ((blocked.get(model.name) ?? 0) > now()) {
          reasons.push(`${model.name}: resting`);
          continue;
        }
        for (let attempt = 0; ; attempt++) {
          try {
            const answer = await model.json(request);
            blocked.delete(model.name);
            answered = model.name;
            return answer;
          } catch (error) {
            if (!(error instanceof Unavailable)) throw error;
            if (attempt === 0 && error.retryAfter !== null && error.retryAfter <= MAX_WAIT_SECONDS) {
              await sleep(error.retryAfter * 1000);
              continue;
            }
            blocked.set(model.name, now() + (error.retryAfter !== null ? error.retryAfter * 1000 : rest));
            reasons.push(error.message);
            break;
          }
        }
      }
      throw new AllUnavailable(reasons);
    },
  };
}
