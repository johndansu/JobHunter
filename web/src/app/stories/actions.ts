"use server";

import { redirect } from "next/navigation";
import { deleteStory, saveStory, startStory } from "@/server/interviews";

const go = (m: { error?: string; ok?: string } = {}, hash = "") =>
  redirect(`/stories${m.error ? `?error=${encodeURIComponent(m.error)}` : m.ok ? `?ok=${encodeURIComponent(m.ok)}` : ""}${hash}`);

export async function startStoryAction(formData: FormData) {
  const r = await startStory(String(formData.get("line") ?? ""), String(formData.get("role") ?? ""));
  if ("error" in r) go({ error: r.error });
  go({}, `#story-${(r as { id: number }).id}`);
}

export async function saveStoryAction(formData: FormData) {
  const id = Number(formData.get("storyId"));
  const s = (k: string) => String(formData.get(k) ?? "").replace(/\r\n/g, "\n").trim().slice(0, 3000);
  await saveStory(id, { title: s("title").slice(0, 120) || "Untitled story", situation: s("situation"), task: s("task"), action: s("action"), result: s("result") });
  go({ ok: "Saved. Checks ran again." }, `#story-${id}`);
}

export async function deleteStoryAction(formData: FormData) {
  await deleteStory(Number(formData.get("storyId")));
  go({ ok: "Story deleted." });
}
