/** Supabase hands back plain objects with a message and a code; keep both rather than "[object Object]". */
export function toError(error: unknown): Error {
  if (error instanceof Error) return error;
  if (typeof error === 'object' && error !== null && typeof (error as { message?: unknown }).message === 'string') {
    const { message, code } = error as { message: string; code?: unknown };
    const e = new Error(typeof code === 'string' && code ? `${code} ${message}` : message);
    e.name = 'ServerError';
    return e;
  }
  return new Error(String(error));
}

/** Whether a call failed because the phone couldn't reach the server, as opposed to the server saying no. */
export function isOffline(error: unknown): boolean {
  const e = toError(error);
  return /network request failed|failed to fetch|fetch failed|FunctionsFetchError|FunctionsRelayError|AuthRetryableFetchError|timed? ?out|aborted/i.test(
    `${e.name} ${e.message}`,
  );
}
