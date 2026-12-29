'use client';

import { useEffect, useRef, useState } from 'react';
import { signInWithGoogle } from '@/lib/auth/google-oauth';
import { GIS_RENDER_TIMEOUT_MS, gisFailureBehavior, isGoogleGisEnabled, mountGoogleGisButton, observeGoogleGisButton, preloadGoogleGis, resetPendingGoogleGis } from '@/lib/auth/google-gis';
import { safeNextPath } from '@/lib/auth/paths';
import { useI18n } from '@/components/I18nProvider';
import { mapAuthError } from '@/lib/auth/paths';

interface Props {
  next?: string;
  className?: string;
  onError?: (msg: string) => void;
  disabled?: boolean;
}

/** Login / sign-up with Gmail (Google). Flag NEXT_PUBLIC_GOOGLE_GIS=1 → GIS + signInWithIdToken. */
export default function GoogleAuthButton(props: Props) {
  return isGoogleGisEnabled() ? <GoogleGisButton {...props} /> : <GoogleOAuthButton {...props} />;
}

/** GIS path: Google's official button; no "continue to …supabase.co" screen. */
function GoogleGisButton({ next = '/hub/dashboard', className = '', onError, disabled = false }: Props) {
  const { t, lang } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false);

  // Parents pass inline callbacks; keep the latest one without remounting GIS.
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  // Reset the ready state before rendering a new GIS configuration, so a stale
  // iframe container never shows as an empty gap.
  const [rendered, setRendered] = useState({ disabled, lang, next, attempt });
  if (
    rendered.disabled !== disabled ||
    rendered.lang !== lang ||
    rendered.next !== next ||
    rendered.attempt !== attempt
  ) {
    setRendered({ disabled, lang, next, attempt });
    setReady(false);
  }

  // Preload only the script, even before terms are accepted. GIS is initialized
  // below, only after the user accepts the terms.
  useEffect(() => {
    preloadGoogleGis();
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el || disabled || failed) return;
    let cancelled = false;
    el.innerHTML = '';
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      cancelled = true;
      stopObserving();
      resetPendingGoogleGis();
      setFailed(true);
    }, GIS_RENDER_TIMEOUT_MS);
    const stopObserving = observeGoogleGisButton(el, () => {
      if (cancelled) return;
      window.clearTimeout(timer);
      setReady(true);
    });
    mountGoogleGisButton(el, {
      locale: lang,
      width: el.clientWidth,
      isCancelled: () => cancelled,
      onSignedIn: () => {
        window.location.assign(safeNextPath(next, '/hub/dashboard'));
      },
      onError: (msg) => onErrorRef.current?.(mapAuthError(msg, lang)),
    }).catch(() => {
      if (cancelled) return;
      window.clearTimeout(timer);
      setFailed(true);
    });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      stopObserving();
      el.innerHTML = '';
    };
  }, [disabled, failed, lang, next, attempt]);

  // Script blocked / failed to load or initialize → clear error + retry.
  // gisFailureBehavior() is 'error_with_retry': never the Supabase OAuth redirect,
  // which would show "continue to <project>.supabase.co" again (CP-21/CP-23).
  if (failed && gisFailureBehavior() === 'error_with_retry') {
    return (
      <div className={`w-full space-y-2 ${className}`}>
        <p role="alert" className="text-xs text-center text-amber-400/90">
          {t('auth.errGeneric')}
        </p>
        <button
          type="button"
          onClick={() => {
            setFailed(false);
            setAttempt((n) => n + 1);
          }}
          className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-2xl border border-[var(--border-strong)] bg-white/[0.06] text-[#D8E1D9] text-sm font-semibold hover:bg-[var(--surface-active)] transition"
          aria-label={t('auth.continueWithGoogle')}
        >
          <GoogleLogo className="w-4 h-4 shrink-0" />
          <span>{t('auth.continueWithGoogle')}</span>
        </button>
      </div>
    );
  }

  const showGis = ready && !disabled;

  // Same reserved height before accepting terms, while loading, and after GIS renders.
  // Use opacity instead of visibility:hidden: GIS does not size the iframe while it is visibility:hidden.
  return (
    <div className={`relative w-full h-[44px] bg-transparent ${className}`} aria-busy={!disabled && !ready}>
      <div
        ref={ref}
        data-google-gis=""
        className={`w-full flex justify-center items-center h-[44px] bg-transparent ${showGis ? '' : 'opacity-0 pointer-events-none'}`}
        aria-hidden={!showGis}
        inert={!showGis}
      />
      {!showGis && (
        <button
          type="button"
          onClick={() => {
            if (disabled) onError?.(t('auth.acceptTermsRequired'));
          }}
          aria-disabled={disabled ? undefined : true}
          className="absolute inset-0 w-full inline-flex items-center justify-center gap-2 px-4 rounded-2xl border border-[var(--border-strong)] bg-white/[0.06] text-[#D8E1D9] text-sm font-semibold opacity-50"
          aria-label={t('auth.continueWithGoogle')}
        >
          <GoogleLogo className="w-4 h-4 shrink-0" />
          <span>{t('auth.continueWithGoogle')}</span>
        </button>
      )}
    </div>
  );
}

