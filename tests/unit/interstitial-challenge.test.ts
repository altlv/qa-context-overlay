import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { CapturedCall } from '../../src/capture/types.js';
import { detectInterstitial } from '../../src/tools/interstitial.js';

/**
 * Whether challenge traffic alone proves the challenge page is what we reached.
 *
 * It does not, and reading it that way headlined a perfectly good scan of
 * `practicesoftwaretesting.com` with "THIS IS NOT THE APPLICATION" on 2026-12-11 while the
 * application had rendered. Cloudflare's `jsd/oneshot` fingerprint fires on an ordinary load
 * of any protected site.
 *
 * Both directions are asserted here on purpose, because the narrowing could easily have gone
 * too far: the case this detector was built for — a real challenge serving no application API
 * — must still fire, or the fix trades a false alarm for a silent one, and a silent one is
 * how a scan of an interstitial gets read as "a clean, simple page".
 *
 * Cites no requirement: nothing in `docs/requirements.md` covers the discovery layer's
 * surface classification. Checked rather than assumed.
 */

function fakePage(url: string, title: string): Page {
  return {
    url: () => url,
    title: async () => title,
    // Reached only when the challenge branch declines; a benign page.
    evaluate: async () => ({
      passwords: 0,
      interactive: 102,
      bodyText: 'Practice Software Testing Toolshop',
      consentOverlay: null,
    }),
  } as unknown as Page;
}

function call(partial: Partial<CapturedCall>): CapturedCall {
  return {
    method: 'GET',
    url: `https://example.test${partial.path ?? '/'}`,
    path: '/',
    status: 200,
    failure: null,
    durationMs: 10,
    resourceType: 'xhr',
    requestBody: null,
    responseBody: null,
    startedAt: '2026-12-11T00:00:00.000Z',
    ...partial,
  };
}

const CHALLENGE = call({
  method: 'POST',
  path: '/cdn-cgi/challenge-platform/h/b/jsd/oneshot/9bc446e81c12/0.139',
  resourceType: 'fetch',
});

const DOCUMENT = call({ path: '/', resourceType: 'document' });

test.describe('a bot challenge, and a site merely behind one', () => {
  test('still reports a challenge when no application call succeeded', async () => {
    const found = await detectInterstitial(fakePage('https://site.test/', 'Just a moment...'), [
      DOCUMENT,
      CHALLENGE,
    ]);
    expect(found?.kind, 'the case this detector exists for must still fire').toBe('bot-challenge');
  });

  test('a 200 document is not an application call — a challenge page serves one too', async () => {
    const found = await detectInterstitial(fakePage('https://site.test/', 'Attention Required'), [
      DOCUMENT,
      call({ path: '/cdn-cgi/scripts/jsd/main.js', resourceType: 'script' }),
      CHALLENGE,
    ]);
    expect(
      found?.kind,
      'a status check alone would have cleared this page, because its document returns 200',
    ).toBe('bot-challenge');
  });

  test('does NOT report a challenge when the app answered its own API behind one', async () => {
    const found = await detectInterstitial(
      fakePage('https://practicesoftwaretesting.com/', 'Practice Software Testing - Toolshop'),
      [DOCUMENT, CHALLENGE, call({ path: '/brands', resourceType: 'xhr' })],
    );
    expect(
      found,
      'Cloudflare fingerprint traffic plus a served application is not an interstitial',
    ).toBeNull();
  });

  test('a challenge title overrides a successful application call', async () => {
    const found = await detectInterstitial(fakePage('https://site.test/', 'Just a moment...'), [
      DOCUMENT,
      CHALLENGE,
      call({ path: '/brands', resourceType: 'xhr' }),
    ]);
    expect(found?.kind, 'the page says what it is; believe it over the traffic').toBe(
      'bot-challenge',
    );
  });

  test('a challenge token in the URL is conclusive on its own', async () => {
    const found = await detectInterstitial(
      fakePage('https://site.test/?__cf_chl_tk=abc', 'Toolshop'),
      [DOCUMENT, call({ path: '/brands', resourceType: 'xhr' })],
    );
    expect(found?.kind, 'no challenge traffic captured, but the URL carries the token').toBe(
      'bot-challenge',
    );
  });

  test('a failed application call does not clear a challenge', async () => {
    const found = await detectInterstitial(fakePage('https://site.test/', 'Toolshop'), [
      DOCUMENT,
      CHALLENGE,
      call({ path: '/brands', resourceType: 'xhr', status: 403 }),
    ]);
    expect(found?.kind, 'a 403 is what a challenge does to an API call').toBe('bot-challenge');
  });
});
