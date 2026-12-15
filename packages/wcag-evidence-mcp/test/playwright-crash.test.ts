// The adapter against a local test site when the page's renderer crashes: during the visit, while
// the page loads, and after the failure that the crash caused. Needs Chromium:
// `npm run browser:install`.
// The first two tests need a real crash. On Linux, where `systemd-coredump` takes the core dumps,
// Chromium reports it late, so CI first runs `sysctl -w kernel.core_pattern=core` (THREAT_MODEL.md,
// "Denial of service"); the others emit the crash's event themselves, at the moment that they test.

import { chromium, type Browser, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPlaywrightBrowser } from '../src/adapters/playwright/browser.ts';
import { startSite, type LocalSite } from './local-site.ts';

// Generous, so a slow CI machine does not fail a test.
const TIMEOUT_MS = 30_000;

let site: LocalSite;

beforeAll(async () => {
  site = await startSite('127.0.0.1');
  site.page('/', '<title>home</title>');
}, TIMEOUT_MS);

afterAll(() => site.close(), TIMEOUT_MS);

/** Makes `page` report a crash when the adapter, after a failure, asks its context for its cookies. */
function crashWhenAsked(page: Page): void {
  const context = page.context();
  const cookies = context.cookies.bind(context);
  context.cookies = (...args) => {
    (page as unknown as { emit: (event: string, value: unknown) => boolean }).emit('crash', page);
    return cookies(...args);
  };
}

/** The failure of a visit whose page crashed, written out so that a change of it fails a test. */
const CRASHED = {
  reason: 'browser-unavailable',
  message: 'the page crashed during the visit',
  crashed: true,
};

describe('a visit whose page crashes', { timeout: TIMEOUT_MS }, () => {
  // The browsers that the adapter starts, so that a test can reach the page of its visit.
  const recorded = { browsers: [] as Browser[] };
  const browser = createPlaywrightBrowser({
    log: () => undefined,
    launch: async (options) => {
      const started = await chromium.launch(options);
      recorded.browsers.push(started);
      return started;
    },
  });

  afterAll(() => browser.close(), TIMEOUT_MS);

  // A crashed renderer answers no call of the DevTools Protocol, as the keyboard walk saw under
  // load.
  it('reports a page that crashes during the visit at once, not at the limit of the visit', async () => {
    const visit = await browser.visit(`${site.origin}/`, async () => {
      const page = recorded.browsers.at(-1)?.contexts()[0]?.pages()[0];
      if (page === undefined) throw new Error('the visit has no page');
      const session = await page.context().newCDPSession(page);
      void session.send('Page.crash').catch(() => undefined);
      // As the next call of the walk, which a crashed page never answers.
      await session.send('Runtime.evaluate', { expression: '1' });
    });

    expect(visit).toStrictEqual({ ok: false, failure: CRASHED });
  });

  it('reports a page that crashes while it loads', async () => {
    // The site starts its answer and never ends it, and crashes the page that asked meanwhile.
    site.handle('/crash-while-loading', (_request, response) => {
      response.setHeader('content-type', 'text/html');
      response.write('<!doctype html><title>loading</title>');
      const page = recorded.browsers.at(-1)?.contexts()[0]?.pages()[0];
      if (page === undefined) return;
      // Chromium kills no page whose navigation is still pending, so the crash is asked again.
      const crash = async (): Promise<void> => {
        const session = await page.context().newCDPSession(page);
        for (let tries = 0; tries < 100; tries += 1) {
          const refused = await session.send('Page.crash').then(
            () => false,
            (error: unknown) => String(error).includes('pending navigations'),
          );
          if (!refused) return;
          await new Promise((done) => setTimeout(done, 50));
        }
      };
      void crash().catch(() => undefined);
    });

    const visit = await browser.visit(`${site.origin}/crash-while-loading`, () =>
      Promise.resolve('loaded'),
    );

    expect(visit).toStrictEqual({ ok: false, failure: CRASHED });
  });

  it('reports a crash that Chromium reports while the page still loads', async () => {
    // The site starts its answer and never ends it; meanwhile the page reports a crash.
    site.handle('/crash-event-while-loading', (_request, response) => {
      response.setHeader('content-type', 'text/html');
      response.write('<!doctype html><title>loading</title>');
      const page = recorded.browsers.at(-1)?.contexts()[0]?.pages()[0];
      const events = page as unknown as { emit: (event: string, value: unknown) => boolean };
      setImmediate(() => events.emit('crash', page));
    });

    const visit = await browser.visit(`${site.origin}/crash-event-while-loading`, () =>
      Promise.resolve('loaded'),
    );

    expect(visit).toStrictEqual({ ok: false, failure: CRASHED });
  });

  it('reports a page whose crash comes after the load that it broke has failed', async () => {
    // The site drops the connection, so the load fails; the crash is reported after that failure.
    site.handle('/dropped', (request) => {
      const page = recorded.browsers.at(-1)?.contexts()[0]?.pages()[0];
      if (page !== undefined) crashWhenAsked(page);
      request.socket.destroy();
    });

    const visit = await browser.visit(`${site.origin}/dropped`, () => Promise.resolve('loaded'));

    expect(visit).toStrictEqual({ ok: false, failure: CRASHED });
  });

  it('keeps the reason of a failed opening that a crash did not cause', async () => {
    // A redirect to a site that the URL policy refuses, and a crash reported after that failure.
    site.handle('/away', (_request, response) => {
      const page = recorded.browsers.at(-1)?.contexts()[0]?.pages()[0];
      if (page !== undefined) crashWhenAsked(page);
      response.statusCode = 302;
      response.setHeader('location', 'http://example.com/');
      response.end();
    });

    const visit = await browser.visit(`${site.origin}/away`, () => Promise.resolve('loaded'));

    expect(visit).toMatchObject({ ok: false, failure: { reason: 'url-policy' } });
  });

  // Chromium can report the crash after the call that the crash broke has failed.
  it('reports a page whose crash comes after the failure that it caused', async () => {
    const visit = await browser.visit(`${site.origin}/`, () => {
      const page = recorded.browsers.at(-1)?.contexts()[0]?.pages()[0];
      if (page === undefined) throw new Error('the visit has no page');
      const events = page as unknown as { emit: (event: string, value: unknown) => boolean };
      setImmediate(() => events.emit('crash', page));
      return Promise.reject(new Error('the page stopped answering'));
    });

    expect(visit).toStrictEqual({ ok: false, failure: CRASHED });
  });
});
