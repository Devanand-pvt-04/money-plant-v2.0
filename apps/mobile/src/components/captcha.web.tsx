import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { CAPTCHA_FAILED, type CaptchaProps } from '@/lib/captcha';
import { useScheme } from '@/lib/theme';
import { Button, ErrorText, makeStyles } from './ui';

interface Turnstile {
  render(container: HTMLElement, options: Record<string, unknown>): string | undefined;
  remove(widgetId: string): void;
}

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loading: Promise<Turnstile> | null = null;

/** Loads Turnstile's script once per page. */
function loadTurnstile(): Promise<Turnstile> {
  const ready = (window as unknown as { turnstile?: Turnstile }).turnstile;
  if (ready) return Promise.resolve(ready);
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      const loaded = (window as unknown as { turnstile?: Turnstile }).turnstile;
      if (loaded) resolve(loaded);
      else reject(new Error('turnstile missing'));
    };
    script.onerror = () => reject(new Error('turnstile failed to load'));
    document.head.appendChild(script);
  }).catch((e: unknown) => {
    loading = null;
    throw e;
  });
  return loading;
}

/** ACC-8 (decision 0048): Cloudflare Turnstile in the web app, rendered straight into the page. */
export function Captcha({ siteKey, onToken, resetKey }: CaptchaProps) {
  const styles = useStyles();
  const theme = useScheme();
  // On the web a View is a div.
  const box = useRef<unknown>(null);
  const [retries, setRetries] = useState(0);
  const [failed, setFailed] = useState(false);
  const latest = useRef(onToken);
  latest.current = onToken;

  useEffect(() => {
    const container = box.current as HTMLElement | null;
    if (!container) return;
    let widget: string | undefined;
    let api: Turnstile | null = null;
    let gone = false;
    loadTurnstile().then(
      (turnstile) => {
        if (gone) return;
        api = turnstile;
        widget = turnstile.render(container, {
          sitekey: siteKey,
          theme,
          size: 'flexible',
          callback: (token: string) => {
            setFailed(false);
            latest.current(token);
          },
          'expired-callback': () => latest.current(null),
          'timeout-callback': () => latest.current(null),
          'error-callback': () => {
            latest.current(null);
            setFailed(true);
          },
        });
      },
      () => !gone && setFailed(true),
    );
    return () => {
      gone = true;
      if (api && widget) api.remove(widget);
    };
  }, [siteKey, theme, resetKey, retries]);

  return (
    <View>
      <View
        ref={(element) => {
          box.current = element;
        }}
        style={styles.frame}
      />
      {failed && (
        <>
          <ErrorText>{CAPTCHA_FAILED}</ErrorText>
          <Button
            title="Try again"
            variant="secondary"
            onPress={() => {
              setFailed(false);
              onToken(null);
              setRetries((n) => n + 1);
            }}
          />
        </>
      )}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  frame: { minHeight: 65 },
}));
