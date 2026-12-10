/**
 * ACC-1 and ACC-8: what the sign-in screen says when Supabase Auth turns down
 * a request for a code. Open sign-up (decision 0048) puts a captcha and rate
 * limits in front of it, and their errors would otherwise reach the person as
 * server wording.
 */

export interface AuthFailure {
  message: string;
  status?: number;
  code?: string;
}

export const SIGN_IN_ERRORS = {
  captcha: "The check that you're a person didn't go through. Try it again.",
  tooMany: 'Too many codes were asked for just now. Wait a few minutes, then try again.',
  closed: 'New sign-ups are paused for now. Please try again later.',
  badEmail: "That email address doesn't look right. Check it and try again.",
} as const;

/** A short, plain message for a failed request for a sign-in code. */
export function signInErrorMessage(error: AuthFailure): string {
  const code = error.code ?? '';
  const message = error.message ?? '';
  if (code === 'captcha_failed' || /captcha/i.test(message)) return SIGN_IN_ERRORS.captcha;
  if (code.startsWith('over_') || error.status === 429 || /rate limit|only request this after/i.test(message)) return SIGN_IN_ERRORS.tooMany;
  if (code === 'signup_disabled' || /signups? not allowed/i.test(message)) return SIGN_IN_ERRORS.closed;
  if (code === 'email_address_invalid' || code === 'validation_failed') return SIGN_IN_ERRORS.badEmail;
  return message || "Couldn't send the code. Try again.";
}
