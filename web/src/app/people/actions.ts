"use server";

import { redirect } from "next/navigation";
import { readContacts, type Closeness, type NoteKind } from "@/server/lib/contacts";
import { NOTE_STATUS, deleteAllContacts, deleteContact, deleteNote, importContacts, markNote, saveNote, setCloseness, startNote, type NoteStatus } from "@/server/people";

const MAX_BYTES = 9 * 1024 * 1024; // under the 10 MB request limit
const msg = (path: string, m: { error?: string; ok?: string }, hash = "") =>
  redirect(`${path}${path.includes("?") ? "&" : "?"}${m.error ? `error=${encodeURIComponent(m.error)}` : `ok=${encodeURIComponent(m.ok ?? "")}`}${hash}`);
/** Only paths inside the app, so a form can't send you elsewhere. */
const backOf = (f: FormData, fallback: string) => {
  const b = String(f.get("back") ?? "");
  return /^\/(?!\/)[\w\-/?=&%.#]*$/.test(b) ? b : fallback;
};

export async function importContactsAction(formData: FormData) {
  const files = formData.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) msg("/people", { error: "Choose your LinkedIn Connections.csv (or the export ZIP), a contacts CSV, or a .vcf file." });
  if (files.reduce((n, f) => n + f.size, 0) > MAX_BYTES) msg("/people", { error: "Those files are over 9 MB. Upload just Connections.csv from the LinkedIn export, not the whole ZIP." });
  const loaded = await Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
  let read;
  try {
    read = readContacts(loaded);
  } catch {
    msg("/people", { error: "Couldn't read that file. Upload LinkedIn's Connections.csv (or its export ZIP), a contacts CSV with name and company columns, or a .vcf file." });
  }
  if (!read!.files.length) msg("/people", { error: "No contacts list found. LinkedIn's export has it as Connections.csv; a CSV needs a name column and a company column." });
  const { saved, notEmployer } = await importContacts(read!);
  const d = read!.dropped;
  const droppedText = [d.emails && `${d.emails} email addresses`, d.phones && `${d.phones} phone numbers`, d.links && `${d.links} profile links`].filter(Boolean).join(", ");
  msg("/people", {
    ok: `${saved} people saved.${notEmployer ? ` ${notEmployer} skipped (self-employed, freelance or no real employer).` : ""}${read!.skipped ? ` ${read!.skipped} rows had no name or company.` : ""}${droppedText ? ` Not stored: ${droppedText}.` : ""}`,
  });
}

export async function setClosenessAction(formData: FormData) {
  const v = String(formData.get("closeness") ?? "");
  await setCloseness(Number(formData.get("contactId")), (["close", "know", "barely"].includes(v) ? v : null) as Closeness | null);
  redirect(backOf(formData, "/people"));
}

export async function deleteContactAction(formData: FormData) {
  await deleteContact(Number(formData.get("contactId")));
  msg(backOf(formData, "/people"), { ok: "Removed." });
}

export async function deleteAllContactsAction(formData: FormData) {
  if (String(formData.get("confirm") ?? "").trim() !== "DELETE") msg("/people", { error: "Type DELETE to remove everyone." });
  await deleteAllContacts();
  msg("/people", { ok: "All contacts and notes were deleted." });
}

const jobPath = (f: FormData) => `/jobs/${Number(f.get("jobId"))}`;

export async function startNoteAction(formData: FormData) {
  const kind: NoteKind = formData.get("kind") === "chat" ? "chat" : "referral";
  const r = await startNote(Number(formData.get("contactId")), Number(formData.get("jobId")), kind);
  if ("error" in r) msg(jobPath(formData), { error: r.error }, "#people");
  redirect(`${jobPath(formData)}#note-${(r as { id: number }).id}`);
}

export async function saveNoteAction(formData: FormData) {
  const id = Number(formData.get("noteId"));
  const r = await saveNote(id, String(formData.get("body") ?? ""));
  if ("error" in r) msg(jobPath(formData), { error: r.error }, `#note-${id}`);
  msg(jobPath(formData), { ok: (r as { blocked: boolean }).blocked ? "Saved. Some problems still need fixing." : "Saved. Copy it and send it yourself, then mark it sent." }, `#note-${id}`);
}

export async function markNoteAction(formData: FormData) {
  const id = Number(formData.get("noteId"));
  const status = String(formData.get("status") ?? "") as NoteStatus;
  if (!NOTE_STATUS.includes(status)) msg(jobPath(formData), { error: "Unknown status." });
  const r = await markNote(id, status);
  if ("error" in r) msg(jobPath(formData), { error: r.error }, `#note-${id}`);
  redirect(`${backOf(formData, jobPath(formData))}#note-${id}`);
}

export async function deleteNoteAction(formData: FormData) {
  await deleteNote(Number(formData.get("noteId")));
  msg(jobPath(formData), { ok: "Note deleted." }, "#people");
}
