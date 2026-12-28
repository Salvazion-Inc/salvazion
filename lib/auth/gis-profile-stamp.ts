/**
 * Post sign-in profile stamp for the GIS Google flow (SLV-GOOGLE-OAUTH-BRAND-20261225-1).
 *
 * GIS signs in with supabase.auth.signInWithIdToken in the browser, so the
 * request never passes through /auth/callback, where the OAuth redirect flow
 * stamps first-touch UTM (stampProfileUtm) and seeds the Google avatar/name.
 * This helper does the same writes from the browser client, under the user's
 * own session (RLS: "Users can update own profile", auth.uid() = id).
 * Best-effort: never throws, never blocks navigation beyond a short cap.
 */

import type { SupabaseClient, User } from '@supabase/supabase-js';
import { UTM_COOKIE } from '@/lib/attribution/utm';
import { stampProfileUtm } from '@/lib/attribution/utm-server';

/** Raw slz_utm cookie value from document.cookie (cookie is not httpOnly). */
export function readUtmCookieFromDocument(cookieString: string | undefined | null): string | undefined {
  if (!cookieString) return undefined;
  const m = cookieString.match(new RegExp(`(?:^|; )` + UTM_COOKIE + `=([^;]*)`));
  return m?.[1];
}

const isOAuthCdn = (url: string) =>
  /twimg\.com|twitter\.com|pbs\.twimg|googleusercontent\.com|ggpht\.com/i.test(url);

/**
 * Same rules as /auth/callback: fill name only when empty; seed avatar only when
 * empty or a previous OAuth CDN photo (never overwrite an uploaded avatar).
 */
export async function stampGoogleProfile(
  supabase: SupabaseClient,
  user: User
): Promise<void> {
  try {
    const identities = user.identities || [];
    const googleIdentity = identities.find((i) => i.provider === 'google');
    const meta = {
      ...(user.user_metadata || {}),
      ...(googleIdentity?.identity_data || {}),
    } as Record<string, unknown>;

    const { data: existing } = await supabase
      .from('profiles')
      .select('name, avatar_url')
      .eq('id', user.id)
      .maybeSingle();

    const existingAvatar = typeof existing?.avatar_url === 'string' ? existing.avatar_url : '';
    const hasCustomAvatar =
      !!existingAvatar && /^https?:\/\//i.test(existingAvatar) && !isOAuthCdn(existingAvatar);

    const payload: Record<string, unknown> = { id: user.id, updated_at: new Date().toISOString() };

    const displayName =
      (typeof meta.full_name === 'string' && meta.full_name) ||
      (typeof meta.name === 'string' && meta.name) ||
      (typeof meta.given_name === 'string' && meta.given_name) ||
      null;
    if (displayName && !String(existing?.name || '').trim()) {
      payload.name = displayName;
    }

    const avatar =
      (typeof meta.avatar_url === 'string' && meta.avatar_url) ||
      (typeof meta.picture === 'string' && meta.picture) ||
      null;
    if (avatar && !hasCustomAvatar && (!existingAvatar || isOAuthCdn(existingAvatar))) {
      payload.avatar_url = String(avatar);
    }

    if (payload.name === undefined && payload.avatar_url === undefined) return;
    await supabase.from('profiles').upsert(payload);
  } catch (e) {
    console.warn('[gis] google profile stamp skipped', e);
  }
}

/**
 * First-touch UTM + Google profile fields after a successful GIS sign-in.
 * Resolves within `timeoutMs` even if Supabase is slow; never rejects.
 */
export async function stampAfterGisSignIn(
  supabase: SupabaseClient,
  user: User | null | undefined,
  cookieString: string | undefined | null,
  timeoutMs = 1500
): Promise<void> {
  if (!user) return;
  const work = (async () => {
    try {
      // parseUtmCookie (inside stampProfileUtm) tolerates document.cookie double-encoding.
      await stampProfileUtm(supabase, user, readUtmCookieFromDocument(cookieString));
    } catch (e) {
      console.warn('[gis] utm stamp skipped', e);
    }
    await stampGoogleProfile(supabase, user);
  })().catch(() => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cap = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  await Promise.race([work, cap]);
  if (timer) clearTimeout(timer);
}
