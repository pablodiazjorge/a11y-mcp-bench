import { defineConfig } from 'vitest/config';

// The end-to-end flows run on their own, after the gate, with no coverage: they test the built
// app from outside, and their time would weigh on the other suites.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // A flow takes a few seconds; the margin is for a slow CI machine.
    testTimeout: 120_000,
    hookTimeout: 60_000,
  },
});