/** Current path: Supabase OAuth redirect (default, flag off). */
function GoogleOAuthButton({
  next = '/hub/dashboard',
  className = '',
  onError,
  disabled = false,
}: Props) {
  const { t, lang } = useI18n();
  const [loading, setLoading] = useState(false);

  async function handleClick() {
    if (disabled) {
      onError?.(t('auth.acceptTermsRequired'));
      return;
    }
    setLoading(true);
    const { error } = await signInWithGoogle({ next });
    if (error) {
      onError?.(mapAuthError(error, lang));
      setLoading(false);
    }
  }

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      disabled={loading || disabled}
      className={`w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-2xl border border-[var(--border-strong)] bg-white/[0.06] text-[#D8E1D9] text-sm font-semibold hover:bg-[var(--surface-active)] transition disabled:opacity-50 ${className}`}
      aria-label={t('auth.continueWithGoogle')}
    >
      <GoogleLogo className="w-4 h-4 shrink-0" />
      <span>{loading ? t('auth.processing') : t('auth.continueWithGoogle')}</span>
    </button>
  );
}

function GoogleLogo({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className}>
      <path
        fill="#EA4335"
        d="M12 10.2v3.9h5.5c-.2 1.3-1.6 3.8-5.5 3.8-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.9 3.2 14.7 2.2 12 2.2 6.8 2.2 2.6 6.4 2.6 11.6S6.8 21 12 21c5.5 0 9.1-3.9 9.1-9.3 0-.6-.1-1.1-.2-1.5H12z"
      />
      <path
        fill="#34A853"
        d="M3.9 7.5l3.2 2.3C8 7.6 9.8 6.3 12 6.3c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.9 3.2 14.7 2.2 12 2.2 8.2 2.2 4.9 4.4 3.9 7.5z"
        opacity="0"
      />
      <path
        fill="#4285F4"
        d="M12 21c2.7 0 4.9-.9 6.5-2.4l-3.2-2.5c-.9.6-2 1-3.3 1-3.2 0-5.9-2.1-6.9-5l-3.2 2.5C3.9 18.6 7.6 21 12 21z"
      />
      <path
        fill="#FBBC05"
        d="M5.1 14.1c-.2-.6-.4-1.3-.4-2s.1-1.4.4-2L1.9 7.6C1.3 8.9 1 10.2 1 11.6s.3 2.7.9 4l3.2-1.5z"
      />
      <path
        fill="#EA4335"
        d="M12 6.3c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.9 3.2 14.7 2.2 12 2.2 8.2 2.2 4.9 4.4 3.9 7.5l3.2 2.3C8 7.6 9.8 6.3 12 6.3z"
      />
      <path
        fill="#4285F4"
        d="M21.1 11.6c0-.6-.1-1.1-.2-1.5H12v3.9h5.5c-.3 1.3-1.1 2.3-2.2 3l3.2 2.5c1.9-1.7 2.6-4.3 2.6-7.9z"
      />
    </svg>
  );
}
