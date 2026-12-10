/**
 * The web app's address (decision 0039). The privacy policy and the account
 * deletion page are served there (decision 0048), and the Android captcha
 * runs as a page of this address, so its hostname must be in the Turnstile
 * widget's allowed hostnames. Set EXPO_PUBLIC_WEB_APP_URL when the web app
 * moves to another address.
 */
const DEFAULT_WEB_APP_URL = 'https://money-plant-v2.pages.dev';

export const WEB_APP_URL = webAppUrl(process.env.EXPO_PUBLIC_WEB_APP_URL);

export const PRIVACY_POLICY_URL = `${WEB_APP_URL}/privacy`;
export const DELETE_ACCOUNT_URL = `${WEB_APP_URL}/delete-account`;

/** An https origin with no trailing slash, or the default address when the setting is missing or not https. */
export function webAppUrl(setting: string | undefined): string {
  const value = setting?.trim().replace(/\/+$/, '');
  return value && /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(value) ? value : DEFAULT_WEB_APP_URL;
}
