// Reads a defect's patch without applying it: which files it changes and the lines it takes
// away, and whether it keeps to what ADR 0011 allows. A patch is a unified diff, as `git diff`
// writes it, with paths from the root of the repository and LF line endings. The reader accepts
// only that shape: `git apply` also applies other forms, such as a plain `---`/`+++` section after
// a git one, so any line that it does not know is a problem, never something to skip.

/** What a patch changes. */
export interface PatchSummary {
  /** The files it changes, from the root of the repository. */
  readonly files: readonly string[];
  /** The lines it takes away, without their leading `-`. */
  readonly removed: readonly string[];
}

/** A patch's summary, or the reasons it is not a patch that a defect may use. */
export type PatchReading =
  | { readonly ok: true; readonly summary: PatchSummary }
  | { readonly ok: false; readonly problems: readonly string[] };

/** The folder whose files a patch may change. */
export const SOURCE = 'fixtures/shop/src/';

/** Lines of a git diff that create, delete, rename, copy or change the mode of a file. */
const NOT_A_CHANGE =
  /^(new file|deleted file|old mode|new mode|rename |copy from|copy to|similarity|dissimilarity|GIT binary patch|Binary files)/;

/** A hunk's header: where it starts and how many old and new lines it holds (1 when left out). */
const HUNK = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/;

/**
 * Reads the body of a hunk from `lines[start]` on, as git does: by the counts in its header.
 * Returns where the hunk ends, and adds what it changes to `removed` and what is wrong to
 * `problems`.
 */
function readHunk(
  lines: readonly string[],
  start: number,
  counts: { old: number; new: number },
  removed: string[],
  problems: string[],
): number {
  let index = start;
  let changes = 0;
  while (counts.old > 0 || counts.new > 0) {
    const line = lines[index];
    if (line === undefined) {
      problems.push('a hunk of the patch ends before the lines that its header counts');
      return index;
    }
    index++;
    // Git reads an empty line in a hunk as an empty line of context.
    if (line === '' || line.startsWith(' ')) {
      counts.old--;
      counts.new--;
    } else if (line.startsWith('-')) {
      counts.old--;
      changes++;
      removed.push(line.slice(1));
    } else if (line.startsWith('+')) {
      counts.new--;
      changes++;
    } else if (!line.startsWith('\\')) {
      problems.push(`a hunk of the patch has a line that is no part of a change: ${line}`);
      return index;
    }
  }
  // "\ No newline at end of file" may follow the hunk's last line.
  while (lines[index]?.startsWith('\\') === true) index++;
  if (changes === 0) problems.push('a hunk of the patch changes no line');
  return index;
}

/**
 * Reads a patch and checks its shape:
 * - LF line endings only, since the repository stores text with LF (ADR 0010);
 * - only `git diff` sections, each with its `diff --git`, `index`, `---` and `+++` lines and its
 *   hunks, read by the counts in their headers, and nothing between them;
 * - only changes to existing files under `fixtures/shop/src/`, so that it seeds the app's source
 *   and nothing else: no new, deleted, renamed or binary file, and no change of mode;
 * - no unit test (`*.spec.ts`), which the agent sees as they are (ADR 0011, decision 6);
 * - at least one changed line in every hunk.
 */
export function readPatch(text: string): PatchReading {
  const problems: string[] = [];
  if (text.includes('\r'))
    problems.push('the patch has CR characters; it must use LF line endings');
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const files: string[] = [];
  const removed: string[] = [];
  // Where the reader is in a file's section: after `diff --git`, after `---`, after `+++`, or
  // after at least one hunk.
  let state: 'none' | 'header' | 'old' | 'new' | 'hunks' = 'none';
  let file = '';
  const closeSection = (): void => {
    if (state === 'header' || state === 'old' || state === 'new')
      problems.push(`the patch names ${file} but changes no line of it`);
    state = 'none';
  };
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    index++;
    const hunk = HUNK.exec(line);
    if (line.startsWith('diff --git ')) {
      closeSection();
      const match = /^diff --git a\/(\S+) b\/(\S+)$/.exec(line);
      if (match?.[1] === undefined || match[1] !== match[2]) {
        problems.push(
          `the patch renames a file or names it in a form this tool does not read: ${line}`,
        );
        continue;
      }
      file = match[1];
      if (files.includes(file)) problems.push(`the patch changes ${file} in two sections`);
      files.push(file);
      state = 'header';
    } else if (NOT_A_CHANGE.test(line)) {
      problems.push(`the patch must only change existing text files: ${line}`);
    } else if (state === 'header' && /^index [0-9a-f]+\.\.[0-9a-f]+(?: [0-7]{6})?$/.test(line)) {
      // The blobs that the patch was made from, which `git apply` does not need.
    } else if (state === 'header' && line === `--- a/${file}`) {
      state = 'old';
    } else if (state === 'old' && line === `+++ b/${file}`) {
      state = 'new';
    } else if ((state === 'new' || state === 'hunks') && hunk !== null) {
      const counts = { old: Number(hunk[1] ?? 1), new: Number(hunk[2] ?? 1) };
      index = readHunk(lines, index, counts, removed, problems);
      state = 'hunks';
    } else if (line.startsWith('--- ') || line.startsWith('+++ ')) {
      problems.push(
        `the patch has a \`---\` or \`+++\` header that follows no \`diff --git\` line of its file, which git would still apply: ${line}`,
      );
    } else {
      problems.push(`the patch has a line that is no part of a \`git diff\` section: ${line}`);
    }
  }
  closeSection();
  if (files.length === 0) problems.push('the patch changes no file');
  for (const changed of files) {
    if (!isSourcePath(changed)) {
      problems.push(`the patch changes ${changed}, outside the app's source, ${SOURCE}`);
    } else if (changed.endsWith('.spec.ts')) {
      problems.push(`the patch changes ${changed}, a unit test that the agent sees as it is`);
    }
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, summary: { files, removed } };
}

/**
 * The lines of `git apply --numstat --summary` that name anything but a change to an existing
 * file under `fixtures/shop/src/`. That output is the patch as git will apply it, so a section
 * that this reader would miss still shows there. A plain change prints `added<TAB>deleted<TAB>path`
 * and no summary line; anything else, such as a binary file (`-` for the counts), a rename
 * (`a => b`), a quoted path or a line of the summary, is refused.
 */
export function outsideTheSource(numstat: string): string[] {
  return numstat
    .split('\n')
    .filter((line) => line !== '')
    .filter((line) => {
      const path = /^\d+\t\d+\t(\S+)$/.exec(line)?.[1];
      return path === undefined || !isSourcePath(path);
    });
}

/** The files that the lines of `git apply --numstat` name, in their order. */
export function filesOfNumstat(numstat: string): string[] {
  return numstat.split('\n').flatMap((line) => /^\d+\t\d+\t(\S+)$/.exec(line)?.[1] ?? []);
}

/**
 * Whether `path` names a file under `fixtures/shop/src/` and stays there: a `..`, a `.` or an
 * empty segment could lead out of it, or to the same file by another name.
 */
function isSourcePath(path: string): boolean {
  return (
    path.startsWith(SOURCE) &&
    !path.split('/').some((part) => part === '..' || part === '.' || part === '')
  );
}
