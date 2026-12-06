// Tests of `npm run defects`: each command, on the repository's catalog, with copies and tools
// that only record what they are asked to do.

import { describe, expect, it } from 'vitest';
import { main, REAL, type Context } from '../../scripts/defects.ts';
import { loadCatalog } from '../../src/defects/catalog.ts';
import { ToolFailure, type CopyTools, type StepResult } from '../../src/defects/verify.ts';
import { APP_FILES, EXAMPLE_METADATA, ROOT, tree } from './fixtures.ts';

const ID = EXAMPLE_METADATA.id;

/** A context on the repository that records what it prints and which copies it makes and removes. */
function context(applies: StepResult = { ok: true, output: '' }, root = ROOT) {
  const printed: string[] = [];
  const removed: string[] = [];
  const tools = (): CopyTools => ({
    applyPatch: () => Promise.resolve(applies),
    build: () => Promise.resolve({ ok: true, output: '' }),
    lint: () => Promise.resolve({ ok: true, output: '' }),
    unitTests: () => Promise.resolve({ ok: true, output: '' }),
    // Every hidden test passes, so a verification rejects the defect.
    hiddenSuite: () =>
      Promise.resolve({
        ok: true as const,
        tests: new Map(EXAMPLE_METADATA.expectedFailures.map((name) => [name, 'passed' as const])),
      }),
    readFile: () => '',
  });
  const value: Context = {
    root,
    print: (line) => printed.push(line),
    makeCopy: () => 'the-copy',
    removeCopy: (copy) => removed.push(copy),
    tools,
  };
  return { value, printed, removed };
}

describe('npm run defects', () => {
  it('lists the defects', async () => {
    const { value, printed } = context();
    await expect(main(['list'], value)).resolves.toBe(0);
    expect(printed).toContain(`${ID}  example  axe-core  1.4.3  /product/linen-shirt`);
  });

  it('checks the catalog, and fails on its problems', async () => {
    const { value, printed } = context();
    await expect(main(['check'], value)).resolves.toBe(0);
    expect(printed).toEqual(['the catalog passes its checks']);
    const repository = tree({ ...APP_FILES, 'fixtures/defects/broken/metadata.json': '{}' });
    try {
      const broken = context(undefined, repository.root);
      await expect(main(['check'], broken.value)).resolves.toBe(1);
      expect(broken.printed.at(-1)).toBe('1 problems');
      await expect(main(['apply', 'broken'], broken.value)).rejects.toThrow(
        'the catalog has problems, which may be why it is missing',
      );
    } finally {
      repository.remove();
    }
  });

  it('applies a defect to a copy and says how to remove it, or removes a copy it could not patch', async () => {
    const applied = context();
    await expect(main(['apply', ID], applied.value)).resolves.toBe(0);
    expect(applied.printed[0]).toBe(`${ID} applied to a copy of the app in the-copy`);
    const refused = context({ ok: false, output: 'does not apply' });
    await expect(main(['apply', ID], refused.value)).resolves.toBe(1);
    expect(refused.removed).toEqual(['the-copy']);
  });

  it('removes the copy when applying the defect fails as a failure of the tools', async () => {
    const { value, removed } = context();
    const failing: Context = {
      ...value,
      tools: (...args) => ({
        ...value.tools(...args),
        applyPatch: () => Promise.reject(new ToolFailure('a CR in a patched file')),
      }),
    };
    await expect(main(['apply', ID], failing)).rejects.toThrow('a CR in a patched file');
    expect(removed).toEqual(['the-copy']);
  });

  it('reports the first failure when removing the copy fails too, and says so', async () => {
    const { value, printed } = context();
    const stuck: Context = {
      ...value,
      removeCopy: () => {
        throw new Error('the copy is in use');
      },
      tools: (...args) => ({
        ...value.tools(...args),
        applyPatch: () => Promise.reject(new ToolFailure('a CR in a patched file')),
        build: () => Promise.reject(new ToolFailure('the build tool is missing')),
      }),
    };
    await expect(main(['apply', ID], stuck)).rejects.toThrow('a CR in a patched file');
    await expect(main(['verify', ID], stuck)).rejects.toThrow('the build tool is missing');
    expect(printed).toEqual([
      'the copy in the-copy could not be removed: Error: the copy is in use',
      'the copy in the-copy could not be removed: Error: the copy is in use',
    ]);
  });

  it('removes a copy', async () => {
    const { value, removed } = context();
    await expect(main(['remove', 'the-copy'], value)).resolves.toBe(0);
    expect(removed).toEqual(['the-copy']);
  });

  it('verifies a defect on a copy of its own, removed afterwards, and fails when it is rejected', async () => {
    const { value, printed, removed } = context();
    await expect(main(['verify', ID], value)).resolves.toBe(1);
    expect(printed[0]).toMatch(new RegExp(`^${ID}: rejected in \\d+ s$`));
    expect(printed[1]).toMatch(/^ {2}no hidden test fails: /);
    expect(removed).toEqual(['the-copy']);
  });

  it('verifies every defect of the catalog with --all, each on a copy of its own', async () => {
    const { value, printed, removed } = context();
    const ids = loadCatalog(ROOT).defects.map(({ metadata }) => metadata.id);
    await expect(main(['verify', '--all'], value)).resolves.toBe(1);
    expect(
      printed.filter((line) => !line.startsWith(' ')).map((line) => line.split(':')[0]),
    ).toEqual(ids);
    expect(removed).toHaveLength(ids.length);
  });

  it('names an unknown defect, and refuses an unknown command or a verify with no defect', async () => {
    const { value } = context();
    await expect(main(['apply', 'no-such-defect'], value)).rejects.toThrow(
      'no well-formed defect named no-such-defect',
    );
    await expect(main(['verify'], value)).rejects.toThrow('usage');
    await expect(main(['launch'], value)).rejects.toThrow('usage');
  });

  it('works on the repository by default', () => {
    expect(REAL.root).toBe(ROOT);
  });
});
