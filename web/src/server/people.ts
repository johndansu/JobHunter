import { and, asc, desc, eq, gte, inArray, ne, sql } from "drizzle-orm";
import { db } from "./db";
import { contacts, jobs, outreach, type Contact, type Outreach } from "./db/schema";
import { blocking } from "./lib/checks";
import { NOTES_PER_JOB, companyKey, draftNote, noteChecks, rankContacts, type Closeness, type ContactRead, type NoteKind } from "./lib/contacts";
import { withCvDefaults } from "./lib/cv";
import { getProfile } from "./matching";

/** Save imported contacts. Re-importing updates role and employer and keeps how well you know them. */
export async function importContacts(read: ContactRead): Promise<{ saved: number; notEmployer: number }> {
  let saved = 0;
  let notEmployer = 0;
  for (const c of read.contacts) {
    const key = companyKey(c.company);
    if (!key) {
      notEmployer++; // self-employed, "Stealth", "Freelance": no one to refer you
      continue;
    }
    await db
      .insert(contacts)
      .values({ name: c.name, nameKey: c.name.toLowerCase(), company: c.company, companyKey: key, position: c.position, connectedOn: c.connectedOn, source: c.source })
      .onConflictDoUpdate({ target: [contacts.nameKey, contacts.companyKey], set: { name: c.name, company: c.company, position: c.position, connectedOn: c.connectedOn, source: c.source } });
    saved++;
  }
  return { saved, notEmployer };
}

/** Live jobs per employer key, for "hiring now where you know someone". */
async function hiringByKey(): Promise<Map<string, { company: string; jobIds: number[] }>> {
  const rows = await db.select({ id: jobs.id, company: jobs.company }).from(jobs).where(and(eq(jobs.status, "live"), inArray(jobs.verdict, ["eligible", "region_match", "unclear"])));
  const out = new Map<string, { company: string; jobIds: number[] }>();
  for (const r of rows) {
    const k = companyKey(r.company);
    if (!k) continue;
    const e = out.get(k) ?? { company: r.company, jobIds: [] };
    e.jobIds.push(r.id);
    out.set(k, e);
  }
  return out;
}

export const PEOPLE_PAGE = 50;

export async function listContacts(o: { q?: string; hiring?: boolean; page?: number }) {
  const all = await db.select().from(contacts).orderBy(asc(contacts.company), asc(contacts.name));
  const hiring = await hiringByKey();
  const q = o.q?.trim().toLowerCase();
  let rows = all.map((c) => ({ ...c, hiring: hiring.get(c.companyKey)?.jobIds.length ?? 0 }));
  if (q) rows = rows.filter((c) => `${c.name} ${c.company} ${c.position}`.toLowerCase().includes(q));
  if (o.hiring) rows = rows.filter((c) => c.hiring > 0);
  const companiesHiring = [...new Set(all.map((c) => c.companyKey))]
    .filter((k) => hiring.has(k))
    .map((k) => ({ key: k, company: hiring.get(k)!.company, jobs: hiring.get(k)!.jobIds.length, people: all.filter((c) => c.companyKey === k).length, firstJob: hiring.get(k)!.jobIds[0] }))
    .sort((a, b) => b.jobs - a.jobs);
  const page = Math.max(1, o.page ?? 1);
  return { total: all.length, shown: rows.length, rows: rows.slice((page - 1) * PEOPLE_PAGE, page * PEOPLE_PAGE), page, pages: Math.max(1, Math.ceil(rows.length / PEOPLE_PAGE)), companiesHiring };
}

/** Employer keys where you know someone (for badges on job lists). */
export async function knownCompanyKeys(): Promise<Map<string, number>> {
  const rows = await db.select({ key: contacts.companyKey, n: sql<number>`count(*)::int` }).from(contacts).groupBy(contacts.companyKey);
  return new Map(rows.map((r) => [r.key, r.n]));
}

export async function setCloseness(id: number, c: Closeness | null) {
  await db.update(contacts).set({ closeness: c }).where(eq(contacts.id, id));
}

export async function deleteContact(id: number) {
  await db.delete(outreach).where(eq(outreach.contactId, id));
  await db.delete(contacts).where(eq(contacts.id, id));
}

export async function deleteAllContacts() {
  await db.transaction(async (tx) => {
    await tx.delete(outreach);
    await tx.delete(contacts);
  });
}

/** People you know at this job's employer, best first, with any notes already drafted for it. */
export async function peopleForJob(job: { id: number; company: string; category: string; title: string }) {
  const key = companyKey(job.company);
  if (!key) return { people: [], notes: [] as (Outreach & { contact: Contact })[], cap: NOTES_PER_JOB };
  const people = rankContacts(await db.select().from(contacts).where(eq(contacts.companyKey, key)), job);
  const notes = await db.select().from(outreach).innerJoin(contacts, eq(contacts.id, outreach.contactId)).where(eq(outreach.jobId, job.id)).orderBy(asc(outreach.createdAt));
  // A note about another job to the same person in the last 30 days: say so before asking again.
  const recent = people.length
    ? await db
        .select({ contactId: outreach.contactId, jobId: outreach.jobId, sentAt: outreach.sentAt, title: jobs.title })
        .from(outreach)
        .innerJoin(jobs, eq(jobs.id, outreach.jobId))
        .where(and(inArray(outreach.contactId, people.map((p) => p.id)), ne(outreach.jobId, job.id), gte(outreach.sentAt, new Date(Date.now() - 30 * 86_400_000))))
    : [];
  return {
    people: people.map((p) => ({ ...p, recentAsk: recent.find((r) => r.contactId === p.id) ?? null })),
    notes: notes.map((n) => ({ ...n.outreach, contact: n.contacts })),
    cap: NOTES_PER_JOB,
  };
}

