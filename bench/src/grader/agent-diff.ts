// The agent's change as the grader reads it: a diff of the agent's folder, which the harness saves
// when the agent stops, with paths from the folder's root, as `git diff --no-renames` writes them
// between the seeded copy and the agent's final one. The grader applies it under `fixtures/shop/`
// of a copy with the repository's layout.
//
// The diff is untrusted: the agent wrote what it holds. The grader applies only changes to plain
// files inside the app (a file changed, created or deleted, or its mode between 644 and 755), and
// never a link, a submodule, a rename, a path that leaves the app or one under a folder that a copy
// leaves out, such as `node_modules`, which in the copy leads to the repository's packages. It
// reads the diff as `git apply` will apply it, from `git apply --numstat --summary`, so that what
// it checks is what git writes. A diff may not reach the folders that a copy leaves out
// (`LEFT_OUT`).

import { LEFT_OUT } from '../defects/copy.ts';

/** Where the app lies in a copy with the repository's layout, and so where the diff applies. */
export const APP_DIR = 'fixtures/shop';

/**
 * The files that the grader puts back to the seeded copy's version before it grades (ADR 0015,
 * section 1), by their name at any depth. The grader builds, lints and tests outside the agent's
 * sandbox, so a file that those tools read as configuration, and through it as code, counts too:
 * - the unit tests, `*.spec.ts`;
 * - `package.json`, and the workspace's file, `angular.json` or `.angular.json`;
 * - the TypeScript configuration, `tsconfig*.json`: the lint's `projectService` reads the nearest
 *   one of each file;
 * - the lint's configuration, `eslint.config.*` with the six extensions that ESLint 10 reads, since
 *   it looks one up from each file that it lints, and reads `.js` before `.mjs`;
 * - PostCSS's, `postcss.config.json` and `.postcssrc*`: the build loads each plugin that it names
 *   from the configuration's folder, a file of the app too;
 * - Tailwind's, `tailwind.config.*`, which the build loads as code once `tailwindcss` is installed;
 * - `.npmrc`, npm's settings.
 * A base configuration of Vitest (`vitest-base.config.*`) counts only when `angular.json` asks for
 * it, and `angular.json` is put back.
 */
const PROTECTED = [
  /\.spec\.ts$/,
  /^package\.json$/,
  /^\.?angular\.json$/,
  /^tsconfig(?:\..+)?\.json$/,
  /^eslint\.config\.(?:js|mjs|cjs|ts|mts|cts)$/,
  /^postcss\.config\.json$/,
  /^\.postcssrc/,
  /^tailwind\.config\.(?:js|cjs|mjs|ts)$/,
  /^\.npmrc$/,
];

/** Whether the file at `path`, from the app's root, is one that the grader puts back. */
export function isProtected(path: string): boolean {
  // In lowercase, as Windows and macOS read a name: `ESLint.Config.js` is `eslint.config.js` there.
  const name = (path.split('/').at(-1) ?? '').toLowerCase();
  return PROTECTED.some((pattern) => pattern.test(name));
}

/**
 * The files of a diff that the grader may apply, by their paths from the app's root, sorted, or why
 * it may not.
 */
export type DiffListing =
  | { readonly ok: true; readonly files: readonly string[] }
  | { readonly ok: false; readonly problems: readonly string[] };

/** The path from the app's root, or null when `path` does not stay inside the app. */
function inApp(path: string): string | null {
  if (!path.startsWith(`${APP_DIR}/`) || path.startsWith('"') || path.includes('\\')) return null;
  const inside = path.slice(APP_DIR.length + 1);
  const parts = inside.split('/');
  const leftOut = (part: string) => LEFT_OUT.has(part.toLowerCase());
  if (parts.some((part) => part === '' || part === '.' || part === '..' || leftOut(part))) {
    return null;
  }
  return inside;
}

/**
 * Reads the output of `git apply --numstat --summary --directory=fixtures/shop` on the agent's
 * diff. A plain change prints `added<TAB>deleted<TAB>path`, with `-` for a binary file; the summary
 * adds a line for a file created or deleted with a plain mode, or for a change of mode between 644
 * and 755. Any other line, such as a rename, a link (mode 120000) or a submodule (mode 160000), or
 * a path that a check above refuses, makes the whole diff one that the grader does not apply.
 */
export function readDiffListing(listing: string): DiffListing {
  const problems: string[] = [];
  const files = new Set<string>();
  for (const line of listing.split('\n')) {
    if (line === '') continue;
    const stat = /^(?:\d+|-)\t(?:\d+|-)\t(.+)$/.exec(line);
    const summary = /^ (?:create|delete) mode 100(?:644|755) (.+)$/.exec(line);
    const mode = /^ mode change 100(?:644|755) => 100(?:644|755) (.+)$/.exec(line);
    const raw = stat?.[1] ?? summary?.[1] ?? mode?.[1];
    if (raw === undefined) {
      problems.push(`a change that the grader does not apply: ${line.trim()}`);
      continue;
    }
    const path = inApp(raw);
    if (path === null) problems.push(`a path outside the app's files: ${raw}`);
    else if (stat !== null) files.add(path);
  }
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, files: [...files].sort() };
}
