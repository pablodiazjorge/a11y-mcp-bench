// When a build of the app in watch mode has finished writing its output, and a gate that holds the
// requests to the served app while a rebuild rewrites it. The Angular CLI logs that a build is
// complete before it writes the files, and logs nothing after (observed with Angular CLI 22.3), so
// the end of a build is read from the files: once `index.html` and every file that it names exist,
// and two looks in a row find the same files with the same sizes.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** How often the output is looked at, in milliseconds, while a build writes it. */
export const POLL_MS = 250;

/**
 * The files of the build in `browser`, with their sizes, once its `index.html` and every local
 * file that it names exist; otherwise undefined.
 */
export function outputSnapshot(browser: string): string | undefined {
  const index = join(browser, 'index.html');
  if (!existsSync(index)) return undefined;
  const named = [...readFileSync(index, 'utf8').matchAll(/(?:src|href)="([^":?#]+)"/g)]
    .map((match) => match[1] ?? '')
    .filter((path) => path !== '' && path !== '/' && !path.startsWith('//'));
  if (named.some((path) => !existsSync(join(browser, path)))) return undefined;
  return readdirSync(browser, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return `${path} ${String(statSync(path).size)}`;
    })
    .sort()
    .join('\n');
}

/** How `waitForOutput` waits. */
export interface WaitOptions {
  /** How long it may wait, in milliseconds. */
  readonly timeoutMs: number;
  /** Waits between two looks; a test passes one that changes the files instead of the clock. */
  readonly sleep?: () => Promise<void>;
  /** Whether the build stopped, which ends the wait with an error. */
  readonly stopped?: () => boolean;
}

const sleepOnePoll = () =>
  new Promise<void>((done) => {
    setTimeout(done, POLL_MS);
  });

/**
 * Waits until the build has finished writing to `browser` (`outputSnapshot` gives the same answer
 * twice in a row), and throws when the build stops or `timeoutMs` passes first.
 */
export async function waitForOutput(
  browser: string,
  { timeoutMs, sleep = sleepOnePoll, stopped = () => false }: WaitOptions,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let before: string | undefined;
  for (;;) {
    if (stopped()) throw new Error('the build of the app stopped before it finished');
    if (Date.now() > deadline) {
      throw new Error(`the build of the app took more than ${String(timeoutMs)} ms`);
    }
    const now = outputSnapshot(browser);
    if (now !== undefined && now === before) return;
    before = now;
    await sleep();
  }
}

/** Holds requests while closed, each for at most the time it asks for. */
export interface Gate {
  open(): void;
  close(): void;
  /** Resolves once the gate is open, or after `maxMs` milliseconds, whichever comes first. */
  wait(maxMs: number): Promise<void>;
}

/** A gate, closed at first. */
export function gate(): Gate {
  let isOpen = false;
  const waiting = new Set<() => void>();
  return {
    open() {
      isOpen = true;
      for (const release of waiting) release();
    },
    close() {
      isOpen = false;
    },
    wait(maxMs) {
      if (isOpen) return Promise.resolve();
      return new Promise<void>((done) => {
        const release = () => {
          clearTimeout(timer);
          waiting.delete(release);
          done();
        };
        const timer = setTimeout(release, maxMs);
        waiting.add(release);
      });
    },
  };
}
