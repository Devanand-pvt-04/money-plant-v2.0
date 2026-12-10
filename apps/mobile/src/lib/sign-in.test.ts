import { describe, expect, it } from 'vitest';
import { SIGN_IN_ERRORS, signInErrorMessage } from './sign-in';

describe('signInErrorMessage', () => {
  it('explains a failed captcha', () => {
    expect(signInErrorMessage({ message: 'captcha protection: request disallowed (timeout-or-duplicate)', status: 400, code: 'captcha_failed' })).toBe(
      SIGN_IN_ERRORS.captcha,
    );
    expect(signInErrorMessage({ message: 'captcha verification process failed' })).toBe(SIGN_IN_ERRORS.captcha);
  });

  it('explains rate limits by code, status or wording', () => {
    expect(signInErrorMessage({ message: 'email rate limit exceeded', status: 429, code: 'over_email_send_rate_limit' })).toBe(SIGN_IN_ERRORS.tooMany);
    expect(signInErrorMessage({ message: 'Request rate limit reached', code: 'over_request_rate_limit' })).toBe(SIGN_IN_ERRORS.tooMany);
    expect(signInErrorMessage({ message: 'anything', status: 429 })).toBe(SIGN_IN_ERRORS.tooMany);
    expect(signInErrorMessage({ message: 'For security purposes, you can only request this after 42 seconds.' })).toBe(SIGN_IN_ERRORS.tooMany);
  });

  it('explains paused sign-ups and a bad email', () => {
    expect(signInErrorMessage({ message: 'Signups not allowed for otp', code: 'signup_disabled' })).toBe(SIGN_IN_ERRORS.closed);
    expect(signInErrorMessage({ message: 'Email address "x" is invalid', code: 'email_address_invalid' })).toBe(SIGN_IN_ERRORS.badEmail);
  });

  it('passes anything else through', () => {
    expect(signInErrorMessage({ message: 'Error sending magic link email', status: 500 })).toBe('Error sending magic link email');
    expect(signInErrorMessage({ message: '' })).toBe("Couldn't send the code. Try again.");
  });
});
