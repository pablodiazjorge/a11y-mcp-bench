// Tests of the seeded random numbers against published test values and against a second,
// slower implementation of xoshiro128** in `bigint`, written from the reference C code.

import { describe, expect, it } from 'vitest';
import {
  fnv1a64,
  randomFrom,
  splitmix64,
  xoshiro128StarStar,
  xoshiro128StarStarFromState,
} from '../src/random.ts';

/** xoshiro128** 1.1 with every step reduced modulo 2^32, as `uint32_t` does in C. */
function referenceXoshiro(words: readonly bigint[]): () => bigint {
  const state = [...words];
  const word = (index: number): bigint => state[index] ?? 0n;
  const rotate = (value: bigint, bits: bigint): bigint =>
    BigInt.asUintN(32, (value << bits) | (value >> (32n - bits)));
  return () => {
    const result = BigInt.asUintN(32, rotate(BigInt.asUintN(32, word(1) * 5n), 7n) * 9n);
    const shifted = BigInt.asUintN(32, word(1) << 9n);
    state[2] = word(2) ^ word(0);
    state[3] = word(3) ^ word(1);
    state[1] = word(1) ^ word(2);
    state[0] = word(0) ^ word(3);
    state[2] = word(2) ^ shifted;
    state[3] = rotate(word(3), 11n);
    return result;
  };
}

describe('splitmix64', () => {
  it('gives the published first output for seed 0', () => {
    expect(splitmix64(0n)()).toBe(0xe220a8397b1dcdafn);
  });
});

describe('xoshiro128**', () => {
  it('gives the outputs worked out by hand from state 1, 2, 3, 4', () => {
    // First: rotl(2 * 5, 7) * 9 = 1280 * 9. After one step s[1] is 2 ^ 2 = 0, so the second is 0.
    // After two steps s[1] is 1029, so the third is rotl(5145, 7) * 9 = 658560 * 9.
    const next = xoshiro128StarStarFromState([1, 2, 3, 4]);
    expect([next(), next(), next()]).toEqual([11520, 0, 5927040]);
  });

  it('matches the reference in bigint for 10,000 outputs', () => {
    const words = [0x9e3779b9, 0x7f4a7c15, 0xdeadbeef, 0x01234567] as const;
    const fast = xoshiro128StarStarFromState(words);
    const slow = referenceXoshiro(words.map(BigInt));
    for (let index = 0; index < 10_000; index++) expect(BigInt(fast())).toBe(slow());
  });

  it('refuses a state of all zeros, which would give only zeros', () => {
    expect(() => xoshiro128StarStarFromState([0, 0, 0, 0])).toThrow(RangeError);
  });

  it('gives the numbers of version 1 for seed 1', () => {
    // A change here changes every Monte Carlo number: bump SIMULATION_VERSION in power.ts.
    const next = xoshiro128StarStar(1n);
    expect([next(), next(), next(), next()]).toEqual([
      1695105466, 1423115009, 634581793, 1068227753,
    ]);
  });
});

describe('randomFrom', () => {
  it('gives uniform numbers in [0, 1) with the mean and variance of a uniform distribution', () => {
    const { uniform } = randomFrom(xoshiro128StarStar(3n));
    const draws = Array.from({ length: 100_000 }, uniform);
    expect(draws.every((draw) => draw >= 0 && draw < 1)).toBe(true);
    const mean = draws.reduce((sum, draw) => sum + draw, 0) / draws.length;
    const variance = draws.reduce((sum, draw) => sum + (draw - mean) ** 2, 0) / draws.length;
    // Standard errors: 0.0009 for the mean and 0.0003 for the variance.
    expect(Math.abs(mean - 0.5)).toBeLessThan(0.004);
    expect(Math.abs(variance - 1 / 12)).toBeLessThan(0.0012);
  });

  it('gives the 0 and the largest value below 1 that 53 bits can make', () => {
    expect(randomFrom(() => 0).uniform()).toBe(0);
    expect(randomFrom(() => 0xffffffff).uniform()).toBe(1 - 2 ** -53);
  });

  it('gives normal numbers with mean 0, variance 1 and the normal share within 1.96', () => {
    const { normal } = randomFrom(xoshiro128StarStar(5n));
    const draws = Array.from({ length: 100_000 }, normal);
    const mean = draws.reduce((sum, draw) => sum + draw, 0) / draws.length;
    const variance = draws.reduce((sum, draw) => sum + (draw - mean) ** 2, 0) / draws.length;
    const inside = draws.filter((draw) => Math.abs(draw) < 1.959963984540054).length / draws.length;
    // Standard errors: 0.0032, 0.0045 and 0.0007.
    expect(Math.abs(mean)).toBeLessThan(0.013);
    expect(Math.abs(variance - 1)).toBeLessThan(0.018);
    expect(Math.abs(inside - 0.95)).toBeLessThan(0.003);
  });

  it('stays finite when the uniform draw is 0', () => {
    expect(Number.isFinite(randomFrom(() => 0).normal())).toBe(true);
  });
});

describe('fnv1a64', () => {
  it('gives the published test values', () => {
    expect(fnv1a64('')).toBe(0xcbf29ce484222325n);
    expect(fnv1a64('a')).toBe(0xaf63dc4c8601ec8cn);
    expect(fnv1a64('foobar')).toBe(0x85944171f73967e8n);
  });
});
