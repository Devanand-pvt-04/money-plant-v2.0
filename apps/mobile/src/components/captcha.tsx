import { useMemo, useState } from 'react';
import { Linking, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { CAPTCHA_FAILED, captchaNavigation, captchaPage, parseCaptchaMessage, type CaptchaProps } from '@/lib/captcha';
import { useScheme } from '@/lib/theme';
import { WEB_APP_URL } from '@/lib/web-app';
import { Button, ErrorText, makeStyles, useColors } from './ui';

/**
 * ACC-8 (decision 0048): Cloudflare Turnstile on Android, in a WebView. The
 * page is given the web app's address, so Turnstile sees an allowed hostname;
 * a link inside it (Cloudflare's privacy terms) opens in the browser instead.
 */
export function Captcha({ siteKey, onToken, resetKey }: CaptchaProps) {
  const colors = useColors();
  const styles = useStyles();
  const theme = useScheme();
  const [retries, setRetries] = useState(0);
  const [failed, setFailed] = useState(false);
  const html = useMemo(() => captchaPage({ siteKey, theme, background: colors.background }), [siteKey, theme, colors.background]);

  function onMessage(event: WebViewMessageEvent) {
    const message = parseCaptchaMessage(event.nativeEvent.data);
    if (!message) return;
    if (message.kind === 'token') {
      setFailed(false);
      onToken(message.token);
    } else {
      onToken(null);
      if (message.kind === 'error') setFailed(true);
    }
  }

  return (
    <View>
      <WebView
        key={`${resetKey}-${retries}-${theme}`}
        style={styles.frame}
        containerStyle={styles.frame}
        source={{ html, baseUrl: WEB_APP_URL }}
        originWhitelist={['*']}
        javaScriptEnabled
        domStorageEnabled
        setSupportMultipleWindows={false}
        scrollEnabled={false}
        overScrollMode="never"
        onMessage={onMessage}
        onError={() => setFailed(true)}
        onShouldStartLoadWithRequest={(request) => {
          if (!request.isTopFrame || captchaNavigation(request.url, WEB_APP_URL) === 'load') return true;
          void Linking.openURL(request.url).catch(() => {});
          return false;
        }}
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

const useStyles = makeStyles((colors) => ({
  frame: { height: 72, backgroundColor: colors.background },
}));
