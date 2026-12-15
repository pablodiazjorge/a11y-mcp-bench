// The name of the repository's owner, which the repository cites in its URLs and its license, and
// the patterns that find it where it gives away a machine: inside a path and in a terminal's
// prompt. repo-checks.ts looks for them with the other personal data.

/** The owner of a repository on GitHub, from its URL as `package.json` gives it, or none. */
export function repositoryOwner(url: string | undefined): string | undefined {
  return url === undefined ? undefined : /github\.com[/:]([^/]+)\//i.exec(url)?.[1];
}

/** Tells whether the local user account is the repository's owner, whatever the case. */
export function isRepositoryOwner(userName: string, owner: string | undefined): boolean {
  return userName.toLowerCase() === owner?.toLowerCase();
}

/** A name as plain text inside a regular expression, not as a pattern. */
export function escapeName(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The owner's name inside a path, wherever the path starts: after `home` and a separator, as in
 * `-I/home/<owner>` or `\\wsl.localhost\Ubuntu\home\<owner>`; after `Users` and a separator; and in
 * a shell's `~<owner>`. A separator is one or more slashes of either kind, as in a JSON string or
 * a doubled slash, or an encoded one. The repository cites the owner's name outside a path, in its
 * license and in its URLs, which include those of a GitHub or npm profile.
 */
export function ownerPathPattern(owner: string): RegExp {
  const separator = String.raw`(?:[\\/]+|%2F|%5C)+`;
  const before = String.raw`home${separator}|(?<!github\.com\/)Users${separator}|(?<!npmjs\.com\/)~`;
  return new RegExp(`(?:${before})${escapeName(owner)}(?![A-Za-z0-9_])`, 'i');
}

/**
 * The owner's name in a terminal's prompt, such as `<owner>@DESKTOP-AB12CD:~/repo$` or
 * `<owner>@HOST MINGW64 ~/repo`, which gives away the machine's name too. The host ends at a colon
 * or a space, so an address such as `<owner>@users.noreply.github.com` is not one.
 */
export function ownerPromptPattern(owner: string): RegExp {
  return new RegExp(`(?<![A-Za-z0-9_.+-])${escapeName(owner)}@(?=[A-Za-z0-9-]+[:\\s])`, 'i');
}
