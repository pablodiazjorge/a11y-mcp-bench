// Tests of how the runner resumes after it crashed during a run: it ends the agent that outlived
// it, keeps the events of an attempt that has no row, and removes the pending rows already written.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runFiles } from '../../src/agent/files.ts';
import { AGENT_PID, PENDING_ROW } from '../../src/runner/attempt.ts';
import { RUN_MARKER, setAside } from '../../src/runner/layout.ts';
import { localDayStart, runSession } from '../../src/runner/runner.ts';
import { planOf, session } from './session.ts';
import { appender, cleanUp, fakeAgent, harness, study, temporary } from './support.ts';

afterEach(cleanUp);

const noSleep = () => Promise.resolve();

describe('a resume after a crash during a run', () => {
  it("ends the agent's process tree, and keeps the events of the attempt before it runs again", async () => {
    const made = study();
    const plan = planOf(made.settings.seed);
    const folder = made.layout.attempt(plan[0]!.position, 1);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, RUN_MARKER), '');
    writeFileSync(join(folder, AGENT_PID), '4242\n');
    const files = runFiles(folder);
    writeFileSync(files.events, 'the events\n');
    writeFileSync(files.stderr, 'the errors\n');
    const { harness: tools, seen } = harness(fakeAgent());
    const written = appender();
    await runSession(made, tools, { append: written.append, sleep: noSleep }, plan, []);

    expect(seen.ended).toEqual([4242]);
    const kept = join(made.layout.orphans, basename(folder));
    expect(readFileSync(join(kept, 'events.jsonl'), 'utf8')).toBe('the events\n');
    expect(readFileSync(join(kept, 'stderr.txt'), 'utf8')).toBe('the errors\n');
    expect(seen.log.filter((line) => line.includes('4242') || line.includes(kept))).toHaveLength(2);
    // The attempt then runs again, in a new folder, and its new events are its own.
    expect(written.rows.some((row) => row.order.position === plan[0]!.position)).toBe(true);
    expect(readFileSync(files.events, 'utf8')).not.toBe('the events\n');
  });

  it('ends nothing when the process is not the agent of the attempt, and says so', async () => {
    const made = study();
    const plan = planOf(made.settings.seed);
    const folder = made.layout.attempt(plan[0]!.position, 1);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, RUN_MARKER), '');
    writeFileSync(join(folder, AGENT_PID), '4242\n');
    const asked: [number, string][] = [];
    const { harness: tools, seen } = harness(fakeAgent(), {
      isAgent: (pid, where) => {
        asked.push([pid, where]);
        return false;
      },
    });
    await runSession(made, tools, { append: appender().append, sleep: noSleep }, plan, []);
    expect(asked).toEqual([[4242, folder]]);
    expect(seen.ended).toEqual([]);
    expect(seen.log.some((line) => line.includes('is not the agent of this attempt'))).toBe(true);
    expect(existsSync(join(folder, AGENT_PID))).toBe(false);
  });

  it('goes on when the process cannot be ended, and removes its id all the same', async () => {
    const made = study();
    const plan = planOf(made.settings.seed);
    const folder = made.layout.attempt(plan[0]!.position, 1);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, RUN_MARKER), '');
    writeFileSync(join(folder, AGENT_PID), '4242\n');
    const { harness: tools, seen } = harness(fakeAgent(), {
      endAgent: () => {
        throw new Error('EPERM');
      },
    });
    const end = await runSession(
      made,
      tools,
      { append: appender().append, sleep: noSleep },
      plan,
      [],
    );
    expect(end.stopped).toBeNull();
    expect(seen.log.some((line) => line.includes('could not be ended: EPERM'))).toBe(true);
    expect(existsSync(join(folder, AGENT_PID))).toBe(false);
  });

  it("keeps the agent's process id only while it runs", async () => {
    const during: boolean[] = [];
    const { study: made, rows } = await session((request) => {
      request.onStart?.(77);
      during.push(existsSync(join(request.runDir, AGENT_PID)));
      return {};
    });
    expect(during.length).toBeGreaterThan(0);
    expect(during.every(Boolean)).toBe(true);
    for (const row of rows) {
      expect(
        existsSync(join(made.layout.attempt(row.order.position, row.attempt), AGENT_PID)),
      ).toBe(false);
    }
  });

  it('removes a pending row whose row the results already hold, and grades nothing again', async () => {
    const made = study();
    const plan = planOf(made.settings.seed);
    const first = harness(fakeAgent());
    const written = appender();
    await runSession(made, first.harness, { append: written.append, sleep: noSleep }, plan, []);
    const row = written.rows[0]!;
    const folder = made.layout.attempt(row.order.position, row.attempt);
    writeFileSync(join(folder, PENDING_ROW), JSON.stringify({ ...row, grade: null }));

    const again = harness(fakeAgent());
    const end = await runSession(
      made,
      again.harness,
      { append: appender().append, sleep: noSleep },
      plan,
      [...written.rows],
    );
    expect(end.stopped).toBeNull();
    expect(existsSync(join(folder, PENDING_ROW))).toBe(false);
    expect(again.seen.graded).toEqual([]);
    expect(again.seen.log.filter((line) => line.includes('orphans'))).toEqual([]);
  });

  it('sets aside the events of the same attempt twice without overwriting the first', () => {
    const outputs = temporary();
    const folder = join(outputs, 'runs', '0003-1');
    const orphans = join(outputs, 'orphans');
    const kept: string[] = [];
    for (const content of ['first', 'second']) {
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'events.jsonl'), content);
      kept.push(setAside(folder, [join(folder, 'events.jsonl'), join(folder, 'none')], orphans));
    }
    expect(kept).toEqual([join(orphans, '0003-1'), join(orphans, '0003-1-2')]);
    expect(kept.map((path) => readFileSync(join(path, 'events.jsonl'), 'utf8'))).toEqual([
      'first',
      'second',
    ]);
  });
});

describe('the day of the share of failures', () => {
  it("starts at midnight in the machine's time zone, not in UTC", () => {
    const zone = process.env.TZ;
    try {
      // 08:00 in UTC is 21:00 in Auckland, 13 hours ahead in December, and 00:00 in Los Angeles.
      const now = Date.parse('2026-12-10T08:00:00Z');
      process.env.TZ = 'Pacific/Auckland';
      expect(new Date(localDayStart(now)).toISOString()).toBe('2026-12-09T11:00:00.000Z');
      process.env.TZ = 'America/Los_Angeles';
      expect(new Date(localDayStart(now)).toISOString()).toBe('2026-12-10T08:00:00.000Z');
      expect(new Date(localDayStart(now - 1)).toISOString()).toBe('2026-12-09T08:00:00.000Z');
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });

  it('counts the attempts from the start of the day that the harness gives', async () => {
    const failing = () => ({ script: { init: null } });
    const pace = { settings: { dayMinimum: 1, dayShare: 0.5, sessionAttempts: 2 } };
    const byDay = await session(failing, {}, pace);
    expect(byDay.end.stopped).toMatch(/since the start of the day/);
    // A day that starts at each step counts no attempt, so the runner goes on to the end.
    const never = await session(failing, { dayStart: (now) => now }, pace);
    expect(never.end.stopped).toBeNull();
    expect(never.rows.length).toBeGreaterThan(byDay.rows.length);
  });
});
