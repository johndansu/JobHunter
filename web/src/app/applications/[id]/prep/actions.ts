"use server";

import { redirect } from "next/navigation";
import { addRound, deleteRound, draftAfter, getRound, saveAfter, savePrepNote, setRoundStatus } from "@/server/interviews";
import { roundFromForm } from "@/server/lib/interview";
import { DEFAULT_VIEWER } from "@/server/ingest/derive";
import { getProfile } from "@/server/matching";

const appId = (f: FormData) => Number(f.get("applicationId"));
const go = (id: number, m: { error?: string; ok?: string } = {}, hash = "") =>
  redirect(`/applications/${id}/prep${m.error ? `?error=${encodeURIComponent(m.error)}` : m.ok ? `?ok=${encodeURIComponent(m.ok)}` : ""}${hash}`);

export async function addRoundAction(formData: FormData) {
  const id = appId(formData);
  const r = roundFromForm(formData);
  if ("error" in r) go(id, { error: r.error }, "#add-round");
  const tz = (await getProfile())?.data.timezone ?? DEFAULT_VIEWER.timezone;
  const res = await addRound(id, r as Exclude<typeof r, { error: string }>, tz);
  if ("error" in res) go(id, { error: res.error }, "#add-round");
  go(id, { ok: "Round added. Download the calendar file to put it in your calendar." }, "#rounds");
}

/** The round must belong to the application in the form, so one page can't change another's rounds. */
async function roundOf(formData: FormData) {
  const r = await getRound(Number(formData.get("roundId")));
  if (!r || r.applicationId !== appId(formData)) go(appId(formData), { error: "That round no longer exists." }, "#rounds");
  return r!;
}

export async function roundStatusAction(formData: FormData) {
  const r = await roundOf(formData);
  const s = String(formData.get("status"));
  if (s === "scheduled" || s === "done" || s === "cancelled") await setRoundStatus(r.id, s);
  go(r.applicationId, {}, `#round-${r.id}`);
}

export async function deleteRoundAction(formData: FormData) {
  const r = await roundOf(formData);
  await deleteRound(r.id);
  go(r.applicationId, { ok: "Round deleted." }, "#rounds");
}

export async function draftAfterAction(formData: FormData) {
  const r = await roundOf(formData);
  const which = formData.get("which") === "checkIn" ? "checkIn" : "thankYou";
  await draftAfter(r.id, which);
  go(r.applicationId, {}, `#round-${r.id}`);
}

export async function saveAfterAction(formData: FormData) {
  const r = await roundOf(formData);
  const which = formData.get("which") === "checkIn" ? "checkIn" : "thankYou";
  await saveAfter(r.id, which, String(formData.get("body") ?? "").replace(/\r\n/g, "\n").trim());
  go(r.applicationId, { ok: "Saved. Copy it and send it yourself." }, `#round-${r.id}`);
}

export async function savePrepNoteAction(formData: FormData) {
  const id = appId(formData);
  const key = String(formData.get("key") ?? "");
  const conf = Number(formData.get("confidence"));
  const story = Number(formData.get("storyId"));
  await savePrepNote(id, key, {
    answer: String(formData.get("answer") ?? ""),
    storyId: story > 0 ? story : null,
    confidence: conf >= 1 && conf <= 3 ? conf : null,
    practiced: formData.get("practiced") === "on",
  });
  go(id, {}, `#q-${String(formData.get("anchor") ?? "")}`);
}