async function noteContext(contactId: number, jobId: number) {
  const [p, [contact], [job]] = await Promise.all([getProfile(), db.select().from(contacts).where(eq(contacts.id, contactId)), db.select().from(jobs).where(eq(jobs.id, jobId))]);
  if (!contact || !job) return { error: "That person or job no longer exists." } as const;
  if (!p?.cv) return { error: "Upload your CV on Profile first: the note is written from it." } as const;
  const cv = { ...withCvDefaults(p.cv), text: p.cv.text };
  return { contact, job, cv, profile: p.data, jobRef: { company: job.company, title: job.title, url: job.applyUrl, text: job.descriptionText } } as const;
}

export async function startNote(contactId: number, jobId: number, kind: NoteKind): Promise<{ id: number } | { error: string }> {
  const ctx = await noteContext(contactId, jobId);
  if ("error" in ctx) return { error: ctx.error! };
  if (!ctx.contact.companyKey || ctx.contact.companyKey !== companyKey(ctx.job.company)) return { error: `${ctx.contact.name} doesn't work at ${ctx.job.company}.` };
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(outreach).where(eq(outreach.jobId, jobId));
  if (n >= NOTES_PER_JOB) return { error: `You already have ${NOTES_PER_JOB} notes for this job. Asking more people at one company for the same role tends to look like a campaign; wait to hear back first.` };
  const body = draftNote({ contact: ctx.contact, job: ctx.jobRef, cv: ctx.cv, kind });
  const flags = noteChecks({ body, cv: ctx.cv, profile: ctx.profile, contact: ctx.contact, job: ctx.jobRef });
  const [row] = await db.insert(outreach).values({ contactId, jobId, kind, body, flags }).onConflictDoNothing().returning({ id: outreach.id });
  if (!row) return { error: `There's already a note to ${ctx.contact.name} about this job.` };
  return { id: row.id };
}

export async function saveNote(id: number, body: string): Promise<{ ok: true; blocked: boolean } | { error: string }> {
  const [note] = await db.select().from(outreach).where(eq(outreach.id, id));
  if (!note) return { error: "That note no longer exists." };
  if (note.status !== "draft") return { error: "This note is marked as sent. Mark it as not sent if you want to change it." };
  const ctx = await noteContext(note.contactId, note.jobId);
  if ("error" in ctx) return { error: ctx.error! };
  const text = body.replace(/\r\n/g, "\n").trim().slice(0, 4000);
  const flags = noteChecks({ body: text, cv: ctx.cv, profile: ctx.profile, contact: ctx.contact, job: ctx.jobRef });
  await db.update(outreach).set({ body: text, flags, updatedAt: new Date() }).where(eq(outreach.id, id));
  return { ok: true, blocked: blocking(flags).length > 0 };
}

export const NOTE_STATUS = ["draft", "sent", "replied", "referred", "declined", "no_reply"] as const;
export type NoteStatus = (typeof NOTE_STATUS)[number];
export const NOTE_STATUS_LABEL: Record<NoteStatus, string> = {
  draft: "Draft",
  sent: "Sent by you",
  replied: "They replied",
  referred: "They referred you",
  declined: "They said no",
  no_reply: "No reply",
};

/** You send the note yourself; this only records what happened. A note with unresolved blocks can't be marked sent. */
export async function markNote(id: number, status: NoteStatus): Promise<{ ok: true } | { error: string }> {
  const [note] = await db.select().from(outreach).where(eq(outreach.id, id));
  if (!note) return { error: "That note no longer exists." };
  if (status === "sent" && note.status === "draft" && blocking(note.flags).length) return { error: "Fix the problems marked below before you send this note." };
  await db
    .update(outreach)
    .set({ status, updatedAt: new Date(), sentAt: status === "draft" ? null : (note.sentAt ?? new Date()) })
    .where(eq(outreach.id, id));
  return { ok: true };
}

export async function deleteNote(id: number) {
  await db.delete(outreach).where(eq(outreach.id, id));
}

/** Notes you've sent that haven't been answered, oldest first (for the People page). */
export async function openNotes() {
  return db
    .select({ id: outreach.id, status: outreach.status, sentAt: outreach.sentAt, jobId: outreach.jobId, title: jobs.title, company: jobs.company, name: contacts.name })
    .from(outreach)
    .innerJoin(contacts, eq(contacts.id, outreach.contactId))
    .innerJoin(jobs, eq(jobs.id, outreach.jobId))
    .where(inArray(outreach.status, ["draft", "sent"]))
    .orderBy(desc(outreach.status), asc(outreach.sentAt));
}
