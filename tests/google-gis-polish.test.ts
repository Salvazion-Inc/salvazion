import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GIS_RENDER_TIMEOUT_MS,
  googleGisButtonWidth,
  hasGoogleGisSize,
  loadGis,
  observeGoogleGisButton,
  resetPendingGoogleGis,
} from '../lib/auth/google-gis';

function setup() {
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
    flag: process.env.NEXT_PUBLIC_GOOGLE_GIS,
    client: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID,
  };
  const mutations = new Set<() => void>();
  const resizes = new Set<() => void>();
  const styles = new Map<string, string>();
  const listeners = new Set<() => void>();
  let present = false;
  const frame = {
    offsetWidth: 0,
    offsetHeight: 0,
    style: { setProperty(name: string, value: string) { styles.set(name, value); } },
    addEventListener(_type: string, cb: () => void) { listeners.add(cb); },
    removeEventListener(_type: string, cb: () => void) { listeners.delete(cb); },
  };
  class Mutation {
    cb: () => void;
    constructor(cb: () => void) { this.cb = cb; }
    observe() { mutations.add(this.cb); }
    disconnect() { mutations.delete(this.cb); }
  }
  class Resize {
    cb: () => void;
    constructor(cb: () => void) { this.cb = cb; }
    observe() { resizes.add(this.cb); }
    disconnect() { resizes.delete(this.cb); }
  }
  const scripts: Array<{ removed: boolean; remove(): void }> = [];
  g.window = {};
  g.document = {
    createElement() {
      return { removed: false, remove() { this.removed = true; } };
    },
    head: { appendChild(s: { removed: boolean; remove(): void }) { scripts.push(s); } },
  };
  g.MutationObserver = Mutation;
  g.ResizeObserver = Resize;
  const el = { querySelector() { return present ? frame : null; } } as unknown as HTMLElement;
  return {
    el, styles, scripts, mutations, resizes,
    insert() { present = true; for (const cb of [...mutations]) cb(); },
    load() { for (const cb of [...listeners]) cb(); },
    resize(w: number, h: number) {
      frame.offsetWidth = w;
      frame.offsetHeight = h;
      for (const cb of [...resizes]) cb();
    },
    restore() {
      g.window = prev.window;
      g.document = prev.document;
      g.MutationObserver = prev.MutationObserver;
      g.ResizeObserver = prev.ResizeObserver;
      if (prev.flag === undefined) delete process.env.NEXT_PUBLIC_GOOGLE_GIS;
      else process.env.NEXT_PUBLIC_GOOGLE_GIS = prev.flag;
      if (prev.client === undefined) delete process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
      else process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID = prev.client;
    },
  };
}

test('loaded iframe of size 0 keeps the placeholder until it has real dimensions', () => {
  const d = setup();
  try {
    let ready = 0;
    observeGoogleGisButton(d.el, () => { ready++; });
    d.insert();
    d.load();
    assert.equal(ready, 0);
    d.resize(334, 0);
    assert.equal(ready, 0);
    d.resize(354, 44);
    assert.equal(ready, 1);
    assert.equal(d.mutations.size, 0);
    assert.equal(d.resizes.size, 0);
  } finally { d.restore(); }
});

test('iframe with dimensions still waits for its load event', () => {
  const d = setup();
  try {
    let ready = 0;
    const stop = observeGoogleGisButton(d.el, () => { ready++; });
    d.insert();
    d.resize(354, 44);
    assert.equal(ready, 0);
    d.load();
    assert.equal(ready, 1);
    stop();
    assert.equal(ready, 1);
  } finally { d.restore(); }
});

test('cleanup disconnects size observation', () => {
  const d = setup();
  try {
    let ready = 0;
    const stop = observeGoogleGisButton(d.el, () => { ready++; });
    d.insert();
    d.load();
    stop();
    d.resize(354, 44);
    assert.equal(ready, 0);
    assert.equal(d.resizes.size, 0);
  } finally { d.restore(); }
});

test('Google button width follows the container within GIS limits', () => {
  assert.equal(googleGisButtonWidth(334), 334);
  assert.equal(googleGisButtonWidth(299.6), 300);
  assert.equal(googleGisButtonWidth(640), 400);
  assert.equal(googleGisButtonWidth(120), 200);
  assert.equal(googleGisButtonWidth(undefined), 320);
  assert.equal(hasGoogleGisSize(null), false);
  assert.equal(hasGoogleGisSize({ offsetWidth: 0, offsetHeight: 44 }), false);
  assert.equal(hasGoogleGisSize({ offsetWidth: 334, offsetHeight: 44 }), true);
  assert.equal(GIS_RENDER_TIMEOUT_MS, 8000);
});

test('resetting a hung script load allows a fresh retry', async () => {
  const d = setup();
  try {
    void loadGis().catch(() => {});
    void loadGis().catch(() => {});
    assert.equal(d.scripts.length, 1);
    resetPendingGoogleGis();
    assert.equal(d.scripts[0].removed, true);
    resetPendingGoogleGis();
    void loadGis().catch(() => {});
    assert.equal(d.scripts.length, 2);
    resetPendingGoogleGis();
  } finally { d.restore(); }
});
