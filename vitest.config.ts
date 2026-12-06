import { defineConfig } from 'vitest/config';

// Tests of the Node workspaces, and of the rules in the support of the end-to-end flows, which
// need no browser. The Angular app runs its own tests through the Angular CLI, and the flows run
// with `npm run test:e2e`.
export default defineConfig({
  test: {
    include: ['{packages,bench,scripts}/**/*.test.ts', 'fixtures/shop-e2e/support/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['{packages,bench,scripts}/**/*.ts'],
      // Test helpers under a `test` folder are not product code.
      exclude: ['**/*.test.ts', '**/*.d.ts', '**/dist/**', '**/test/**'],
      reporter: ['text-summary', 'lcov'],
      thresholds: {
        lines: 70,
        branches: 60,
        functions: 70,
        statements: 70,
        // The server's logic: its core and its adapters. `bin.ts` only wires them, in a child
        // process that coverage cannot see. Each figure sits a little under what the tests reach,
        // and none under 80%.
        'packages/wcag-evidence-mcp/src/core/**': {
          lines: 95,
          branches: 90,
          functions: 95,
          statements: 95,
        },
        // The benchmark's code decides the study's result, so it meets the bar of the server's
        // core.
        'bench/**': {
          lines: 95,
          branches: 90,
          functions: 95,
          statements: 95,
        },
        'packages/wcag-evidence-mcp/src/adapters/**': {
          lines: 95,
          branches: 84,
          functions: 85,
          statements: 90,
        },
      },
    },
  },
});
