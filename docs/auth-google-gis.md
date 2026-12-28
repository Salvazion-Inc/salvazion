# Google sign-in with GIS + signInWithIdToken (flag)

Goal: Google's screen no longer says "continue to kppylfrsclkdmtpobpxd.supabase.co".

## Flag (default off = current Supabase OAuth redirect, unchanged)

| Vercel env var (Production + Preview) | Value |
|---|---|
| `NEXT_PUBLIC_GOOGLE_GIS` | `1` to turn it on |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | Web OAuth Client ID (`…apps.googleusercontent.com`). Public, not a secret. |

Both are `NEXT_PUBLIC_*`, so they take effect on the next build/redeploy.
If either is missing, the current OAuth flow is used. If GIS is on and the script fails, see "Behavior when GIS is on" below.

## Behavior when GIS is on (SLV-GOOGLE-OAUTH-BRAND-20261225-1, DEC-20261228-01)

- If the GIS script fails to load or initialize, the button shows the existing generic error (`auth.errGeneric`) and the same "Continue with Gmail" button, which retries loading GIS. It does **not** fall back to the Supabase OAuth redirect, which would show `kppylfrsclkdmtpobpxd.supabase.co` again.
- After a successful `signInWithIdToken`, the browser stamps first-touch UTM (`slz_utm` cookie) and seeds the Google name/avatar in `profiles`, the same way `/auth/callback` does for the redirect flow. Best-effort, capped at 1.5 s, under the user's own session (RLS "Users can update own profile"). No migrations.
- While GIS is off (default), nothing changes: the current Supabase OAuth redirect is used.

## Activation checklist (cost $0, no Supabase paid plan, no custom domain)

Do these only after GOVERN PASS and merge. None of them changes code.

1. **Google Cloud Console** → APIs & Services → Credentials → OAuth 2.0 Client ID (Web) already used by Supabase:
   `236004064850-hns1pafmburj5tlvt9tavo3lu0mb70cj.apps.googleusercontent.com`
   - Authorized JavaScript origins: add `https://salvazion.org` and `https://www.salvazion.org` (and `http://localhost:3000` for dev).
   - Keep the existing authorized redirect URI `https://kppylfrsclkdmtpobpxd.supabase.co/auth/v1/callback` (still used while GIS is off and for rollback).
   - OAuth consent screen / Branding: app name "Salvazion", home page `https://salvazion.org`, privacy `https://salvazion.org/privacy`, authorized domain `salvazion.org`.
2. **Supabase** (`kppylfrsclkdmtpobpxd`) → Authentication → Providers → Google:
   - The Client ID above is the provider Client ID (or listed in "Authorized Client IDs" / "Client IDs").
   - "Skip nonce check" = OFF (the app sends a nonce).
3. **Vercel** → project `salvazion-app` → Settings → Environment Variables (Production + Preview):

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_GOOGLE_GIS` | `1` |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | `236004064850-hns1pafmburj5tlvt9tavo3lu0mb70cj.apps.googleusercontent.com` |

   Then redeploy (both are `NEXT_PUBLIC_*`, inlined at build time).
4. **Verify** on `https://salvazion.org/auth/login` and `/auth/signup`: the Google button renders, and the Google screen shows Salvazion / `salvazion.org`, never `kppylfrsclkdmtpobpxd.supabase.co` (CP-21/CP-23). Then sign in and check the landing page.

## Rollback

Set `NEXT_PUBLIC_GOOGLE_GIS=0` (or delete it) and redeploy, or promote the previous production deployment (`dpl_2s5f6SsqGAvufMhgJwquukgzM67i`, `ea424a0`).

---

# Email confirmation link (prefetch / "link_expired")

Mail scanners open the link first; Supabase confirms the account on that GET, so the user's click comes back as expired or used.

What this PR does without any external change:
- Signup / resend links carry `flow=signup` in `redirect_to`. When such a link comes back expired or used, login shows: "Your account is already confirmed … sign in" (ES/EN/PT) instead of the generic expired message.
- `/auth/confirm` (token_hash flow) is prefetch-safe: GET returns a page that auto-submits a POST; `verifyOtp` only runs on POST.

Optional (recommended), not applied: switch the Supabase "Confirm signup" email template to the token_hash flow so scanners cannot consume the token:

```
<a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next=/hub/onboarding">Confirm</a>
```

Supabase → Authentication → Emails → Confirm signup. Rollback: restore `{{ .ConfirmationURL }}`.
