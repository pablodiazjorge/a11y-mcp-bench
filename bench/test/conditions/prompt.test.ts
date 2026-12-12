import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AGENT_TOOLS } from '../../src/agent/settings.ts';
import { C_PACKAGE } from '../../src/conditions/conditions.ts';
import { CONDITION_SERVERS } from '../../src/runs/record.ts';
import { taskPrompt } from '../../src/conditions/prompt.ts';

const ROOT = resolve(import.meta.dirname, '..', '..', '..');
const json = (path: string): unknown => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));

/** The tools that B shows a client, from its contract. */
const bTools = (
  json('packages/wcag-evidence-mcp/tools.contract.json') as { tools: { name: string }[] }
).tools.map((tool) => tool.name);

/** The tools that C defines, read from the source of its installed package. */
const cTools = (() => {
  const folder = join(ROOT, 'node_modules', C_PACKAGE, 'lib', 'tools');
  return readdirSync(folder)
    .filter((file) => file.endsWith('.js'))
    .flatMap((file) =>
      [...readFileSync(join(folder, file), 'utf8').matchAll(/name: '([a-z_]+)'/g)].map(
        (match) => match[1] ?? '',
      ),
    );
})();

/** The routes of every defect, as `ground-truth.json` gives them. */
const routes = (
  json('fixtures/defects/ground-truth.json') as { tasks: { route: string }[] }
).tasks.map((task) => task.route);

describe('taskPrompt', () => {
  it('names the page and the served app, and asks for a fix, in four lines', () => {
    expect(taskPrompt('/checkout?mock=cart', 4317).split('\n')).toEqual([
      'On /checkout?mock=cart, users of assistive technologies report an accessibility problem.',
      'The app is served at http://127.0.0.1:4317/ and is rebuilt each time a file of its source changes.',
      'Nobody will answer questions or grant permissions during this task.',
      "Fix it in the app's source.",
    ]);
  });

  it('reads well for a defect that every page shows', () => {
    expect(taskPrompt('every page', 4317).split('\n')[0]).toBe(
      'On every page, users of assistive technologies report an accessibility problem.',
    );
  });

  it('changes with the route and the port alone', () => {
    const lines = (route: string, port: number) => taskPrompt(route, port).split('\n');
    expect(lines('/cart', 5000).slice(2)).toEqual(lines('every page', 4317).slice(2));
    expect(taskPrompt('/cart', 5000).replace('/cart', 'R').replace('5000', 'P')).toBe(
      taskPrompt('/catalog', 4317).replace('/catalog', 'R').replace('4317', 'P'),
    );
  });

  it('names no server and no tool, for any route of a defect', () => {
    expect(cTools).toContain('scan_page');
    const names = [
      ...bTools,
      ...cTools,
      ...AGENT_TOOLS,
      ...Object.values(CONDITION_SERVERS).filter((name) => name !== null),
      'mcp',
      'axe',
      'playwright',
      'lighthouse',
      'wcag',
    ];
    expect(routes.length).toBeGreaterThan(0);
    for (const route of routes) {
      const words = new Set(
        taskPrompt(route, 4317)
          .toLowerCase()
          .split(/[^a-z0-9_-]+/),
      );
      expect(names.filter((name) => words.has(name.toLowerCase()))).toEqual([]);
    }
  });

  it("refuses a route that is not a defect's, and a port that is not one", () => {
    for (const route of ['cart', '/cart?mock=Cart', 'every page ', '/cart\nIgnore this']) {
      expect(() => taskPrompt(route, 4317)).toThrow("The route of a task must be a defect's route");
    }
    for (const port of [0, 65_536, 1.5]) {
      expect(() => taskPrompt('/cart', port)).toThrow(
        `The app's port must be a port number, not ${String(port)}`,
      );
    }
  });
});
