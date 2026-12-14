import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { newerBuild } from './web-build';
import type { WebUpdate } from './web-update';

/**
 * The web app's update check (decision 0050). An installed web app often
 * comes back from the background instead of opening fresh, so it can run an
 * old build for days. When it opens or comes back, this asks the server which
 * build is newest (version.json, written by scripts/web-precache.mjs) and, if
 * it differs from the one running, the update banner offers a restart.
 */

declare global {
  interface Window {
    /** This page's build id, set in public/index.html. */
    moneyPlantBuild?: string;
    /** Hides the repair offer in public/index.html. */
    moneyPlantStarted?: () => void;
  }
}

/** A check on opening or returning at most this often. */
const CHECK_EVERY_MS = 60_000;
/** Asks the service worker to wait for the network instead of opening the stored page (public/sw.js). */
const UPDATE_PARAM = 'update';

async function readVersionFile(): Promise<unknown> {
  try {
    const response = await fetch('/version.json', { cache: 'no-store' });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

export function useWebUpdate(): WebUpdate {
  const [latest, setLatest] = useState<string | null>(null);

  useEffect(() => {
    let lastCheck = 0;
    const check = async () => {
      if (Date.now() - lastCheck < CHECK_EVERY_MS) return;
      lastCheck = Date.now();
      // The service worker fetches the new build's files in the background.
      navigator.serviceWorker
        ?.getRegistration()
        .then((registration) => registration?.update())
        .catch(() => {});
      const build = newerBuild(window.moneyPlantBuild, await readVersionFile());
      if (build) setLatest(build);
    };
    void check();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void check();
    });
    return () => sub.remove();
  }, []);

  return {
    ready: latest !== null,
    id: latest ?? '',
    apply: () => location.replace(`/?${UPDATE_PARAM}=${latest ?? ''}`),
  };
}

/** Tells the page the app is running, and tidies the address after an update restart. */
export function markStarted(): void {
  window.moneyPlantStarted?.();
  const url = new URL(location.href);
  if (url.searchParams.has(UPDATE_PARAM)) {
    url.searchParams.delete(UPDATE_PARAM);
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  }
}
