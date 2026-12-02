import { analyze, clipCount, cutClip, finishJob, prepareSource, transcribe } from "@/lib/clips/engine";

/**
 * Long video → short clips (Vercel Workflow DevKit). Each stage is a separate durable step, so a long job
 * survives restarts and a failed clip doesn't redo the download or transcription.
 */
export async function clipVideoWorkflow(jobId: string) {
  "use workflow";

  if (!(await prepareStep(jobId))) return { jobId, status: "FAILED" };
  if (!(await transcribeStep(jobId))) return { jobId, status: "FAILED" };
  if (!(await analyzeStep(jobId))) return { jobId, status: "FAILED" };
  const n = await countStep(jobId);
  for (let i = 0; i < n; i++) await cutStep(jobId, i);
  await finishStep(jobId);
  return { jobId, status: "DONE", clips: n };
}

async function prepareStep(jobId: string) {
  "use step";
  return prepareSource(jobId);
}
async function transcribeStep(jobId: string) {
  "use step";
  return transcribe(jobId);
}
async function analyzeStep(jobId: string) {
  "use step";
  return analyze(jobId);
}
async function countStep(jobId: string) {
  "use step";
  return clipCount(jobId);
}
async function cutStep(jobId: string, index: number) {
  "use step";
  return cutClip(jobId, index);
}
async function finishStep(jobId: string) {
  "use step";
  await finishJob(jobId);
}
// Each stage records its own failure on the job; retrying blindly would only repeat it.
prepareStep.maxRetries = 0;
transcribeStep.maxRetries = 0;
analyzeStep.maxRetries = 0;
cutStep.maxRetries = 0;
