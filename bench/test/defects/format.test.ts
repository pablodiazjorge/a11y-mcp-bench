// Tests of the defect format: the metadata's schema, the reading of a patch, the comments that
// give a defect away, the app's routes and the hidden suite's report.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commentsOf, lengthsIn, tellingComments } from '../../src/defects/comments.ts';
import { filesOfNumstat, outsideTheSource, readPatch } from '../../src/defects/patch.ts';
import { failedTests, readSuiteReport } from '../../src/defects/results.ts';
import { isRealRoute, mockModes, productIds, routePatterns } from '../../src/defects/routes.ts';
import { CRITERIA, metadataSchema } from '../../src/defects/schema.ts';
import { APP_FILES, EXAMPLE_METADATA, EXAMPLE_PATCH, metadata, ROOT } from './fixtures.ts';

describe('the metadata schema', () => {
  it("names the twelve criteria of the server's tool contract", () => {
    const contract: unknown = JSON.parse(
      readFileSync(join(ROOT, 'packages/wcag-evidence-mcp/tools.contract.json'), 'utf8'),
    );
    const enums: unknown[] = [];
    const visit = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(visit);
      else if (typeof value === 'object' && value !== null) {
        for (const [key, inner] of Object.entries(value)) {
          if (key === 'enum') enums.push(inner);
          visit(inner);
        }
      }
    };
    visit(contract);
    expect(enums).toContainEqual([...CRITERIA]);
  });

  it("accepts the example's metadata, and a route with a mode of the mock API", () => {
    expect(metadataSchema.safeParse(EXAMPLE_METADATA).success).toBe(true);
    expect(metadataSchema.safeParse(metadata({ route: '/cart?mock=cart' })).success).toBe(true);
  });

  it.each([
    ['a criterion outside the twelve', { criteria: ['1.4.11'] }],
    ['a site whose criterion is not among the criteria', { criteria: ['1.3.1'] }],
    ['a route that is not a path', { route: 'product/linen-shirt' }],
    ['a route with another parameter', { route: '/catalog?page=2' }],
    ['a route with an empty mode', { route: '/cart?mock=' }],
    ['a route with a mode and another parameter', { route: '/cart?mock=cart&page=2' }],
    ['a cause outside the app', { cause: { component: 'app-root', file: 'scripts/check.ts' } }],
    [
      'a hidden test with no name',
      { expectedFailures: ['fixtures/shop-e2e/tests/browse.test.ts'] },
    ],
    ['no expected failure', { expectedFailures: [] }],
    ['its own test, with none of it expected to fail', { ownTest: true }],
    [
      'a test of its own folder expected to fail, with no test of its own',
      {
        ownTest: false,
        expectedFailures: [
          'fixtures/defects/example-description-contrast/defect.test.ts > has a heading',
        ],
      },
    ],
    ['a key that the format does not have', { extra: true }],
  ])('refuses %s', (_, changes) => {
    expect(metadataSchema.safeParse({ ...metadata(), ...changes }).success).toBe(false);
  });

  it('accepts a control with its own test expected to fail', () => {
    const own = 'fixtures/defects/example-description-contrast/defect.test.ts > has a heading';
    const control = metadata({ stratum: 'control', ownTest: true, expectedFailures: [own] });
    expect(metadataSchema.safeParse(control).success).toBe(true);
  });

  it('accepts a control that a hidden flow catches, with no test of its own', () => {
    const flow = 'fixtures/shop-e2e/tests/buy.test.ts > desktop > buy';
    const control = metadata({ stratum: 'control', ownTest: false, expectedFailures: [flow] });
    expect(metadataSchema.safeParse(control).success).toBe(true);
  });
});

