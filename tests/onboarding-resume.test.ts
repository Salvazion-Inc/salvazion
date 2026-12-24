import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resumeAfterOnboarding } from '../lib/onboarding/resume';

function withLocation(search: string, pending: string | null, fn: () => void) {
  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevSession = g.sessionStorage;
  g.window = { location: { search } };
  g.sessionStorage = { getItem: (k: string) => (k === 'salvazion_pending_checkout' ? pending : null) };
  try {
    fn();
  } finally {
    g.window = prevWindow;
    g.sessionStorage = prevSession;
  }
}

test('CP-35: no next -> /hub/dashboard', () => {
  withLocation('', null, () => assert.equal(resumeAfterOnboarding(), '/hub/dashboard'));
});

test('CP-35: next=/hub/onboarding (signup default) never resumes to onboarding itself', () => {
  withLocation('?next=%2Fhub%2Fonboarding', null, () =>
    assert.equal(resumeAfterOnboarding(), '/hub/dashboard')
  );
  withLocation('?next=%2Fhub%2Fonboarding%3Fnext%3D%252Fhub%252Fdashboard', null, () =>
    assert.equal(resumeAfterOnboarding(), '/hub/dashboard')
  );
  withLocation('?next=%2Fhub%2Fonboarding%2F', null, () =>
    assert.equal(resumeAfterOnboarding(), '/hub/dashboard')
  );
});

test('CP-35: safe next is preserved (Premium checkout resume)', () => {
  withLocation('?next=%2Fhub%2Fpremium%3Fcheckout%3Dmonth', null, () =>
    assert.equal(resumeAfterOnboarding(), '/hub/premium?checkout=month')
  );
  withLocation('?next=%2Fhub%2Fhealth', null, () => assert.equal(resumeAfterOnboarding(), '/hub/health'));
});

test('CP-35: unsafe next falls back to dashboard; pending checkout still resumes', () => {
  withLocation('?next=https%3A%2F%2Fevil.example', null, () =>
    assert.equal(resumeAfterOnboarding(), '/hub/dashboard')
  );
  withLocation('', 'year', () => assert.equal(resumeAfterOnboarding(), '/hub/premium?checkout=year'));
});
