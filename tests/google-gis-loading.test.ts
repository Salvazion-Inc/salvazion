import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { observeGoogleGisButton, preloadGoogleGis } from '../lib/auth/google-gis';

function fakeDom() {
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    MutationObserver: g.MutationObserver,
    flag: process.env.NEXT_PUBLIC_GOOGLE_GIS,
    client: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID,
  };
  const scripts: Array<Record<string, unknown>> = [];
  let observerCallback: (() => void) | null = null;
  let disconnected = false;
  let frame: ReturnType<typeof makeFrame> | null = null;

  function makeFrame() {
    const listeners = new Set<() => void>();
    return {
      listeners,
      offsetWidth: 334,
      offsetHeight: 44,
      style: { setProperty() {} },
      addEventListener(_type: string, cb: () => void) { listeners.add(cb); },
      removeEventListener(_type: string, cb: () => void) { listeners.delete(cb); },
      load() { for (const cb of [...listeners]) cb(); },
    };
  }

  g.window = {};
  g.document = {
    createElement() { return { remove() {} }; },
    head: { appendChild(s: Record<string, unknown>) { scripts.push(s); } },
  };
  g.MutationObserver = class {
    constructor(cb: () => void) { observerCallback = cb; }
    observe() {}
    disconnect() { disconnected = true; }
  };
  const el = { querySelector() { return frame; } } as unknown as HTMLElement;

  return {
    el, scripts,
    addFrame() { frame = makeFrame(); observerCallback?.(); return frame; },
    disconnected: () => disconnected,
    restore() {
      g.window = prev.window;
      g.document = prev.document;
      g.MutationObserver = prev.MutationObserver;
      if (prev.flag === undefined) delete process.env.NEXT_PUBLIC_GOOGLE_GIS;
      else process.env.NEXT_PUBLIC_GOOGLE_GIS = prev.flag;
      if (prev.client === undefined) delete process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
      else process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID = prev.client;
    },
  };
}

test('placeholder stays until the GIS iframe exists and loads', () => {
  const d = fakeDom();
  try {
    let ready = 0;
    observeGoogleGisButton(d.el, () => { ready++; });
    assert.equal(ready, 0);
    const frame = d.addFrame();
    assert.equal(ready, 0);
    frame.load();
    assert.equal(ready, 1);
    assert.equal(d.disconnected(), true);
    frame.load();
    assert.equal(ready, 1);
  } finally { d.restore(); }
});

test('cleaning up the GIS observer prevents a late ready callback', () => {
  const d = fakeDom();
  try {
    let ready = 0;
    const stop = observeGoogleGisButton(d.el, () => { ready++; });
    const frame = d.addFrame();
    stop();
    frame.load();
    assert.equal(ready, 0);
    assert.equal(d.disconnected(), true);
  } finally { d.restore(); }
});

test('preloading GIS only loads its script and respects the feature flag', async () => {
  const d = fakeDom();
  try {
    delete process.env.NEXT_PUBLIC_GOOGLE_GIS;
    process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID = 'x.apps.googleusercontent.com';
    preloadGoogleGis();
    assert.equal(d.scripts.length, 0);

    process.env.NEXT_PUBLIC_GOOGLE_GIS = '1';
    preloadGoogleGis();
    preloadGoogleGis();
    assert.equal(d.scripts.length, 1);
    assert.equal(d.scripts[0].src, 'https://accounts.google.com/gsi/client');
    assert.equal((window as unknown as { google?: unknown }).google, undefined);

    // A failed preload is handled; a later mount can load the script again.
    (d.scripts[0].onerror as () => void)();
    await Promise.resolve();
    preloadGoogleGis();
    assert.equal(d.scripts.length, 2);
    (d.scripts[1].onerror as () => void)();
    await Promise.resolve();
  } finally { d.restore(); }
});

test('GIS button keeps the shared placeholder and starts only after terms', () => {
  const src = readFileSync(new URL('../components/auth/GoogleAuthButton.tsx', import.meta.url), 'utf8');
  const gis = src.slice(src.indexOf('function GoogleGisButton'), src.indexOf('function GoogleOAuthButton'));
  assert.ok(gis.includes('if (!el || disabled || failed) return;'));
  assert.match(gis, /observeGoogleGisButton/);
  assert.match(gis, /preloadGoogleGis()/);
  assert.ok(gis.includes('relative w-full h-[44px]'));
  assert.match(gis, /const showGis = ready && !disabled/);
  assert.doesNotMatch(gis, /<GoogleOAuthButton|signInWithGoogle/);
});
