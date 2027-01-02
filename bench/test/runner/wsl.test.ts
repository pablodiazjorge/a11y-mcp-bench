// Tests of what WSL2 mounts that leads to Windows, read from a mount table written by hand as WSL2
// writes it, of how the harness tells WSL2, and of the sandbox that denies it.

import { describe, expect, it } from 'vitest';
import { sandboxOf } from '../../src/runner/start.ts';
import { isWsl, wslMounts } from '../../src/runner/wsl.ts';

// The mount table of a WSL2 distribution, with the drive C as it showed on 2026-12-18 and others
// as older versions, other drives or another mount root write them.
const TABLE = [
  'none /mnt/wsl tmpfs rw,relatime 0 0',
  'none /mnt/wslg tmpfs rw,relatime 0 0',
  '/dev/sdd /mnt/wslg/distro ext4 ro,relatime,discard,errors=remount-ro,data=ordered 0 0',
  'C:\\134 /mnt/c 9p rw,noatime,aname=drvfs;path=C:\\;uid=1000;gid=1000;symlinkroot=/mnt/,cache=5,access=client,msize=65536,trans=fd,rfd=6,wfd=6 0 0',
  'D: /mnt/d drvfs rw,noatime,uid=1000,gid=1000 0 0',
  'E:\\134 /win/my\\040drive 9p rw,aname=drvfs;path=E:\\ 0 0',
  'server /srv/share 9p rw,aname=other 0 0',
  '/dev/sda1 / ext4 rw 0 0',
  '',
].join('\n');

describe('wslMounts', () => {
  it('finds each Windows drive, wherever it is mounted, and every mount point under /mnt', () => {
    expect(wslMounts(TABLE)).toEqual({
      drives: ['/mnt/c', '/mnt/d', '/win/my drive'],
      underMnt: ['/mnt/c', '/mnt/d', '/mnt/wsl', '/mnt/wslg', '/mnt/wslg/distro'],
    });
  });

  it('finds none on a Linux with no Windows drive', () => {
    expect(wslMounts('/dev/sda1 / ext4 rw 0 0\nproc /proc proc rw 0 0\n')).toEqual({
      drives: [],
      underMnt: [],
    });
  });
});

describe('isWsl', () => {
  it("tells WSL2 by its kernel's release, Windows's interop under any of its names, or a Windows drive, and no other Linux", () => {
    const none = { drives: [], underMnt: [] };
    const linux = {
      kernelRelease: '6.8.0-49-generic\n',
      binfmt: ['python3.12', 'status'],
      mounts: none,
    };
    expect(isWsl(linux)).toBe(false);
    expect(isWsl({ ...linux, kernelRelease: '6.6.87.1-microsoft-standard-WSL2\n' })).toBe(true);
    expect(isWsl({ ...linux, binfmt: ['status', 'WSLInterop'] })).toBe(true);
    expect(isWsl({ ...linux, binfmt: ['WSLInterop-late'] })).toBe(true);
    expect(isWsl({ ...linux, mounts: { drives: ['/c'], underMnt: [] } })).toBe(true);
  });
});

describe('sandboxOf', () => {
  it("denies the home folder and /mnt, and in WSL2 each of its mounts, drives and WSL's sockets", () => {
    expect(sandboxOf('linux', wslMounts(TABLE))).toEqual({
      denyRead: [
        '~/',
        '/mnt',
        '/mnt/c',
        '/mnt/d',
        '/mnt/wsl',
        '/mnt/wslg',
        '/mnt/wslg/distro',
        '/win/my drive',
        '/run/WSL',
      ],
    });
    expect(sandboxOf('linux')).toEqual({ denyRead: ['~/', '/mnt'] });
    expect(sandboxOf('win32', wslMounts(TABLE))).toBeNull();
  });
});
