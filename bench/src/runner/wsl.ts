// WSL2 and the Windows it reaches (ADR 0018, section 3): whether the harness runs in WSL2, the
// Windows drives that it mounts and every mount point under `/mnt`, read from the mount table, so
// that the agent's sandbox denies them, and its search path loses Windows's folders. WSL2 mounts a
// drive with DrvFs: the file system `9p` with the option `aname=drvfs`, as
// `C:\134 /mnt/c 9p rw,aname=drvfs;path=C:\;…`, or, in older versions, `drvfs` itself.

/** What WSL2 mounts that leads to Windows. */
export interface WslMounts {
  /** The mount points of Windows's drives, wherever WSL2 mounts them. */
  readonly drives: readonly string[];
  /** Every mount point under `/mnt`, of any type. */
  readonly underMnt: readonly string[];
}

/** What tells WSL2 from another Linux. */
export interface WslSigns {
  /** The release of the kernel, which names Microsoft in WSL2 (`6.6.87.1-microsoft-standard-WSL2`). */
  readonly kernelRelease: string;
  /** The entries of `/proc/sys/fs/binfmt_misc`, where WSL registers its interop with Windows. */
  readonly binfmt: readonly string[];
  /** What the mount table holds of Windows. */
  readonly mounts: WslMounts;
}

/**
 * Whether the machine is WSL2: its kernel names Microsoft, Windows's interop is registered under
 * any name that starts with `WSLInterop`, such as `WSLInterop-late`, or a Windows drive is mounted.
 */
export const isWsl = ({ kernelRelease, binfmt, mounts }: WslSigns): boolean =>
  /microsoft|wsl/i.test(kernelRelease) ||
  binfmt.some((entry) => entry.startsWith('WSLInterop')) ||
  mounts.drives.length > 0;

/** Whether a mount of `type` with `options` is a DrvFs mount, a Windows drive. */
const isDrvFs = (type: string, options: string): boolean =>
  type === 'drvfs' || (type === '9p' && /(?:^|[,;])aname=drvfs(?=[,;]|$)/.test(options));

/** A field of the mount table, where a space, a tab or a backslash is written in octal. */
const unescape = (field: string): string =>
  field.replace(/\\([0-7]{3})/g, (_, code: string) => String.fromCharCode(parseInt(code, 8)));

/** The drives and the mounts under `/mnt` in `table`, the text of `/proc/mounts`. */
export function wslMounts(table: string): WslMounts {
  const drives = new Set<string>();
  const underMnt = new Set<string>();
  for (const line of table.split('\n')) {
    const [, point, type, options = ''] = line.split(' ');
    if (point === undefined || type === undefined) continue;
    const at = unescape(point);
    if (isDrvFs(type, options)) drives.add(at);
    if (at.startsWith('/mnt/')) underMnt.add(at);
  }
  return { drives: [...drives].sort(), underMnt: [...underMnt].sort() };
}

/** Whether `folder` is `root` or lies under it. */
export const isUnder = (folder: string, root: string): boolean =>
  folder === root || folder.startsWith(root === '/' ? '/' : `${root}/`);
