"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/dal";
import { importAudioFromUrl } from "@/lib/audio-import";
import { errorMessage } from "@/lib/meta/graph";
import type { MediaDTO } from "@/lib/media";

/** Story series: downloads the sound of a YouTube (or other) link as an MP3 into the user's uploads. */
export async function importAudio(url: string): Promise<{ ok: true; media: MediaDTO } | { ok: false; error: string }> {
  const user = await requireUser();
  try {
    const media = await importAudioFromUrl(user.id, typeof url === "string" ? url : "");
    revalidatePath("/dashboard/video");
    return { ok: true, media };
  } catch (e) {
    return { ok: false, error: errorMessage(e).slice(0, 400) };
  }
}
