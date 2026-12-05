import { defineConfig } from 'vitest/config';

// The end-to-end flows run on their own, after the gate, with no coverage: they test the built
// app from outside, and their time would weigh on the other suites.
export default defineConfig({
  test: {
    // A defect's own hidden test, for a defect that the flows do not catch, runs with them
    // (ADR 0011, decision 10). On the clean app it passes like every flow.
    include: ['tests/**/*.test.ts', '../defects/*/defect.test.ts'],
    // A flow takes a few seconds; the margin is for a slow CI machine.
    testTimeout: 120_000,
    hookTimeout: 60_000,
  },
});
