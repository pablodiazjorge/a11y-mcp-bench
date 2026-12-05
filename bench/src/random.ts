// The seeded random numbers of the power simulation. The generator uses integer arithmetic only,
// so the same seed gives the same integers on every platform; `Math.random` cannot be seeded at
// all.
//
// - xoshiro128** 1.1, by David Blackman and Sebastiano Vigna, in the public domain:
//   https://prng.di.unimi.it/xoshiro128starstar.c. A small, fast generator of 32-bit numbers
//   that its authors report passes the usual statistical test suites (see
//   https://prng.di.unimi.it/).
// - splitmix64, by Sebastiano Vigna, in the public domain: https://prng.di.unimi.it/splitmix64.c.
//   It turns a 64-bit seed into the generator's state, as the authors suggest, so that nearby
//   seeds still give unrelated sequences. It runs a few times per seed, so `bigint` is fast enough.
// - FNV-1a, 64 bits (Fowler, Noll and Vo, in the public domain):
//   https://www.isthe.com/chongo/tech/comp/fnv/. It hashes the parameters of a cell (one
//   combination of parameters in the tables) into the cell's own seed, so that one cell
//   reproduces alone.

/** A source of 32-bit unsigned integers. */
export type Uint32Source = () => number;

const MASK_32 = 0xffffffffn;

/** A splitmix64 generator from `seed`: each call gives the next 64-bit unsigned integer. */
export function splitmix64(seed: bigint): () => bigint {
  let state = BigInt.asUintN(64, seed);
  return () => {
    state = BigInt.asUintN(64, state + 0x9e3779b97f4a7c15n);
    let z = state;
    z = BigInt.asUintN(64, (z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n);
    z = BigInt.asUintN(64, (z ^ (z >> 27n)) * 0x94d049bb133111ebn);
    return z ^ (z >> 31n);
  };
}

function rotateLeft(value: number, bits: number): number {
  return (value << bits) | (value >>> (32 - bits));
}

/**
 * A xoshiro128** generator from its four 32-bit state words, which must not all be zero.
 * `Math.imul` multiplies as C does on `uint32_t`, modulo 2^32, which a plain `*` on numbers
 * would not.
 */
export function xoshiro128StarStarFromState(
  words: readonly [number, number, number, number],
): Uint32Source {
  let [s0, s1, s2, s3] = words.map((word) => word >>> 0) as [number, number, number, number];
  if ((s0 | s1 | s2 | s3) === 0)
    throw new RangeError('the state of xoshiro128** must not be all zero');
  return () => {
    const result = Math.imul(rotateLeft(Math.imul(s1, 5), 7), 9) >>> 0;
    const shifted = s1 << 9;
    s2 ^= s0;
    s3 ^= s1;
    s1 ^= s2;
    s0 ^= s3;
    s2 ^= shifted;
    s3 = rotateLeft(s3, 11);
    return result;
  };
}

/**
 * A xoshiro128** generator seeded from `seed` through splitmix64: its first two outputs, low half
 * first, fill the four state words. splitmix64 never gives zero twice in a row, so the state is
 * never all zero.
 */
export function xoshiro128StarStar(seed: bigint): Uint32Source {
  const next = splitmix64(seed);
  const first = next();
  const second = next();
  return xoshiro128StarStarFromState([
    Number(first & MASK_32),
    Number(first >> 32n),
    Number(second & MASK_32),
    Number(second >> 32n),
  ]);
}

/**
 * Seeded draws: uniform numbers in [0, 1) with 53 random bits, all the precision of a JavaScript
 * number, and standard normal numbers.
 */
export interface Random {
  readonly uniform: () => number;
  readonly normal: () => number;
}

/** 2^26 and 2^53, which build a 53-bit fraction from two 32-bit numbers. */
const TWO_26 = 67_108_864;
const TWO_53 = 9_007_199_254_740_992;

/**
 * Uniform and normal draws from a 32-bit source. A uniform draw takes two numbers of the source;
 * a normal draw takes two uniform draws, by the Box-Muller transform, which turns two uniform draws
 * into a normal one. It keeps only the cosine branch, which is simpler than caching the sine
 * branch for the next call.
 */
export function randomFrom(source: Uint32Source): Random {
  const uniform = (): number => ((source() >>> 5) * TWO_26 + (source() >>> 6)) / TWO_53;
  const normal = (): number => {
    // 1 - u lies in (0, 1], so its logarithm is finite.
    const radius = Math.sqrt(-2 * Math.log(1 - uniform()));
    return radius * Math.cos(2 * Math.PI * uniform());
  };
  return { uniform, normal };
}

const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;

/** The 64-bit FNV-1a hash of the UTF-8 bytes of `text`. */
export function fnv1a64(text: string): bigint {
  let hash = FNV_OFFSET;
  for (const byte of new TextEncoder().encode(text)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * FNV_PRIME);
  }
  return hash;
}
