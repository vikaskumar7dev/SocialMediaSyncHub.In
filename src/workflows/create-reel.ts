import { reelImage, reelRender, reelScript, reelVoice, sceneCount } from "@/lib/creative/engine";

/**
 * AI reel (Vercel Workflow DevKit): script → one image per scene → voiceover per scene → render.
 * Each scene's image and voice is its own step, so a slow image model never times out the whole job.
 */
export async function createReelWorkflow(jobId: string) {
  "use workflow";

  if (!(await scriptStep(jobId))) return { jobId, status: "FAILED" };
  const n = await countStep(jobId);
  for (let i = 0; i < n; i++) await imageStep(jobId, i);
  for (let i = 0; i < n; i++) await voiceStep(jobId, i);
  await renderStep(jobId);
  return { jobId, status: "DONE" };
}

async function scriptStep(jobId: string) {
  "use step";
  return reelScript(jobId);
}
async function countStep(jobId: string) {
  "use step";
  return sceneCount(jobId);
}
async function imageStep(jobId: string, i: number) {
  "use step";
  return reelImage(jobId, i);
}
async function voiceStep(jobId: string, i: number) {
  "use step";
  return reelVoice(jobId, i);
}
async function renderStep(jobId: string) {
  "use step";
  return reelRender(jobId);
}
// Stages record their own failures; a blind retry would only repeat paid API calls.
scriptStep.maxRetries = 0;
imageStep.maxRetries = 0;
voiceStep.maxRetries = 0;
renderStep.maxRetries = 0;
