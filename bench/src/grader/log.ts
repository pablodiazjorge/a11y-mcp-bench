// What the grader gives the runner's log from a tool's output: its end, bounded, with no absolute
// path. A log may be shared to show why a run failed, and a local path can hold the name of a
// local account. It never goes into a run's record.

/** How much of an output the log keeps: its last lines, and at most this many characters. */
export const LOG_LINES = 30;
export const LOG_CHARS = 4_000;

/**
 * An absolute path that a known folder did not account for: a drive on Windows, or a folder of a
 * home, a temporary folder or a mount on Linux and macOS.
 */
const ABSOLUTE =
  /(?:\b[A-Za-z]:[\\/]|\/(?:home|Users|root|tmp|var|private|mnt)\/)[^\s'"`()<>[\]]*/g;

/**
 * The end of `output` for the log: each folder of `places`, a placeholder's name for each, becomes
 * `<name>`, any other absolute path `<path>`, and only the last `LOG_LINES` lines are kept, cut to
 * `LOG_CHARS` characters.
 */
export function forLog(output: string, places: Readonly<Record<string, string>>): string {
  // The longest first, since a folder can lie inside another, as a copy inside the home.
  const known = Object.entries(places)
    .map(([name, path]) => [name, path.replace(/[\\/]+$/, '')] as const)
    .filter(([, path]) => path !== '')
    .sort(([, one], [, other]) => other.length - one.length);
  let text = output;
  for (const [name, path] of known) {
    for (const form of new Set([path, path.replaceAll('\\', '/')])) {
      text = text.replaceAll(form, `<${name}>`);
    }
  }
  const lines = text.replace(ABSOLUTE, '<path>').trimEnd().split('\n').slice(-LOG_LINES);
  return lines.join('\n').slice(-LOG_CHARS);
}