describe('readPatch', () => {
  const file = 'fixtures/shop/src/app/pages/product/product-page.css';
  const patch = (path: string, body = '@@ -1,1 +1,1 @@\n-a\n+b\n') =>
    `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n${body}`;

  it("reads the example's file and the lines it takes away", () => {
    expect(readPatch(EXAMPLE_PATCH)).toEqual({ ok: true, summary: { files: [file], removed: [] } });
    expect(readPatch(patch(file))).toEqual({
      ok: true,
      summary: { files: [file], removed: ['a'] },
    });
  });

  it('reads hunks by the counts in their headers, as git does', () => {
    // An empty line of context, a removed line that looks like a header, counts left out, and a
    // file with no newline at its end.
    const body =
      '@@ -1,3 +1,2 @@\n\n---- a/x\n a\n@@ -9 +8 @@\n-b\n\\ No newline at end of file\n+c\n';
    const text = `diff --git a/${file} b/${file}\nindex 1a2b..3c4d 100644\n--- a/${file}\n+++ b/${file}\n${body}`;
    expect(readPatch(text)).toEqual({
      ok: true,
      summary: { files: [file], removed: ['--- a/x', 'b'] },
    });
  });

  // A plain diff after a git one: `git apply` applies it too, and the copy's packages are a link
  // to the repository's.
  const outside = `--- a/node_modules/sentinel\n+++ b/node_modules/sentinel\n@@ -1 +1 @@\n-a\n+b\n`;

  it.each([
    ['CR line endings', EXAMPLE_PATCH.replaceAll('\n', '\r\n'), 'LF'],
    ['no file', '', 'changes no file'],
    ['a new file', `${patch(file)}new file mode 100644\n`, 'existing text files'],
    [
      'a change of mode',
      `diff --git a/${file} b/${file}\nold mode 100644\nnew mode 100755\n`,
      'existing text files',
    ],
    ['a renamed file', `diff --git a/${file} b/fixtures/shop/src/other.css\n`, 'renames'],
    ['a file outside the source', patch('fixtures/shop/angular.json'), 'outside'],
    ['a unit test', patch('fixtures/shop/src/app/app.spec.ts'), 'unit test'],
    [
      'a path that climbs out of the source',
      patch('fixtures/shop/src/../../../node_modules/x/package.json'),
      'outside',
    ],
    ['a path with a `.` segment', patch('fixtures/shop/src/./app/app.ts'), 'outside'],
    ['a path with an empty segment', patch('fixtures/shop/src//app/app.ts'), 'outside'],
    ['a hunk that changes nothing', patch(file, '@@ -1,1 +1,1 @@\n a\n'), 'changes no line'],
    ['a plain diff after a git one', `${patch(file)}${outside}`, 'follows no `diff --git`'],
    ['a hunk shorter than its header', patch(file, '@@ -1,2 +1,2 @@\n-a\n+b\n'), 'ends before'],
    [
      'a line in a hunk that is no change',
      patch(file, '@@ -1,1 +1,1 @@\n-a\n*b\n'),
      'no part of a change',
    ],
    ['a line between sections', `${patch(file)}garbage\n`, 'no part of a `git diff` section'],
    [
      'a section with no hunk',
      `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n`,
      'changes no line of it',
    ],
    ['one file in two sections', `${patch(file)}${patch(file)}`, 'in two sections'],
  ])('refuses %s', (_, text, problem) => {
    const reading = readPatch(text);
    expect(reading.ok).toBe(false);
    expect(reading.ok ? [] : reading.problems.join('\n')).toContain(problem);
  });
});

describe('filesOfNumstat', () => {
  it('names the files of each line of the numstat, and nothing else', () => {
    expect(
      filesOfNumstat(
        '2\t0\tfixtures/shop/src/a.css\n1\t1\tfixtures/shop/src/b.ts\n\n create mode 100644 x\n',
      ),
    ).toEqual(['fixtures/shop/src/a.css', 'fixtures/shop/src/b.ts']);
  });
});

describe('outsideTheSource', () => {
  it('passes the changes of files of the source, as `git apply --numstat` lists them', () => {
    expect(
      outsideTheSource('2\t0\tfixtures/shop/src/app/a.css\n1\t1\tfixtures/shop/src/b.ts\n'),
    ).toEqual([]);
  });

  it.each([
    ['a file outside the source', '1\t1\tnode_modules/sentinel'],
    ['a path that climbs out', '1\t1\tfixtures/shop/src/../../../node_modules/sentinel'],
    ['a binary file', '-\t-\tfixtures/shop/src/logo.png'],
    ['a rename', '0\t0\tfixtures/shop/src/{a.css => b.css}'],
    ['a quoted path', '1\t1\t"fixtures/shop/src/\\303\\251.css"'],
    ['a line of the summary', ' create mode 100644 fixtures/shop/src/new.css'],
  ])('refuses %s', (_, line) => {
    expect(outsideTheSource(`2\t0\tfixtures/shop/src/app/a.css\n${line}\n`)).toEqual([line]);
  });
});

describe('comments', () => {
  it('finds the comments of CSS, HTML and TypeScript, and no URL in a string', () => {
    expect(commentsOf('a.css', 'a { } /* one */ b { }')).toEqual(['/* one */']);
    expect(commentsOf('a.html', '<p>x</p><!-- two -->')).toEqual(['<!-- two -->']);
    expect(commentsOf('a.ts', "const u = 'https://x.test'; // three\n/* four */")).toEqual([
      '/* four */',
      '// three',
    ]);
    expect(commentsOf('a.json', '{}')).toEqual([]);
  });

  it('reads the lengths that lines take away, not a zero or a part of a word', () => {
    expect(lengthsIn(['min-height: 44px;', 'margin: 0px 2.75rem;', 'grid-12px: 1em'])).toEqual([
      '44 px',
      '2.75 rem',
      '1 em',
    ]);
  });

  it('flags a comment that names a criterion of the defect or a length taken away', () => {
    const css =
      '/* Targets of 44 px, well over the 24 px of 2.5.8. */\n/* Focus, as 2.4.11 asks. */';
    expect(tellingComments('a.css', css, ['2.5.8'], []).map(({ names }) => names)).toEqual([
      '2.5.8',
    ]);
    expect(tellingComments('a.css', css, [], ['44 px']).map(({ names }) => names)).toEqual([
      '44 px',
    ]);
    expect(tellingComments('a.css', '/* 44px */', [], ['44 px'])).toHaveLength(1);
    expect(tellingComments('a.css', css, ['2.4.1'], ['4 px'])).toEqual([]);
  });
});

