// The variables that point git at a repository, which the tooling removes from the environment of
// every git command it runs: one left by a git hook or a CI step would make git read, or write,
// another repository than the one it means.

/**
 * The variables that point git at a repository, as `git rev-parse --local-env-vars` lists them.
 * One left by a git hook, such as `GIT_DIR` or `GIT_INDEX_FILE`, would make git read that
 * repository's index, attributes and settings; `GIT_CONFIG_COUNT` and `GIT_CONFIG_PARAMETERS`
 * carry settings too.
 */
export const LOCAL_GIT_VARIABLES = [
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_CONFIG',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
  'GIT_OBJECT_DIRECTORY',
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_IMPLICIT_WORK_TREE',
  'GIT_GRAFT_FILE',
  'GIT_INDEX_FILE',
  'GIT_NO_REPLACE_OBJECTS',
  'GIT_REPLACE_REF_BASE',
  'GIT_PREFIX',
  'GIT_SHALLOW_FILE',
  'GIT_COMMON_DIR',
  // Not among the local variables that git lists. Set by a hook or a CI step, it names a tree-ish
  // (a commit or a tree) to read attributes from (git 2.41 and later), and outside a repository
  // git then refuses to run, which would read as a patch that does not apply.
  'GIT_ATTR_SOURCE',
] as const;

/** Entries that remove `LOCAL_GIT_VARIABLES` from an environment that a child process inherits. */
export function withoutLocalGit(): Record<(typeof LOCAL_GIT_VARIABLES)[number], undefined> {
  return Object.fromEntries(LOCAL_GIT_VARIABLES.map((name) => [name, undefined])) as Record<
    (typeof LOCAL_GIT_VARIABLES)[number],
    undefined
  >;
}
