// Tests of what the grader gives the runner's log from a tool's output: its end, bounded, with no
// absolute path. The paths here are joined from pieces, so that the repository's check of personal
// data does not flag this file.

import { describe, expect, it } from 'vitest';
import { forLog, LOG_CHARS, LOG_LINES } from '../../src/grader/log.ts';

const HOME = ['', 'home', 'someone'].join('/');
const COPY = [HOME, 'tmp', 'copy-1'].join('/');
const WINDOWS = ['C:', 'Users', 'someone', 'repo'].join('\\');

describe('forLog', () => {
  it('names each known folder by its placeholder, the longest first, with either slash', () => {
    const output = [
      `error in ${COPY}/fixtures/shop/src/app/app.ts`,
      `at ${HOME}/notes.txt`,
      `see ${WINDOWS}\\bench and ${WINDOWS.replaceAll('\\', '/')}/bench`,
    ].join('\n');

    expect(forLog(output, { home: `${HOME}/`, copy: COPY, repo: WINDOWS })).toBe(
      [
        'error in <copy>/fixtures/shop/src/app/app.ts',
        'at <home>/notes.txt',
        'see <repo>\\bench and <repo>/bench',
      ].join('\n'),
    );
  });

  it('hides any other absolute path', () => {
    const others = [
      ['D:', 'work', 'x.ts'].join('\\'),
      ['', 'tmp', 'vite-1', 'a.js'].join('/'),
      ['', 'Users', 'other', 'b.ts'].join('/'),
    ];

    expect(
      forLog(`one ${others[0] ?? ''}\ntwo (${others[1] ?? ''})\nthree ${others[2] ?? ''}`, {}),
    ).toBe('one <path>\ntwo (<path>)\nthree <path>');
    expect(forLog('a route /checkout and src/app/app.ts', {})).toBe(
      'a route /checkout and src/app/app.ts',
    );
  });

  it('keeps only the end of a long output', () => {
    const lines = Array.from({ length: LOG_LINES + 10 }, (_, index) => `line ${String(index)}`);
    const long = 'x'.repeat(LOG_CHARS * 2);

    expect(forLog(`${lines.join('\n')}\n\n`, {}).split('\n')).toStrictEqual(
      lines.slice(-LOG_LINES),
    );
    expect(forLog(long, {})).toHaveLength(LOG_CHARS);
  });
});
