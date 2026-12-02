import { sleep } from "workflow";
import { beginRun, endRun, runStepAt } from "@/lib/automation/engine";

/**
 * Runs one automation (Vercel Workflow DevKit). Steps execute in order; "Wait" steps sleep durably (no compute
 * while waiting, survives deploys). Each step's result is saved in the run log first, so a replay never repeats
 * a finished step (e.g. never publishes a post twice).
 */
export async function runAutomationWorkflow(runId: string) {
  "use workflow";

  const plan = await beginStep(runId);
  if (plan.count < 0) return { runId, status: "ALREADY_DONE" };
  for (let i = 0; i < plan.count; i++) {
    const r = await stepAt(runId, i);
    if (r.status === "delay") {
      await sleep(`${r.minutes}m`);
      continue;
    }
    if (r.status !== "ok") break;
  }
  await endStep(runId);
  return { runId, status: "DONE" };
}

async function beginStep(runId: string) {
  "use step";
  return beginRun(runId);
}

async function stepAt(runId: string, index: number) {
  "use step";
  return runStepAt(runId, index);
}
// Steps record their own failures in the run log; a blind retry could post or message twice.
stepAt.maxRetries = 0;

async function endStep(runId: string) {
  "use step";
  await endRun(runId);
}
