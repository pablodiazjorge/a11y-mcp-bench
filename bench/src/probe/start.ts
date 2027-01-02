// The start of the probe before the pilot (ADR 0014, section 8), as `npm run study -- probe` runs
// it: it reads the credential and the study's settings as a run of the study does, makes the
// pilot's install, builds B and finds the servers, then runs the probe's sessions and writes its
// report in the probe's folder of the outputs, `report.md` and `result.json`. It neither checks nor
// writes the study's lock, and grades nothing.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ClaudeCodeBinary } from '../agent/binary.ts';
import type { Layout } from '../runner/layout.ts';
import {
  begin,
  ensureInstall,
  readCredential,
  refusing,
  sandboxOf,
  StartRefused,
  type StartTools,
} from '../runner/start.ts';
import { probeFolder, probeMode, probeResult, settingsSha256 } from './gate.ts';
import { probeReport, type ProbeReport } from './report.ts';
import { runProbe, type ProbeHarness } from './session.ts';

/** What the probe needs beyond the start of a study: its harness. */
export interface ProbeTools {
  readonly harness: (place: Layout, claudeCode: ClaudeCodeBinary) => ProbeHarness;
}

/** The tool contract of B, whose structured result names these keys. */
const CONTRACT = join('packages', 'wcag-evidence-mcp', 'tools.contract.json');

/** The keys that B's `audit_route` always returns, from its contract's output schema. */
export function contractKeys(root: string): string[] {
  const contract = JSON.parse(readFileSync(join(root, CONTRACT), 'utf8')) as {
    tools?: { name?: string; outputSchema?: { required?: unknown } }[];
  };
  const required = contract.tools?.find((tool) => tool.name === 'audit_route')?.outputSchema
    ?.required;
  if (!Array.isArray(required) || required.length === 0) {
    throw new Error(`${CONTRACT} gives no output of audit_route`);
  }
  return required.map(String);
}

/** Runs the probe of the study whose settings are in `settingsFile`, and writes its report. */
export async function startProbe(
  tools: StartTools,
  probeTools: ProbeTools,
  settingsFile: string,
  outputs: string,
  credentialFile: string,
): Promise<ProbeReport> {
  const credential = refusing('the credential cannot be read', () =>
    readCredential(credentialFile, tools, outputs),
  );
  const { settings, place } = begin(tools, settingsFile, outputs);
  await ensureInstall(tools, place, settings.mode);
  const inputs = refusing('the inputs of the study cannot be found', () => tools.lockInputs());
  const built = await tools.buildServer();
  if (!built.ok) throw new StartRefused(`B did not build:\n${built.output.slice(-2_000)}`);
  const info = refusing('the servers cannot start', () => tools.servers());
  const keys = refusing('the tool contract cannot be read', () => contractKeys(tools.root));
  const folder = probeFolder(place.outputs);
  mkdirSync(folder, { recursive: true });
  const wsl = tools.wsl();
  const outcome = await runProbe(
    {
      settings,
      root: tools.root,
      folder,
      credential,
      servers: { node: info.node, files: info.files, browser: inputs.browser },
      sandbox: sandboxOf(tools.platform, wsl),
      platform: tools.platform,
      wsl,
      contractKeys: keys,
    },
    probeTools.harness(place, inputs.claudeCode),
  );
  const report = probeReport(
    {
      study: settings.study,
      claudeCode: inputs.claudeCode.version,
      model: settings.model,
      effort: settings.effort,
      platform: tools.platform,
      mode: probeMode(tools.platform),
      head: tools.head(),
      settingsSha256: settingsSha256(readFileSync(join(tools.root, settingsFile))),
    },
    outcome.checks,
    outcome.excerpts,
    outcome.disk,
  );
  writeFileSync(join(folder, 'report.md'), report.markdown);
  writeFileSync(probeResult(place.outputs), `${JSON.stringify(report.json, null, 2)}\n`);
  tools.log(`the probe's report is in ${join(folder, 'report.md')}`);
  return report;
}
