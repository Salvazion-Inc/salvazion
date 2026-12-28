import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { gisFailureBehavior } from '../lib/auth/google-gis';
import {
  readUtmCookieFromDocument,
  stampAfterGisSignIn,
  stampGoogleProfile,
} from '../lib/auth/gis-profile-stamp';
import { serializeUtmCookie } from '../lib/attribution/utm';

type Row = Record<string, unknown> | null;

/** Minimal fake of the supabase-js query builder used by the stamp helpers. */
function fakeSupabase(row: Row, opts: { failRead?: boolean } = {}) {
  const writes: Record<string, unknown>[] = [];
  const updates: { patch: Record<string, unknown>; filters: [string, string, unknown][] }[] = [];
  const client = {
    from(table: string) {
      assert.equal(table, 'profiles');
      return {
        select() {
          return {
            eq() {
              return {
                async maybeSingle() {
                  if (opts.failRead) return { data: null, error: { message: 'boom' } };
                  return { data: row, error: null };
                },
              };
            },
          };
        },
        async upsert(payload: Record<string, unknown>) {
          writes.push(payload);
          return { error: null };
        },
        update(patch: Record<string, unknown>) {
          const entry = { patch, filters: [] as [string, string, unknown][] };
          updates.push(entry);
          const chain = {
            eq(col: string, val: unknown) {
              entry.filters.push(['eq', col, val]);
              return chain;
            },
            async is(col: string, val: unknown) {
              entry.filters.push(['is', col, val]);
              return { error: null };
            },
          };
          return chain;
        },
      };
    },
  };
  return { client: client as unknown as SupabaseClient, writes, updates };
}

const googleUser = {
  id: 'user-1',
  user_metadata: { full_name: 'Jane Doe', picture: 'https://lh3.googleusercontent.com/a/pic' },
  identities: [{ provider: 'google', identity_data: {} }],
} as unknown as User;

test('GIS load/init failure never falls back to the Supabase OAuth redirect', () => {
  assert.equal(gisFailureBehavior(), 'error_with_retry');
  const src = readFileSync(new URL('../components/auth/GoogleAuthButton.tsx', import.meta.url), 'utf8');
  const gis = src.slice(src.indexOf('function GoogleGisButton'), src.indexOf('function GoogleOAuthButton'));
  assert.ok(gis.length > 0);
  // The failure branch must not render the OAuth button (which exposes supabase.co).
  assert.doesNotMatch(gis, /<GoogleOAuthButton/);
  assert.doesNotMatch(gis, /signInWithGoogle/);
  assert.match(gis, /gisFailureBehavior\(\) === 'error_with_retry'/);
  assert.match(gis, /setAttempt/);
});

test('reads the slz_utm cookie from document.cookie', () => {
  const v = serializeUtmCookie({ utm_source: 'x', utm_campaign: 'launch' });
  assert.equal(readUtmCookieFromDocument(`foo=1; slz_utm=${v}; bar=2`), v);
  assert.equal(readUtmCookieFromDocument('foo=1'), undefined);
  assert.equal(readUtmCookieFromDocument(''), undefined);
  assert.equal(readUtmCookieFromDocument(undefined), undefined);
});

test('GIS sign-in stamps first-touch UTM from the cookie when not captured yet', async () => {
  const { client, updates } = fakeSupabase({ utm_captured_at: null });
  const cookie = `slz_utm=${serializeUtmCookie({ utm_source: 'x', utm_medium: 'social' })}`;
  await stampAfterGisSignIn(client, googleUser, cookie);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].patch.utm_source, 'x');
  assert.equal(updates[0].patch.utm_medium, 'social');
  assert.ok(updates[0].patch.utm_captured_at);
  assert.deepEqual(updates[0].filters, [['eq', 'id', 'user-1'], ['is', 'utm_captured_at', null]]);
});

test('GIS sign-in handles the double-encoded document.cookie value', async () => {
  const { client, updates } = fakeSupabase({ utm_captured_at: null });
  const cookie = `slz_utm=${encodeURIComponent(serializeUtmCookie({ utm_source: 'podcast' }))}`;
  await stampAfterGisSignIn(client, googleUser, cookie);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].patch.utm_source, 'podcast');
});

test('GIS sign-in does not overwrite an existing first-touch UTM', async () => {
  const { client, updates } = fakeSupabase({ utm_captured_at: '2026-10-01T00:00:00Z' });
  const cookie = `slz_utm=${serializeUtmCookie({ utm_source: 'x' })}`;
  await stampAfterGisSignIn(client, googleUser, cookie);
  assert.equal(updates.length, 0);
});

test('GIS sign-in without UTM cookie writes no UTM', async () => {
  const { client, updates } = fakeSupabase({ utm_captured_at: null });
  await stampAfterGisSignIn(client, googleUser, 'other=1');
  assert.equal(updates.length, 0);
});

test('GIS stamp seeds Google name and avatar when profile is empty', async () => {
  const { client, writes } = fakeSupabase({ name: '', avatar_url: null });
  await stampGoogleProfile(client, googleUser);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].name, 'Jane Doe');
  assert.equal(writes[0].avatar_url, 'https://lh3.googleusercontent.com/a/pic');
});

test('GIS stamp never overwrites a custom name or uploaded avatar', async () => {
  const { client, writes } = fakeSupabase({
    name: 'Custom',
    avatar_url: 'https://kppylfrsclkdmtpobpxd.supabase.co/storage/v1/object/public/avatars/u1.png',
  });
  await stampGoogleProfile(client, googleUser);
  assert.equal(writes.length, 0);
});

test('GIS stamp never throws and is capped when Supabase fails or hangs', async () => {
  const { client } = fakeSupabase(null, { failRead: true });
  await stampAfterGisSignIn(client, googleUser, 'slz_utm=%7B%7D');
  await stampAfterGisSignIn(client, null, null);

  const hanging = {
    from() {
      const never = new Promise(() => {});
      const chain: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'is', 'update']) chain[m] = () => chain;
      chain.maybeSingle = () => never;
      chain.upsert = () => never;
      chain.then = (res: (v: unknown) => void) => never.then(res);
      return chain;
    },
  } as unknown as SupabaseClient;
  const t0 = Date.now();
  await stampAfterGisSignIn(hanging, googleUser, `slz_utm=${serializeUtmCookie({ utm_source: 'x' })}`, 50);
  assert.ok(Date.now() - t0 < 1000);
});
