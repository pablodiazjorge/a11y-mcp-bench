// The settings file of a study or a pilot, `bench/study/<study>.json`: what the preregistration
// fixes for its runs, committed and frozen by the lock (ADR 0016, decision 1), and, for a study,
// the options of its report (ADR 0017, decision 12). The runner reads nothing of the kind from its
// command line, so that two starts of one study cannot differ, and the report reads its options
// from the same file.

import { readFileSync } from 'node:fs';
import * as z from 'zod';
import { STRATA } from '../defects/schema.ts';
import { OTHER_MODEL } from '../report/outcomes.ts';
import { EFFORTS, MODEL_ID, MODES } from '../runs/record.ts';

const positive = z.int().min(1);

/** The settings of a study or a pilot. */
export const studySettingsSchema = z
  .strictObject({
    /** The version of this format. */
    format: z.literal(1),
    /** The name of the study or the pilot, as its rows hold it, such as `study-1`. */
    study: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'lowercase words joined by hyphens'),
    mode: z.enum(MODES),
    /** The seed of the shuffled order of the runs (ADR 0002, rule 2). */
    seed: z.int().nonnegative(),
    /** How many times each task runs under each condition. */
    repetitions: positive,
    /** The model's full id, never an alias (ADR 0014, section 4). */
    model: z.string().regex(MODEL_ID, 'a full model id, such as `claude-sonnet-5-5`'),
    effort: z.enum(EFFORTS),
    /** The caps of a run (ADR 0014, section 5): its wall time, in ms, and its cost, in USD. */
    timeoutMs: positive,
    maxBudgetUsd: z.number().positive(),
    /** The time limit of each step of grading, in ms (ADR 0015, section 1). */
    gradingStepMs: positive,
    /** Attempts of one run that may end as a session that failed: 1 and 2 repeats (ADR 0015). */
    sessionAttempts: positive,
    /** Gradings of one attempt that may fail before the runner stops for the author. */
    gradingAttempts: positive,
    /** Failures before the agent in a row, on one run, after which the runner stops. */
    beforeAgentInARow: positive,
    /** The share of a day's attempts that may fail as kind 1 or 2 (ADR 0015, section 2). */
    dayShare: z.number().gt(0).lt(1),
    /** How many attempts the day needs before its share counts. */
    dayMinimum: positive,
    /**
     * How long to wait at the usage limit, in ms, when no report of the run says when it renews
     * (ADR 0015, kind 3).
     */
    usageWaitMs: positive,
    /**
     * The strata whose tasks enter the paired analyses of the study's report, each once
     * (ADR 0017: axe-core, keyboard and focus, and Angular context). The controls never do: they
     * are checked apart (ADR 0011, decision 2).
     */
    pairedStrata: z
      .array(z.enum(STRATA).exclude(['control']))
      .min(1)
      .refine((strata) => new Set(strata).size === strata.length, 'each stratum once')
      .optional(),
    /** Whether a run that another model answered counts in the report (ADR 0017, decision 6). */
    otherModel: z.enum(OTHER_MODEL).optional(),
  })
  .refine(({ study, mode }) => mode === 'study' || study.startsWith('pilot'), {
    path: ['study'],
    message: "a pilot's name starts with `pilot`, so that its rows never pass for a study's",
  })
  .refine(({ mode, pairedStrata }) => (mode === 'study') === (pairedStrata !== undefined), {
    path: ['pairedStrata'],
    message: "a study's settings give the options of its report, and a pilot's give none",
  })
  .refine(({ mode, otherModel }) => (mode === 'study') === (otherModel !== undefined), {
    path: ['otherModel'],
    message: "a study's settings give the options of its report, and a pilot's give none",
  });

export type StudySettings = z.infer<typeof studySettingsSchema>;

/** The settings in the file at `path`; throws, naming each problem, when they are not valid. */
export function readStudySettings(path: string): StudySettings {
  const parsed = studySettingsSchema.safeParse(JSON.parse(readFileSync(path, 'utf8')));
  if (!parsed.success) {
    const problems = parsed.error.issues.map(
      (issue) => `${issue.path.join('.') || 'the settings'}: ${issue.message}`,
    );
    throw new Error(`${path} is not a settings file: ${problems.join('; ')}`);
  }
  return parsed.data;
}
