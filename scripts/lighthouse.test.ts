import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  browsersFolder,
  headlessShell,
  lighthouseArgs,
  type Machine,
  median,
  medianScores,
  missedBudgets,
  requireShell,
  type Scores,
  scoresOf,
  table,
} from './lighthouse.ts';

const GOOD: Scores = { accessibility: 100, performance: 99, lcp: 900, cls: 0 };

/** A `browsers.json` like that of `playwright-core` 1.65.1, with the shell at `revision`. */
const browsersJson = (
  shell: object | null = { revision: '1255', browserVersion: '159.0.8154.6' },
) => ({
  browsers: [
    { name: 'chromium', revision: '1255', browserVersion: '159.0.8154.6' },
    ...(shell === null ? [] : [{ name: 'chromium-headless-shell', ...shell }]),
  ],
});

const linux: Machine = {
  platform: 'linux',
  arch: 'x64',
  env: {},
  home: '/home/runner',
  cwd: '/repo',
};
const windows: Machine = {
  platform: 'win32',
  arch: 'x64',
  env: { LOCALAPPDATA: 'D:\\local' },
  home: 'D:\\home',
  cwd: 'C:\\repo',
};

describe('median', () => {
  it('takes the middle of an odd count, in any order', () => {
    expect(median([2_600, 900, 1_000])).toBe(1_000);
    expect(median([0.98])).toBe(0.98);
  });

  it('takes the mean of the two middle values of an even count', () => {
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it('refuses no value at all', () => {
    expect(() => median([])).toThrow('no value');
  });

  it('takes each figure on its own across the runs', () => {
    const runs: Scores[] = [
      { accessibility: 100, performance: 91, lcp: 1_200, cls: 0.02 },
      { accessibility: 98, performance: 99, lcp: 800, cls: 0 },
      { accessibility: 100, performance: 95, lcp: 2_000, cls: 0.01 },
    ];
    expect(medianScores(runs)).toEqual({
      accessibility: 100,
      performance: 95,
      lcp: 1_200,
      cls: 0.01,
    });
  });
});

describe('the desktop budgets', () => {
  it('are met at their limits: accessibility 100, performance 90, LCP and CLS just under', () => {
    expect(missedBudgets({ accessibility: 100, performance: 90, lcp: 2_499, cls: 0.099 })).toEqual(
      [],
    );
    expect(missedBudgets(GOOD)).toEqual([]);
  });

  it('are missed one by one, each said', () => {
    expect(missedBudgets({ ...GOOD, accessibility: 99 })).toEqual(['accessibility 99, under 100']);
    expect(missedBudgets({ ...GOOD, performance: 89 })).toEqual(['performance 89, under 90']);
    expect(missedBudgets({ ...GOOD, lcp: 2_500 })).toEqual(['LCP 2500 ms, not under 2,500']);
    expect(missedBudgets({ ...GOOD, cls: 0.1 })).toEqual(['CLS 0.100, not under 0.1']);
  });

  it('are all reported when all are missed', () => {
    expect(
      missedBudgets({ accessibility: 80, performance: 50, lcp: 4_000, cls: 0.3 }),
    ).toHaveLength(4);
  });
});

describe('a Lighthouse report', () => {
  const report = {
    categories: { accessibility: { score: 1 }, performance: { score: 0.984 } },
    audits: {
      'largest-contentful-paint': { numericValue: 912.4 },
      'cumulative-layout-shift': { numericValue: 0 },
    },
  };

  it('gives the scores out of 100, LCP in ms and CLS', () => {
    expect(scoresOf(report)).toEqual({ accessibility: 100, performance: 98, lcp: 912.4, cls: 0 });
  });

  it('fails when a score is missing, as when Lighthouse could not compute it', () => {
    const noScore = {
      ...report,
      categories: { ...report.categories, performance: { score: null } },
    };
    expect(() => scoresOf(noScore)).toThrow('no performance score');
    expect(() => scoresOf({ ...report, audits: {} })).toThrow(
      'no value for largest-contentful-paint',
    );
    expect(() => scoresOf('not a report')).toThrow('not an object');
  });

  it('fails when the run failed', () => {
    expect(() => scoresOf({ ...report, runtimeError: { code: 'NO_FCP' } })).toThrow(
      'Lighthouse failed: {"code":"NO_FCP"}',
    );
  });
});

describe('the browser', () => {
  const roots: string[] = [];
  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it("is found in Playwright's cache folder of each system", () => {
    expect(browsersFolder(linux, '/pw')).toBe('/home/runner/.cache/ms-playwright');
    expect(browsersFolder({ ...linux, env: { XDG_CACHE_HOME: '/cache' } }, '/pw')).toBe(
      '/cache/ms-playwright',
    );
    expect(browsersFolder({ ...linux, platform: 'darwin' }, '/pw')).toBe(
      '/home/runner/Library/Caches/ms-playwright',
    );
    expect(browsersFolder(windows, 'C:\\pw')).toBe('D:\\local\\ms-playwright');
    expect(browsersFolder({ ...windows, env: {} }, 'C:\\pw')).toBe(
      'D:\\home\\AppData\\Local\\ms-playwright',
    );
  });

  it('is found where PLAYWRIGHT_BROWSERS_PATH says, as Playwright reads it', () => {
    const named = (value: string, more: object = {}) => ({
      ...linux,
      env: { PLAYWRIGHT_BROWSERS_PATH: value, ...more },
    });
    expect(browsersFolder(named('/browsers'), '/pw')).toBe('/browsers');
    expect(browsersFolder(named('browsers'), '/pw')).toBe('/repo/browsers');
    expect(browsersFolder(named('browsers', { INIT_CWD: '/start' }), '/pw')).toBe(
      '/start/browsers',
    );
    expect(browsersFolder(named('0'), '/pw')).toBe('/pw/.local-browsers');
  });

  it('is the shell that browsers.json pins, in its folder for the system', () => {
    expect(headlessShell(browsersJson(), '/cache/ms-playwright', linux)).toEqual({
      path: '/cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell',
      version: '159.0.8154.6',
    });
    expect(headlessShell(browsersJson(), 'C:\\pw', windows).path).toBe(
      'C:\\pw\\chromium_headless_shell-1255\\chrome-headless-shell-win64\\chrome-headless-shell.exe',
    );
  });

  it('fails on a browsers.json without the shell, or with a shape it does not know', () => {
    expect(() => headlessShell(browsersJson(null), '/pw', linux)).toThrow(
      'names no chromium-headless-shell',
    );
    expect(() => headlessShell({}, '/pw', linux)).toThrow('names no chromium-headless-shell');
    expect(() => headlessShell(browsersJson({ revision: 1255 }), '/pw', linux)).toThrow(
      'no revision or no version',
    );
    expect(() =>
      headlessShell(
        browsersJson({
          revision: '1255',
          browserVersion: '159',
          revisionOverrides: { mac14: '1250' },
        }),
        '/pw',
        linux,
      ),
    ).toThrow('a revision per system');
    expect(() => headlessShell(browsersJson(), '/pw', { ...linux, arch: 'ia32' })).toThrow(
      'no Chrome Headless Shell for linux on ia32',
    );
  });

  it('is required on disk, so that the launcher cannot take another Chrome', () => {
    const root = mkdtempSync(join(tmpdir(), 'lighthouse-shell-'));
    roots.push(root);
    const machine: Machine = {
      platform: process.platform,
      arch: process.arch,
      env: { PLAYWRIGHT_BROWSERS_PATH: root },
      home: root,
      cwd: root,
    };
    const shell = headlessShell(browsersJson(), browsersFolder(machine, root), machine);

    expect(() => requireShell(shell)).toThrow(
      `Chrome Headless Shell 159.0.8154.6 is not at ${shell.path}: run npm run browser:install`,
    );

    mkdirSync(join(shell.path, '..'), { recursive: true });
    writeFileSync(shell.path, '');
    expect(requireShell(shell)).toBe(shell);
  });
});

describe('the arguments of a run', () => {
  it('turn error reporting off, whatever an earlier run saved, on both profiles', () => {
    for (const profile of ['desktop', 'mobile'] as const) {
      expect(lighthouseArgs('cli.js', 'http://127.0.0.1:1/catalog', profile)).toContain(
        '--no-enable-error-reporting',
      );
    }
  });

  it('use the desktop preset on the desktop only, and keep the two categories', () => {
    const desktop = lighthouseArgs('cli.js', 'http://127.0.0.1:1/', 'desktop');
    const mobile = lighthouseArgs('cli.js', 'http://127.0.0.1:1/', 'mobile');
    expect(desktop).toContain('--preset=desktop');
    expect(mobile).not.toContain('--preset=desktop');
    expect(mobile.slice(0, 2)).toEqual(['cli.js', 'http://127.0.0.1:1/']);
    expect(mobile).toContain('--only-categories=accessibility,performance');
  });
});

describe('the table', () => {
  it('gives each route and profile its medians, and the budgets that desktop misses', () => {
    const text = table([
      { route: '/catalog', profile: 'desktop', scores: GOOD, missed: [] },
      {
        route: '/catalog',
        profile: 'mobile',
        scores: { ...GOOD, performance: 80, lcp: 3_012.6 },
        missed: [],
      },
      {
        route: '/cart?mock=cart',
        profile: 'desktop',
        scores: { ...GOOD, performance: 85 },
        missed: ['performance 85, under 90'],
      },
    ]);

    expect(text.split('\n')).toEqual([
      '| Route | Profile | Accessibility | Performance | LCP (ms) | CLS | Budgets |',
      '| --- | --- | --: | --: | --: | --: | --- |',
      '| `/catalog` | desktop | 100 | 99 | 900 | 0.000 | met |',
      '| `/catalog` | mobile | 100 | 80 | 3013 | 0.000 | reported only |',
      '| `/cart?mock=cart` | desktop | 100 | 85 | 900 | 0.000 | performance 85, under 90 |',
      '',
    ]);
  });
});
