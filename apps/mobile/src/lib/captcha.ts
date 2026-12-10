/**
 * The sign-in captcha (ACC-8, decision 0048): Cloudflare Turnstile, checked by
 * Supabase Auth when the app asks for a sign-in code. The site key is public
 * and ships in the app; the secret key lives only in Supabase.
 *
 * With no site key (local development) the app shows no captcha and sends no
 * token, and the local Supabase has captcha off.
 */
const SITE_KEY_PATTERN = /^[0-9A-Za-z_-]{1,100}$/;

export const CAPTCHA_SITE_KEY = siteKey(process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY);

/** What the sign-in screen gives the captcha widget (components/captcha.tsx and captcha.web.tsx). */
export interface CaptchaProps {
  siteKey: string;
  /** A new token, or null when the last one expired or the check failed. */
  onToken: (token: string | null) => void;
  /** Changing this starts a fresh check, since a token works only once. */
  resetKey: number;
}

export const CAPTCHA_FAILED = "The check that you're a person couldn't finish. Check your connection, then try again.";

/** What the widget reports: a token to send with the request, or that the last one is no longer good. */
export type CaptchaEvent = { kind: 'token'; token: string } | { kind: 'expired' } | { kind: 'error'; code: string };

/** The site key when it looks like one, else null. */
export function siteKey(setting: string | undefined): string | null {
  const value = setting?.trim();
  return value && SITE_KEY_PATTERN.test(value) ? value : null;
}

/** Reads a message from the captcha page. Anything unexpected is ignored. */
export function parseCaptchaMessage(data: unknown): CaptchaEvent | null {
  if (typeof data !== 'string' || data.length > 4096) return null;
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const message = value as { kind?: unknown; token?: unknown; code?: unknown };
  if (message.kind === 'token' && typeof message.token === 'string' && message.token.length > 0) return { kind: 'token', token: message.token };
  if (message.kind === 'expired') return { kind: 'expired' };
  if (message.kind === 'error') return { kind: 'error', code: typeof message.code === 'string' ? message.code.slice(0, 40) : '' };
  return null;
}

export interface CaptchaPageOptions {
  siteKey: string;
  theme: 'light' | 'dark';
  /** The page background, so the widget sits on the screen's own colour. */
  background: string;
}

/**
 * The page the Android app loads in a WebView. It renders Turnstile and posts
 * each event to the app as JSON. Values are written as JSON with `<` escaped,
 * so nothing in them can close the script.
 */
export function captchaPage({ siteKey: key, theme, background }: CaptchaPageOptions): string {
  const safe = (v: string) => JSON.stringify(v).replace(/</g, '\\u003c');
  const colour = /^#[0-9a-f]{3,8}$/i.test(background) ? background : 'transparent';
  return `<!DOCTYPE html>
<html><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>html,body{margin:0;padding:0;background:${colour};overflow:hidden}#widget{display:flex;justify-content:center}</style>
<script>
function send(m){window.ReactNativeWebView.postMessage(JSON.stringify(m));}
function onTurnstileLoad(){
  turnstile.render('#widget',{
    sitekey:${safe(key)},
    theme:${safe(theme)},
    size:'flexible',
    callback:function(t){send({kind:'token',token:t});},
    'expired-callback':function(){send({kind:'expired'});},
    'timeout-callback':function(){send({kind:'expired'});},
    'error-callback':function(c){send({kind:'error',code:String(c)});}
  });
}
</script>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onTurnstileLoad" async defer onerror="send({kind:'error',code:'load'})"></script>
</head><body><div id="widget"></div></body></html>`;
}

/**
 * Where a navigation inside the Android captcha goes: the page itself and
 * Cloudflare's challenge frames load in place; any other link (Cloudflare's
 * privacy terms) opens in the browser.
 */
export function captchaNavigation(url: string, pageOrigin: string): 'load' | 'open' {
  if (url.startsWith('about:') || url === pageOrigin || url.startsWith(`${pageOrigin}/`)) return 'load';
  if (url.startsWith('https://challenges.cloudflare.com/')) return 'load';
  return 'open';
}
