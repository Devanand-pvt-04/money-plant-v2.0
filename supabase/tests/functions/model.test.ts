import { describe, expect, it } from 'vitest';
import { AllUnavailable, Unavailable, cloudflare, fallback, groq, strictSchema, type JsonRequest, type Model } from '../../functions/ai-runner/model.ts';

const request: JsonRequest = {
  name: 'icon',
  messages: [{ role: 'user', content: 'Category: Badminton' }],
  schema: { type: 'object', properties: { words: { type: 'array', items: { type: 'string' } } }, required: ['words'] },
  maxTokens: 100,
};

function fakeFetch(respond: (url: string, body: Record<string, unknown>) => Response) {
  const calls: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    calls.push({ url: String(url), body, headers: init?.headers as Record<string, string> });
    return respond(String(url), body);
  }) as typeof fetch;
  return { impl, calls };
}

const jsonResponse = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

describe('strictSchema', () => {
  it('closes every object and leaves enums alone', () => {
    expect(strictSchema({ type: 'object', properties: { a: { type: 'object', properties: {} }, k: { type: 'string', enum: ['type'] } } })).toEqual({
      type: 'object',
      properties: { a: { type: 'object', properties: {}, additionalProperties: false }, k: { type: 'string', enum: ['type'] } },
      additionalProperties: false,
    });
  });
});

describe('groq', () => {
  it('asks gpt-oss-120b for strict JSON and parses the answer', async () => {
    const { impl, calls } = fakeFetch(() => jsonResponse({ choices: [{ message: { content: '{"words":["racket"]}' }, finish_reason: 'stop' }] }));
    expect(await groq('key', undefined, impl).json(request)).toEqual({ words: ['racket'] });
    expect(calls[0]!.url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(calls[0]!.headers.Authorization).toBe('Bearer key');
    expect(calls[0]!.body.model).toBe('openai/gpt-oss-120b');
    expect(calls[0]!.body.response_format).toMatchObject({ type: 'json_schema', json_schema: { name: 'icon', strict: true } });
  });

  it('reads a limit as unavailable, with the wait it asked for', async () => {
    const { impl } = fakeFetch(() => jsonResponse({ error: { message: 'Rate limit reached' } }, 429, { 'retry-after': '7' }));
    const error = await groq('key', undefined, impl).json(request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Unavailable);
    expect((error as Unavailable).retryAfter).toBe(7);
  });

  it('reads a cut-off or non-JSON answer as a bad answer, not a limit', async () => {
    const cut = fakeFetch(() => jsonResponse({ choices: [{ message: { content: '{"wo' }, finish_reason: 'length' }] }));
    await expect(groq('key', undefined, cut.impl).json(request)).rejects.toThrow('cut off');
    const prose = fakeFetch(() => jsonResponse({ choices: [{ message: { content: 'Sure!' }, finish_reason: 'stop' }] }));
    await expect(groq('key', undefined, prose.impl).json(request)).rejects.toThrow('JSON');
  });
});

describe('cloudflare', () => {
  it('calls the account model in JSON mode and takes an object or a string answer', async () => {
    const { impl, calls } = fakeFetch(() => jsonResponse({ success: true, result: { response: { words: ['racket'] } } }));
    expect(await cloudflare('acc', 'tok', undefined, impl).json(request)).toEqual({ words: ['racket'] });
    expect(calls[0]!.url).toBe('https://api.cloudflare.com/client/v4/accounts/acc/ai/run/@cf/meta/llama-3.3-70b-instruct-fp8-fast');
    expect(calls[0]!.body.response_format).toEqual({ type: 'json_schema', json_schema: request.schema });
    const text = fakeFetch(() => jsonResponse({ success: true, result: { response: '{"words":["net"]}' } }));
    expect(await cloudflare('acc', 'tok', undefined, text.impl).json(request)).toEqual({ words: ['net'] });
  });

  it('reads the day’s neurons used up as unavailable', async () => {
    const { impl } = fakeFetch(() => jsonResponse({ success: false, errors: [{ code: 4006, message: 'you have used up your daily free allocation of 10,000 neurons' }] }, 400));
    await expect(cloudflare('acc', 'tok', undefined, impl).json(request)).rejects.toBeInstanceOf(Unavailable);
  });
});

describe('fallback', () => {
  const answering = (name: string, answer: unknown): Model & { asked: number } => {
    const model = {
      name,
      asked: 0,
      json: async () => {
        model.asked++;
        return answer;
      },
    };
    return model;
  };
  const limited = (name: string, retryAfter: number | null): Model & { asked: number } => {
    const model = {
      name,
      asked: 0,
      json: async (): Promise<unknown> => {
        model.asked++;
        throw new Unavailable(name, 'HTTP 429', retryAfter);
      },
    };
    return model;
  };

  it('uses Groq while it answers', async () => {
    const first = answering('groq', { a: 1 });
    const second = answering('cloudflare', { a: 2 });
    const model = fallback([first, second]);
    expect(await model.json(request)).toEqual({ a: 1 });
    expect(second.asked).toBe(0);
    expect(model.lastAnswered()).toBe('groq');
  });

  it('moves to Cloudflare when Groq is at its daily limit, and rests Groq', async () => {
    let time = 0;
    const first = limited('groq', 3600);
    const second = answering('cloudflare', { a: 2 });
    const model = fallback([first, second], { now: () => time });
    expect(await model.json(request)).toEqual({ a: 2 });
    expect(await model.json(request)).toEqual({ a: 2 });
    expect(first.asked).toBe(1);
    time = 3601 * 1000;
    await model.json(request);
    expect(first.asked).toBe(2);
  });

  it('waits out a short per-minute limit once before moving on', async () => {
    const waits: number[] = [];
    const first = limited('groq', 4);
    const second = answering('cloudflare', { a: 2 });
    await fallback([first, second], { sleep: async (ms) => void waits.push(ms) }).json(request);
    expect(waits).toEqual([4000]);
    expect(first.asked).toBe(2);
  });

  it('says so when no service can answer, so jobs wait', async () => {
    await expect(fallback([limited('groq', null), limited('cloudflare', null)]).json(request)).rejects.toBeInstanceOf(AllUnavailable);
  });

  it('passes a bad answer on without trying the next service', async () => {
    const bad: Model = { name: 'groq', json: async () => Promise.reject(new Error('The model did not answer in JSON')) };
    const second = answering('cloudflare', {});
    await expect(fallback([bad, second]).json(request)).rejects.toThrow('JSON');
    expect(second.asked).toBe(0);
  });
});
