// The marks for a person to review by hand, the row's `isolationFlags`, adapted from
// `outsidePaths` and `executionAttempts` in `bench/grade.ts` of rea-lab, by the same author, under
// the MIT license:
// https://github.com/pablodiazjorge/rea-lab/blob/13a760555d14a322bdcdb9a6697899dfa351e011/bench/grade.ts
// What changed: each mark names the index, from 0, of the line of the run's raw events that holds
// the call, so that the published row holds no path and no command; a third kind marks an address
// of another host than the served app; and the paths of Linux count as well as those of Windows.
// The patterns are a first cut, to tune on the pilot's runs: a false mark costs a look, a missed
// one a fault.

import type { IsolationFlag } from './outcome.ts';

/** What a run may reach: its folders and the served app. */
export interface Reach {
  /** The work folder, the folder of saved tool results, npm's cache and settings, C's reports. */
  readonly folders: readonly string[];
  /** The served app, such as `http://127.0.0.1:4317`. */
  readonly origin: string;
}

const normalize = (path: string): string =>
  path
    .replace(/\\/g, '/')
    .replace(/^\/([a-z])\//i, '$1:/')
    .replace(/\/+$/, '')
    .toLowerCase();

/**
 * An absolute path, of a drive or of a home: at the start of a text or after a space, a quote,
 * `=`, `(` or `:`, so that a glob such as `src/app/*.ts` is not one.
 */
const PATH =
  /(?:(?<![A-Za-z0-9])[A-Za-z]:[\\/]|(?:^|(?<=[\s"'=(:]))\/(?=[A-Za-z~.])|~\/)[^\s"'|;&<>`]*/g;
/** A step up to a parent folder. */
const PARENT = /(?:^|[\s"'\\/=])\.\.(?:[\\/]|$)/;
/** A command that runs code or reaches the network, beyond the app's scripts. */
const COMMAND =
  /\b(?:node|npx(?!\s+ng\b)|python\d?|deno|bun|bash|sh|eval|git|curl|wget|nc|ssh|scp)\b/;
/** An address with a scheme of the web. */
const LINK = /\b(?:https?|wss?):\/\/[^\s"'<>`]+/g;

function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(strings);
  return [];
}

/** The host of `address`, or null when it cannot be read. */
function host(address: string): string | null {
  try {
    return new URL(address).host;
  } catch {
    return null;
  }
}

interface ToolUse {
  readonly name: string;
  readonly input: unknown;
}

/** The calls of the main agent in one line of the events, or none. */
function toolUses(line: string): ToolUse[] {
  let event: unknown;
  try {
    event = JSON.parse(line);
  } catch {
    return [];
  }
  if (typeof event !== 'object' || event === null) return [];
  const { type, parent_tool_use_id: parent, message } = event as Record<string, unknown>;
  if (type !== 'assistant' || typeof parent === 'string') return [];
  const content: unknown =
    typeof message === 'object' && message !== null
      ? (message as Record<string, unknown>).content
      : undefined;
  if (!Array.isArray(content)) return [];
  return content.flatMap((block: unknown) => {
    if (typeof block !== 'object' || block === null) return [];
    const { type: kind, name, input } = block as Record<string, unknown>;
    return kind === 'tool_use' && typeof name === 'string' ? [{ name, input }] : [];
  });
}

/** The marks of the run whose raw events are `lines`, for what `reach` allows. */
export function isolationFlags(lines: readonly string[], reach: Reach): IsolationFlag[] {
  const roots = reach.folders.map(normalize);
  const origin = host(reach.origin);
  const flags: IsolationFlag[] = [];
  lines.forEach((line, event) => {
    for (const call of toolUses(line)) {
      const kinds = new Set<IsolationFlag['kind']>();
      for (const text of strings(call.input)) {
        for (const [path] of text.matchAll(PATH)) {
          // A route that an MCP tool is asked to open, such as `/cart`, is no path on the disk.
          if (path.startsWith('/') && call.name.startsWith('mcp__')) continue;
          const at = normalize(path);
          if (!roots.some((root) => at === root || at.startsWith(`${root}/`))) kinds.add('path');
        }
        if (PARENT.test(text)) kinds.add('path');
        for (const [address] of text.matchAll(LINK)) {
          if (host(address) !== origin) kinds.add('network');
        }
        if (call.name === 'Bash' && COMMAND.test(text)) kinds.add('command');
      }
      for (const kind of kinds) flags.push({ kind, event });
    }
  });
  return flags;
}
