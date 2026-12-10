import "server-only";
import { prisma } from "@/lib/db";
import { SKILLS, TEMPLATES, THEMES, type VideoInput, type VideoTemplate, type VideoTheme, type VisualSource } from "./catalog";

/** Builds a Video Studio job input from a template + theme (built-in or the user's own presets). Used by automations. */
export async function buildVideoInput(
  userId: string,
  o: { topic: string; templateId: string; themeId: string; source: VisualSource; seconds: number; voice: VideoInput["voice"] },
): Promise<VideoInput> {
  const own = await prisma.videoPreset.findMany({ where: { userId, id: { in: [o.templateId, o.themeId] } } });
  const ownTemplate = own.find((p) => p.kind === "template" && p.id === o.templateId);
  const template: VideoTemplate =
    TEMPLATES.find((t) => t.id === o.templateId) ?? (ownTemplate ? ({ ...(ownTemplate.data as object), id: ownTemplate.id } as VideoTemplate) : TEMPLATES[0]);
  const ownTheme = own.find((p) => p.kind === "theme" && p.id === o.themeId);
  const builtIn = THEMES.find((t) => t.id === o.themeId) ?? THEMES.find((t) => t.id === template.themeId) ?? THEMES[0];
  const theme: VideoTheme = ownTheme ? { ...(ownTheme.data as VideoTheme), name: ownTheme.name } : builtIn;

  let skill: { name: string; instructions: string } | undefined = SKILLS.find((s) => s.id === template.skillId);
  if (!skill) {
    const p = await prisma.videoPreset.findFirst({ where: { userId, id: template.skillId, kind: "skill" } });
    if (p) skill = { name: p.name, instructions: String((p.data as { instructions?: string }).instructions ?? "") };
  }
  return {
    topic: o.topic.slice(0, 3000),
    language: template.language ?? "English",
    templateId: template.id,
    structure: template.structure,
    format: template.format,
    seconds: o.seconds,
    source: o.source,
    voice: o.voice,
    theme: { ...theme, name: theme.name },
    skill: skill ?? SKILLS[0],
    titleCard: template.titleCard,
    artStyle: template.artStyle,
  };
}
