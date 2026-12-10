import { assembleVideo, planVideo, renderScene, sceneVisual, sceneVoice, videoSceneCount, videoTiming } from "@/lib/video/engine";
import { runMediaTool } from "@/lib/video/tools";
import { runSeries, runSeriesEdit } from "@/lib/video/series";
import { runReference } from "@/lib/video/reference";

/**
 * Video Studio (Vercel Workflow DevKit): plan → visuals per scene → voice per scene → timing + music →
 * render each scene → assemble. Each scene is its own step, so a slow video model never times out the whole job.
 */
export async function createVideoWorkflow(jobId: string) {
  "use workflow";

  if (!(await planStep(jobId))) return { jobId, status: "FAILED" };
  const n = await countStep(jobId);
  for (let i = 0; i < n; i++) await visualStep(jobId, i);
  for (let i = 0; i < n; i++) await voiceStep(jobId, i);
  if (!(await timingStep(jobId))) return { jobId, status: "FAILED" };
  for (let i = 0; i < n; i++) if (!(await sceneStep(jobId, i))) return { jobId, status: "FAILED" };
  await assembleStep(jobId);
  return { jobId, status: "DONE" };
}

/** Video editor and audio tools: a single render step. */
export async function mediaToolWorkflow(jobId: string) {
  "use workflow";
  await toolStep(jobId);
  return { jobId };
}

/** Story series: transcribe the long recording and split it into parts (or apply a prompt edit, then re-split). */
export async function storySeriesWorkflow(jobId: string, mode: "split" | "edit") {
  "use workflow";
  await seriesStep(jobId, mode);
  return { jobId };
}

/** Template from a reference video: measure, sample frames, vision analysis, save theme + template. */
export async function referenceTemplateWorkflow(jobId: string) {
  "use workflow";
  await referenceStep(jobId);
  return { jobId };
}

async function referenceStep(jobId: string) {
  "use step";
  return runReference(jobId);
}

async function seriesStep(jobId: string, mode: "split" | "edit") {
  "use step";
  return mode === "edit" ? runSeriesEdit(jobId) : runSeries(jobId);
}

async function planStep(jobId: string) {
  "use step";
  return planVideo(jobId);
}
async function countStep(jobId: string) {
  "use step";
  return videoSceneCount(jobId);
}
async function visualStep(jobId: string, i: number) {
  "use step";
  return sceneVisual(jobId, i);
}
async function voiceStep(jobId: string, i: number) {
  "use step";
  return sceneVoice(jobId, i);
}
async function timingStep(jobId: string) {
  "use step";
  return videoTiming(jobId);
}
async function sceneStep(jobId: string, i: number) {
  "use step";
  return renderScene(jobId, i);
}
async function assembleStep(jobId: string) {
  "use step";
  return assembleVideo(jobId);
}
async function toolStep(jobId: string) {
  "use step";
  return runMediaTool(jobId);
}
// Stages record their own failures; a blind retry would only repeat paid API calls.
planStep.maxRetries = 0;
visualStep.maxRetries = 0;
voiceStep.maxRetries = 0;
timingStep.maxRetries = 0;
sceneStep.maxRetries = 0;
assembleStep.maxRetries = 0;
toolStep.maxRetries = 0;
seriesStep.maxRetries = 0;
referenceStep.maxRetries = 0;
