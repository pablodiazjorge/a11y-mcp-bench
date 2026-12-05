// A cheap check that a comment of a patched file does not give the defect away (ADR 0011,
// decision 10). It finds comments that name one of the defect's criteria, or a length that the
// patch takes away, such as a comment that still says a target is 44 px after the patch shrinks
// it. Whether any other comment points at the defect is left to the reviewer of the change.

/** The comments of a file, by its extension: CSS, TypeScript and HTML. */
export function commentsOf(path: string, text: string): string[] {
  const blocks = text.match(/\/\*[\s\S]*?\*\//g) ?? [];
  if (path.endsWith('.css')) return blocks;
  if (path.endsWith('.html')) return text.match(/<!--[\s\S]*?-->/g) ?? [];
  if (path.endsWith('.ts')) {
    // A line comment starts at `//` that does not follow `:`, so that a URL in a string is not
    // read as one.
    return [...blocks, ...(text.match(/(?<![:/])\/\/[^\n]*/g) ?? [])];
  }
  return [];
}

/**
 * The CSS lengths of some lines, such as `44px` or `2.75rem`, each written back with a space
 * (`44 px`) so that a comment matches with or without one.
 */
export function lengthsIn(lines: readonly string[]): string[] {
  const lengths = new Set<string>();
  for (const line of lines) {
    for (const [, value, unit] of line.matchAll(/(?<![\w.-])(\d+(?:\.\d+)?)\s?(px|rem|em)\b/g)) {
      if (value !== undefined && unit !== undefined && Number(value) !== 0)
        lengths.add(`${value} ${unit}`);
    }
  }
  return [...lengths];
}

/** A comment that names a criterion of the defect or a length that the patch takes away. */
export interface TellingComment {
  readonly file: string;
  readonly comment: string;
  readonly names: string;
}

/**
 * The comments of a patched file that name one of `criteria`, or one of `lengths`, written with
 * or without a space before the unit.
 */
export function tellingComments(
  file: string,
  text: string,
  criteria: readonly string[],
  lengths: readonly string[],
): TellingComment[] {
  const found: TellingComment[] = [];
  for (const comment of commentsOf(file, text)) {
    const criterion = criteria.find((name) =>
      new RegExp(`(?<![\\d.])${name.replaceAll('.', '\\.')}(?![\\d.]*\\d)`).test(comment),
    );
    const length = lengths.find((value) => {
      const [number = '', unit = ''] = value.split(' ');
      return new RegExp(`(?<![\\d.])${number.replaceAll('.', '\\.')}\\s?${unit}\\b`).test(comment);
    });
    const names = criterion ?? length;
    if (names !== undefined) found.push({ file, comment: comment.trim(), names });
  }
  return found;
}
