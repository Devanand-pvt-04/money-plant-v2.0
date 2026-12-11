import { describe, expect, it } from 'vitest';
import { captchaNavigation, captchaPage, parseCaptchaMessage, siteKey } from './captcha';
import { webAppUrl } from './web-app';

describe('siteKey', () => {
  it('takes a Turnstile site key and refuses anything else', () => {
    expect(siteKey(' 0x4AAAAAAAAbcdEFGH_ij-K ')).toBe('0x4AAAAAAAAbcdEFGH_ij-K');
    expect(siteKey(undefined)).toBeNull();
    expect(siteKey('')).toBeNull();
    expect(siteKey('"></script><script>alert(1)</script>')).toBeNull();
  });
});

describe('parseCaptchaMessage', () => {
  it('reads tokens, expiry and errors', () => {
    expect(parseCaptchaMessage('{"kind":"token","token":"abc"}')).toEqual({ kind: 'token', token: 'abc' });
    expect(parseCaptchaMessage('{"kind":"expired"}')).toEqual({ kind: 'expired' });
    expect(parseCaptchaMessage('{"kind":"error","code":"110200"}')).toEqual({ kind: 'error', code: '110200' });
    expect(parseCaptchaMessage('{"kind":"error"}')).toEqual({ kind: 'error', code: '' });
  });

  it('ignores anything else', () => {
    expect(parseCaptchaMessage('not json')).toBeNull();
    expect(parseCaptchaMessage('{"kind":"token","token":""}')).toBeNull();
    expect(parseCaptchaMessage('{"kind":"token","token":5}')).toBeNull();
    expect(parseCaptchaMessage('{"kind":"other"}')).toBeNull();
    expect(parseCaptchaMessage('null')).toBeNull();
    expect(parseCaptchaMessage(42)).toBeNull();
    expect(parseCaptchaMessage('x'.repeat(5000))).toBeNull();
  });
});

describe('captchaPage', () => {
  it('renders the widget with the site key and theme', () => {
    const page = captchaPage({ siteKey: '0x4AAAAAAAAbcd', theme: 'dark', background: '#121413' });
    expect(page).toContain('sitekey:"0x4AAAAAAAAbcd"');
    expect(page).toContain('theme:"dark"');
    expect(page).toContain('background:#121413');
    expect(page).toContain('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onTurnstileLoad');
  });

  it('keeps values from closing the script or the style', () => {
    const page = captchaPage({ siteKey: '</script><b>', theme: 'light', background: 'red;}</style>' });
    expect(page).not.toContain('</script><b>');
    expect(page).toContain('\\u003c/script>\\u003cb>');
    expect(page).toContain('background:transparent');
  });
});

describe('webAppUrl', () => {
  it('uses an https address without a trailing slash', () => {
    expect(webAppUrl('https://app.example.org/')).toBe('https://app.example.org');
    expect(webAppUrl(undefined)).toBe('https://money-plant-v2.pages.dev');
    expect(webAppUrl('http://insecure.example.org')).toBe('https://money-plant-v2.pages.dev');
    expect(webAppUrl('https://example.org/path')).toBe('https://money-plant-v2.pages.dev');
  });
});

describe('captchaNavigation', () => {
  const origin = 'https://money-plant-v2.pages.dev';
  it('loads the page and the challenge in place', () => {
    expect(captchaNavigation('about:blank', origin)).toBe('load');
    expect(captchaNavigation('about:srcdoc', origin)).toBe('load');
    expect(captchaNavigation(origin, origin)).toBe('load');
    expect(captchaNavigation(`${origin}/`, origin)).toBe('load');
    expect(captchaNavigation('https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile/if/ov2/av0/rcv/x', origin)).toBe('load');
  });

  it('opens anything else in the browser', () => {
    expect(captchaNavigation('https://www.cloudflare.com/privacypolicy/', origin)).toBe('open');
    expect(captchaNavigation('https://money-plant-v2.pages.dev.evil.example/', origin)).toBe('open');
    expect(captchaNavigation('https://challenges.cloudflare.com.evil.example/', origin)).toBe('open');
  });
});
