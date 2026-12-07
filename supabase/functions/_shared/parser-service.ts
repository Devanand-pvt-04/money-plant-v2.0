// Shared by parse-statement and parse-cas (CAP-5, CAP-6, decision 0010).
//
// Checks the signed-in user and the request, then forwards the PDF and its
// password to the Python parser service (services/cas-parser) with
// CAS_SERVICE_TOKEN, which lives only in edge function secrets. Nothing is
// stored or logged: the PDF and password pass straight through. Errors come
// back as `{ error: code }` with a short code the app knows, never the
// service's own error text.

import { createClient } from 'npm:@supabase/supabase-js@2.118.0';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

/** The parser's limit; base64 makes the request a third bigger. */
const MAX_BYTES = 10 * 1024 * 1024;
/** Longer than any PDF password a bank or registrar sets. */
const MAX_PASSWORD = 128;
/** Codes the service gives for a PDF it couldn't read; anything else becomes service_unavailable. */
const READ_ERRORS = new Set(['wrong_password', 'not_a_cas', 'not_a_statement', 'no_text', 'too_large']);

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export async function forwardPdf(
  request: Request,
  options: { path: '/statement' | '/cas'; fileName: string; passwordRequired: boolean },
): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'unauthorised' }, 401);
  const { data: auth, error: authError } = await admin.auth.getUser(token);
  if (authError || !auth.user) return json({ error: 'unauthorised' }, 401);

  const serviceUrl = Deno.env.get('CAS_SERVICE_URL');
  const serviceToken = Deno.env.get('CAS_SERVICE_TOKEN');
  if (!serviceUrl || !serviceToken) return json({ error: 'not_configured' }, 503);

  // The phone sends { pdf: base64, password } as JSON; React Native's multipart upload of picked files is unreliable.
  let body: { pdf?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: 'bad_request' }, 400);
  }
  const { pdf, password } = body ?? {};
  const passwordOk = typeof password === 'string' ? password.length <= MAX_PASSWORD : password === undefined && !options.passwordRequired;
  if (typeof pdf !== 'string' || pdf.length === 0 || !passwordOk) return json({ error: 'bad_request' }, 400);
  if (pdf.length * 0.75 > MAX_BYTES) return json({ error: 'too_large' }, 413);
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0));
  } catch {
    return json({ error: 'bad_request' }, 400);
  }

  const upstream = new FormData();
  upstream.append('file', new Blob([bytes], { type: 'application/pdf' }), options.fileName);
  upstream.append('password', typeof password === 'string' ? password : '');
  let response: Response;
  try {
    response = await fetch(`${serviceUrl.replace(/\/$/, '')}${options.path}`, {
      method: 'POST',
      headers: { 'X-Service-Token': serviceToken },
      body: upstream,
      signal: AbortSignal.timeout(120_000),
    });
  } catch (error) {
    console.error(`parser ${options.path} unreachable`, (error as Error).name);
    return json({ error: 'service_unavailable' }, 502);
  }
  if (response.ok) {
    return new Response(await response.text(), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  const detail = ((await response.json().catch(() => null)) as { detail?: unknown } | null)?.detail;
  if (typeof detail === 'string' && READ_ERRORS.has(detail)) return json({ error: detail }, response.status === 413 ? 413 : 422);
  // A refused token means the two secrets differ: a setup problem, not the user's.
  console.error(`parser ${options.path} answered`, response.status);
  return json({ error: response.status === 401 ? 'not_configured' : 'service_unavailable' }, response.status === 401 ? 503 : 502);
}