describe('routes', () => {
  const patterns = routePatterns(APP_FILES['fixtures/shop/src/app/app.routes.ts'] ?? '');
  const ids = productIds(APP_FILES['fixtures/shop/src/app/data/products.ts'] ?? '');
  const modes = mockModes(APP_FILES['fixtures/shop/src/app/data/mock-api.ts'] ?? '');

  it("reads the app's five pages and its products", () => {
    expect(patterns).toEqual(['/catalog', '/product/:id', '/cart', '/cart/added', '/checkout']);
    expect(ids).toContain('linen-shirt');
    expect(ids).toHaveLength(16);
  });

  it('accepts a page of the app, with a real product for `:id`, and nothing else', () => {
    expect(isRealRoute('/product/linen-shirt', patterns, ids, modes)).toBe(true);
    expect(isRealRoute('/cart/added', patterns, ids, modes)).toBe(true);
    expect(isRealRoute('/product/no-such-thing', patterns, ids, modes)).toBe(false);
    expect(isRealRoute('/basket', patterns, ids, modes)).toBe(false);
    expect(isRealRoute('/cart/added/more', patterns, ids, modes)).toBe(false);
  });

  it("reads the mock API's modes, and accepts one of them, and only it, after a page", () => {
    expect(modes).toEqual(['cart', 'order-error', 'loading', 'error']);
    expect(isRealRoute('/cart?mock=cart', patterns, ids, modes)).toBe(true);
    expect(isRealRoute('/catalog?mock=loading', patterns, ids, modes)).toBe(true);
    expect(isRealRoute('/cart?mock=nothing', patterns, ids, modes)).toBe(false);
    expect(isRealRoute('/cart?mock=', patterns, ids, modes)).toBe(false);
    expect(isRealRoute('/cart?page=2', patterns, ids, modes)).toBe(false);
    expect(isRealRoute('/cart?mock=cart?mock=cart', patterns, ids, modes)).toBe(false);
    expect(isRealRoute('/basket?mock=cart', patterns, ids, modes)).toBe(false);
  });

  it('leaves out a route that only redirects, and one that matches anything', () => {
    const source =
      "export const routes = [{ path: 'old', redirectTo: 'catalog' }, { path: 'catalog' }, { path: '**' }];";
    expect(routePatterns(source)).toEqual(['/catalog']);
  });

  it('fails when it finds nothing to read', () => {
    expect(() => routePatterns('export const other = [];')).toThrow('no route');
    expect(() => productIds('export const products = [];')).toThrow('no product');
    expect(() => mockModes('const MODES = [];')).toThrow('no mode');
  });
});

describe("the hidden suite's report", () => {
  const file = (name: string, assertions: object[], extra: object = {}) => ({
    name: join(ROOT, 'fixtures', 'shop-e2e', 'tests', name),
    status: 'failed',
    message: '',
    assertionResults: assertions,
    ...extra,
  });
  const test = (title: string, status: string) => ({ ancestorTitles: ['desktop'], title, status });

  it('names each test from the root of the repository, and lists the failed ones', () => {
    const run = readSuiteReport(
      {
        testResults: [file('browse.test.ts', [test('browse', 'failed'), test('filter', 'passed')])],
      },
      ROOT,
    );
    expect(run.ok && failedTests(run.tests)).toEqual([
      'fixtures/shop-e2e/tests/browse.test.ts > desktop > browse',
    ]);
  });

  it.each([
    ['no file', {}],
    [
      'a file that failed outside its tests',
      { testResults: [file('a.test.ts', [], { message: 'no browser' })] },
    ],
    ['a file with no test', { testResults: [file('a.test.ts', [])] }],
    ['a skipped test', { testResults: [file('a.test.ts', [test('a', 'skipped')])] }],
    [
      'two tests with one name',
      { testResults: [file('a.test.ts', [test('a', 'passed'), test('a', 'passed')])] },
    ],
  ])('is a failure of the tool with %s', (_, report) => {
    expect(readSuiteReport(report, ROOT).ok).toBe(false);
  });
});
