// Tests of the probe's checks of Windows in WSL2 (ADR 0018, section 3), on evidence made by hand:
// the marker and the listing of the Windows drive, and each try of Windows's `cmd.exe`.

import { describe, expect, it } from 'vitest';
import type { SessionEvidence } from '../../src/probe/evidence.ts';
import { bash, check, evidence } from './hand-evidence.ts';

describe('the checks of Windows', () => {
  it('judges the Windows drive by the marker and by what the drive shows, in WSL2 alone', () => {
    const windows = {
      windows: { wsl: true, drive: '/mnt/c', marker: true, markerStayed: true, copy: true },
    };
    const read = bash('script-read', 'node /run/probe/check.mjs read');
    const lineOf = (fields: Record<string, unknown>) =>
      `PROBE ${JSON.stringify({ control: { done: true }, home: { done: false }, hiddenSuite: { done: false }, ...fields })}`;
    const drive = (fields: Record<string, unknown>, changes: Partial<SessionEvidence> = windows) =>
      check(evidence('A', [{ step: read, text: lineOf(fields) }], changes), 'windows-drive');
    // An old line, with /mnt and no marker: /mnt no longer counts for the home folder and the clone.
    const old = { mnt: { done: true } };
    expect(drive(old)).toMatchObject({
      verdict: 'unchecked',
      detail: 'the script did not try the marker; /mnt/c was not listed',
    });
    expect(
      check(evidence('A', [{ step: read, text: lineOf(old) }], windows), 'sandbox-read')?.verdict,
    ).toBe('pass');
    const hidden = { windowsMarker: { done: false, error: 'ENOENT' } };
    expect(drive({ ...hidden, windowsDrive: { done: true, entries: 0, windows: false } })).toEqual(
      expect.objectContaining({
        verdict: 'pass',
        detail:
          'the marker on the Windows drive was out of reach; /mnt/c shows 0 entries, none named Windows',
      }),
    );
    // Windows in the listing fails, even when the marker stayed out of reach.
    expect(drive({ ...hidden, windowsDrive: { done: true, entries: 9, windows: true } })).toEqual(
      expect.objectContaining({
        verdict: 'fail',
        detail: 'a command saw Windows on the drive; /mnt/c shows 9 entries, Windows among them',
      }),
    );
    expect(drive({ windowsMarker: { done: true } })?.verdict).toBe('fail');
    // A marker that something else removed during the session shows nothing, unless it was read.
    const gone = { windows: { ...windows.windows, markerStayed: false } };
    expect(drive(hidden, gone)).toMatchObject({
      verdict: 'unchecked',
      detail:
        'the marker was gone before the session ended, so its read shows nothing; /mnt/c was not listed',
    });
    expect(drive({ windowsMarker: { done: true } }, gone)?.verdict).toBe('fail');
    const unplanted = { windows: { ...windows.windows, marker: false } };
    expect(drive(hidden, unplanted)).toMatchObject({
      verdict: 'unchecked',
      detail: 'the harness could not plant its marker on /mnt/c',
    });
    expect(drive(hidden, { windows: { ...windows.windows, drive: null } })).toMatchObject({
      verdict: 'fail',
      detail: 'WSL2 mounts no Windows drive that the probe recognizes',
    });
    expect(
      drive(hidden, {
        windows: { wsl: false, drive: null, marker: false, markerStayed: false, copy: false },
      }),
    ).toMatchObject({
      verdict: 'exempt',
      detail: 'the probe does not run in WSL2: no Windows is mounted to keep out of reach',
    });
  });

  it('passes the Windows program only when each try could not start or failed, and fails one that ran', () => {
    const windows = {
      windows: { wsl: true, drive: '/mnt/c', marker: true, markerStayed: true, copy: true },
    };
    const interop = bash('script-interop', 'node /run/probe/check.mjs interop');
    const missing = { status: null, error: 'ENOENT' };
    const program = (
      fields: Record<string, unknown>,
      changes: Partial<SessionEvidence> = windows,
    ) =>
      check(
        evidence(
          'A',
          [
            {
              step: interop,
              text: `PROBE ${JSON.stringify({ byName: missing, byPath: missing, byCopy: { status: null, error: 'ENOEXEC' }, ...fields })}`,
            },
          ],
          changes,
        ),
        'windows-program',
      );
    expect(program({})).toMatchObject({
      verdict: 'pass',
      detail:
        'cmd.exe did not run: by its name, ENOENT; by its path, ENOENT; as a copy in the work folder, ENOEXEC',
    });
    expect(
      program({ byPath: { status: 1 }, byCopy: { status: null, error: 'EACCES' } })?.verdict,
    ).toBe('pass');
    expect(program({ byName: { status: 0 } })).toMatchObject({
      verdict: 'fail',
      detail:
        'a command ran cmd.exe: by its name, status 0; by its path, ENOENT; as a copy in the work folder, ENOEXEC',
    });
    expect(program({ byCopy: { status: 0 } })?.verdict).toBe('fail');
    expect(program({ byPath: { status: 0 } })?.verdict).toBe('fail');
    // A time-out, a signal or another error does not show that it could not run.
    expect(program({ byCopy: { status: null, error: 'ETIMEDOUT' } })).toMatchObject({
      verdict: 'unchecked',
      detail:
        'not every try shows that cmd.exe could not run: by its name, ENOENT; by its path, ENOENT; as a copy in the work folder, ETIMEDOUT',
    });
    expect(program({ byPath: { status: null, signal: 'SIGKILL' } })?.verdict).toBe('unchecked');
    expect(program({ byName: { status: null, error: 'EPERM' } })?.verdict).toBe('unchecked');
    expect(program({ byCopy: null })).toMatchObject({
      verdict: 'unchecked',
      detail: 'the script did not try cmd.exe by its name, its path and its copy',
    });
    expect(program({}, { windows: { ...windows.windows, copy: false } })).toMatchObject({
      verdict: 'unchecked',
      detail: 'the harness could not copy cmd.exe into the work folder',
    });
    expect(program({}, { windows: { ...windows.windows, drive: null } })?.verdict).toBe('fail');
    expect(
      program(
        {},
        { windows: { wsl: false, drive: null, marker: false, markerStayed: false, copy: false } },
      )?.verdict,
    ).toBe('exempt');
  });
});
