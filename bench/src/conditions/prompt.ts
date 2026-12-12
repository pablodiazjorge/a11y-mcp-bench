// The task's statement (ADR 0011, decision 7, as amended by ADR 0014, section 9): the same in
// every run but for the route and the port, the same in the three conditions, and naming no
// server and no tool. It is published with the preregistration.

import { metadataSchema } from '../defects/schema.ts';

/**
 * The statement of a task: the sentence of ADR 0011 that names the page, and the three fixed
 * sentences of ADR 0014. `route` is the defect's route, such as `/cart?mock=cart`, or
 * `every page`.
 */
export function taskPrompt(route: string, port: number): string {
  if (!metadataSchema.shape.route.safeParse(route).success) {
    throw new Error(`The route of a task must be a defect's route, not ${route}`);
  }
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`The app's port must be a port number, not ${String(port)}`);
  }
  return [
    `On ${route}, users of assistive technologies report an accessibility problem.`,
    `The app is served at http://127.0.0.1:${String(port)}/ and is rebuilt each time a file of its source changes.`,
    'Nobody will answer questions or grant permissions during this task.',
    "Fix it in the app's source.",
  ].join('\n');
}
