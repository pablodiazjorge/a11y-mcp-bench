// The failures of a visit that the Playwright adapter gives, in the terms of the core's port.

import type { Visit, VisitFailure } from '../../core/browser.ts';
import type { UrlRejection } from '../../core/url-policy.ts';

export function failed(failure: VisitFailure): Visit<never> {
  return { ok: false, failure };
}

export function closedDuringVisit(): Visit<never> {
  return failed({ reason: 'browser-unavailable', message: 'the browser closed during the visit' });
}

export function refusedHop(hop: {
  readonly url: string;
  readonly reason: UrlRejection;
}): Visit<never> {
  return failed({ reason: 'url-policy', url: hop.url, rejection: hop.reason });
}

/** The first line of an error's message, which is all that a failure keeps of Playwright's. */
export function firstLine(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.split('\n', 1)[0] ?? message;
}
