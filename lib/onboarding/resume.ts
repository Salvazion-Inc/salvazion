import { safeNextPath } from '@/lib/auth/paths';
import {
  peekPendingCheckout,
  premiumCheckoutPath,
} from '@/lib/billing/checkout-intent';

const DASHBOARD = '/hub/dashboard';
const ONBOARDING = '/hub/onboarding';

function isOnboardingPath(path: string): boolean {
  const pathname = path.split(/[?#]/)[0].replace(/\/+$/, '');
  return pathname === ONBOARDING;
}

/**
 * Where to send the user after /hub/onboarding (final "Start my day" CTA, or
 * when onboarding was already completed).
 *
 * Honors a safe `?next=` (e.g. Premium checkout resume) and a pending checkout,
 * but never returns /hub/onboarding itself: signup/login default `next` to
 * /hub/onboarding, so the page can be opened as
 * /hub/onboarding?next=%2Fhub%2Fonboarding. Resuming there was a no-op
 * navigation that left the user on the last onboarding step (CP-35).
 */
export function resumeAfterOnboarding(): string {
  if (typeof window === 'undefined') return DASHBOARD;
  const q = new URLSearchParams(window.location.search).get('next');
  if (q) {
    const safe = safeNextPath(q, DASHBOARD);
    return isOnboardingPath(safe) ? DASHBOARD : safe;
  }
  const pending = peekPendingCheckout();
  if (pending) return premiumCheckoutPath(pending);
  return DASHBOARD;
}
