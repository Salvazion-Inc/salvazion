/**
 * Google sign-in via Google Identity Services (GIS) + supabase.auth.signInWithIdToken.
 *
 * Why: the Supabase OAuth redirect flow shows Google's consent screen as
 * "continue to <project>.supabase.co". With GIS the ID token is issued to our
 * own Google OAuth Client ID (shown as Salvazion / salvazion.org) and handed to
 * Supabase directly, so no supabase.co host appears.
 *
 * Feature flag (default OFF = current OAuth redirect flow, unchanged):
 *   NEXT_PUBLIC_GOOGLE_GIS=1
 *   NEXT_PUBLIC_GOOGLE_CLIENT_ID=<web client id>.apps.googleusercontent.com
 * Both are public values (no secrets). See docs/auth-google-gis.md.
 */

import { createClient } from '@/lib/supabase/client';
import { stampAfterGisSignIn } from '@/lib/auth/gis-profile-stamp';

const GIS_SRC = 'https://accounts.google.com/gsi/client';

export function googleGisClientId(): string | null {
  if (process.env.NEXT_PUBLIC_GOOGLE_GIS !== '1') return null;
  const id = (process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || '').trim();
  return id.endsWith('.apps.googleusercontent.com') ? id : null;
}

export function isGoogleGisEnabled(): boolean {
  return googleGisClientId() !== null;
}

/**
 * What the GIS button does when the GIS script fails to load or initialize.
 * Never 'oauth': falling back to the Supabase OAuth redirect would send the
 * user to Google showing "continue to <project>.supabase.co" again.
 */
export function gisFailureBehavior(): 'error_with_retry' {
  return 'error_with_retry';
}

type GisCredentialResponse = { credential?: string };
type GisApi = {
  accounts: {
    id: {
      initialize: (cfg: Record<string, unknown>) => void;
      renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
      cancel?: () => void;
    };
  };
};

declare global {
  interface Window {
    google?: GisApi;
  }
}

let loader: Promise<GisApi> | null = null;
let loaderScript: HTMLScriptElement | null = null;

export const GIS_RENDER_TIMEOUT_MS = 8000;

/** Drop a script load that hung, so a retry can request the script again. */
export function resetPendingGoogleGis(): void {
  if (typeof window === 'undefined' || window.google?.accounts?.id) return;
  if (loaderScript) {
    loaderScript.onload = null;
    loaderScript.onerror = null;
    loaderScript.remove();
  }
  loaderScript = null;
  loader = null;
}

export function loadGis(): Promise<GisApi> {
  if (typeof window === 'undefined') return Promise.reject(new Error('no_window'));
  if (window.google?.accounts?.id) return Promise.resolve(window.google);
  if (loader) return loader;
  loader = new Promise<GisApi>((resolve, reject) => {
    const s = document.createElement('script');
    loaderScript = s;
    s.src = GIS_SRC;
    s.async = true;
    s.defer = true;
    s.onload = () => {
      loaderScript = null;
      if (window.google?.accounts?.id) resolve(window.google);
      else {
        loader = null;
        s.remove();
        reject(new Error('gis_unavailable'));
      }
    };
    s.onerror = () => {
      loader = null;
      loaderScript = null;
      s.remove();
      reject(new Error('gis_load_failed'));
    };
    document.head.appendChild(s);
  });
  return loader;
}

/** Download the GIS script only. Does not initialize GIS or render a sign-in button. */
export function preloadGoogleGis(): void {
  if (!isGoogleGisEnabled()) return;
  void loadGis().catch(() => {
    // The regular mount (after accepting terms) retries and shows the error state.
  });
}

export function hasGoogleGisSize(frame: Pick<HTMLElement, 'offsetWidth' | 'offsetHeight'> | null): boolean {
  return !!frame && frame.offsetWidth > 0 && frame.offsetHeight > 0;
}

export function googleGisButtonWidth(width: number | undefined): number {
  return Math.max(200, Math.min(400, Math.round(width || 320)));
}

/**
 * Notify once the Google button iframe has loaded and has a non-zero size.
 * The page is dark; matching the iframe to Google's light document keeps its
 * background transparent instead of painting white corners.
 * Returns a cleanup function.
 */
export function observeGoogleGisButton(el: HTMLElement, onReady: () => void): () => void {
  let stopped = false;
  let loaded = false;
  let frame: HTMLIFrameElement | null = null;

  const stop = () => {
    stopped = true;
    observer.disconnect();
    resize?.disconnect();
    frame?.removeEventListener('load', onLoad);
    frame = null;
  };
  const check = () => {
    if (stopped || !loaded || !hasGoogleGisSize(frame)) return;
    stop();
    onReady();
  };
  const onLoad = () => {
    loaded = true;
    check();
  };
  const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(check) : null;

  const scan = () => {
    if (stopped) return;
    const found = el.querySelector('iframe');
    if (!found || found === frame) {
      check();
      return;
    }
    frame?.removeEventListener('load', onLoad);
    resize?.disconnect();
    frame = found;
    loaded = false;
    frame.addEventListener('load', onLoad);
    resize?.observe(frame);
  };

  const observer = new MutationObserver(scan);
  observer.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
  scan();
  return stop;
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Raw nonce for Supabase + its SHA-256 hex for Google (Supabase compares hashes). */
export async function makeNonce(): Promise<{ raw: string; hashed: string }> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const raw = btoa(String.fromCharCode(...bytes)).replace(/[^a-zA-Z0-9]/g, '');
  const hashed = toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw)));
  return { raw, hashed };
}

/**
 * Render Google's official button into `el`. On success the Supabase session is
 * set (cookies via @supabase/ssr browser client) and `onSignedIn` runs.
 */
export async function mountGoogleGisButton(
  el: HTMLElement,
  opts: {
    locale?: string;
    width?: number;
    onSignedIn: () => void;
    onError: (msg: string) => void;
    isCancelled?: () => boolean;
  }
): Promise<void> {
  const clientId = googleGisClientId();
  if (!clientId) throw new Error('gis_disabled');
  const google = await loadGis();
  const nonce = await makeNonce();
  // Terms were unchecked or the component changed while GIS was loading.
  if (opts.isCancelled?.()) return;

  google.accounts.id.initialize({
    client_id: clientId,
    nonce: nonce.hashed,
    use_fedcm_for_prompt: true,
    itp_support: true,
    callback: async (res: GisCredentialResponse) => {
      if (opts.isCancelled?.()) return;
      if (!res.credential) {
        opts.onError('Google no devolvió credenciales');
        return;
      }
      try {
        const supabase = createClient();
        const { data, error } = await supabase.auth.signInWithIdToken({
          provider: 'google',
          token: res.credential,
          nonce: nonce.raw,
        });
        if (error) {
          opts.onError(error.message);
          return;
        }
        // GIS skips /auth/callback: keep first-touch UTM + Google avatar/name.
        // Best-effort, capped, never throws; navigation continues regardless.
        await stampAfterGisSignIn(
          supabase,
          data?.user ?? data?.session?.user,
          typeof document !== 'undefined' ? document.cookie : undefined
        ).catch(() => {});
        opts.onSignedIn();
      } catch (e) {
        opts.onError(e instanceof Error ? e.message : 'No se pudo iniciar sesión con Google');
      }
    },
  });

  google.accounts.id.renderButton(el, {
    type: 'standard',
    theme: 'filled_black',
    shape: 'pill',
    size: 'large',
    text: 'continue_with',
    logo_alignment: 'center',
    width: googleGisButtonWidth(el.clientWidth || opts.width),
    locale: opts.locale,
  });
}
