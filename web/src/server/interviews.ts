import { and, asc, desc, eq, gte, inArray } from "drizzle-orm";
import { db } from "./db";
import { applications, documents, interviews, jobs, prepNotes, stories, type Interview } from "./db/schema";
import { logEvent, setStage, type Stage } from "./applications";
import { DEFAULT_VIEWER } from "./ingest/derive";
import { withCvDefaults } from "./lib/cv";
import {
  afterNoteChecks,
  checkInNote,
  claimDrill,
  likelyQuestions,
  localToInstant,
  storyChecks,
  storyFromLine,
  thankYouNote,
  type RoundInput,
  type Story,
} from "./lib/interview";
import { parseCvDocText } from "./lib/tailor";
import { getProfile } from "./matching";

/** Everything the prep page needs for one application. */
export async function prepFor(applicationId: number) {
  const [app] = await db.select().from(applications).where(eq(applications.id, applicationId));
  if (!app) return null;
  const [jobRows, rounds, notes, cvDocs, profile] = await Promise.all([
    app.jobId ? db.select().from(jobs).where(eq(jobs.id, app.jobId)) : Promise.resolve([]),
    db.select().from(interviews).where(eq(interviews.applicationId, applicationId)).orderBy(asc(interviews.startsAt), asc(interviews.id)),
    db.select().from(prepNotes).where(eq(prepNotes.applicationId, applicationId)),
    db.select().from(documents).where(and(eq(documents.applicationId, applicationId), eq(documents.kind, "cv"))),
    getProfile(),
  ]);
  const job = jobRows[0] ?? null;
  const company = job?.company ?? app.specCompany ?? "the company";
  const title = job?.title ?? app.specRole ?? "the role";
  const tz = profile?.data.timezone ?? DEFAULT_VIEWER.timezone;
  const questions = likelyQuestions({ company, title, text: job?.descriptionText ?? app.specSourceText ?? "", evidence: app.evidence, hasPostedPay: job?.salaryMin != null || job?.salaryMax != null });
  // Drill the CV they actually have: the approved version if there is one.
  const cvDoc = cvDocs[0] ?? null;
  const drill = cvDoc ? claimDrill(parseCvDocText(cvDoc.content), profile?.data.skills ?? []) : [];
  return { now: Date.now(), app, job, company, title, tz, rounds, notes: new Map(notes.map((n) => [n.key, n])), questions, drill, cvApproved: !!cvDoc?.approvedAt, aiPolicy: app.preflight?.aiPolicy ?? null, profile };
}

/** Adding a round moves the application to Interviewing (or Screening for a screen), unless it's further along. */
export async function addRound(applicationId: number, r: RoundInput, tz: string): Promise<{ id: number } | { error: string }> {
  const startsAt = r.date ? localToInstant(r.date, r.time, tz) : null;
  if (r.date && !startsAt) return { error: "That date or time isn't valid." };
  const [row] = await db
    .insert(interviews)
    .values({ applicationId, kind: r.kind, format: r.format, startsAt, minutes: r.minutes, theirTz: r.theirTz || null, who: r.who, decisionBy: r.decisionBy || null, hours: r.hours, paid: r.paid, notes: r.notes })
    .returning({ id: interviews.id });
  const [app] = await db.select({ stage: applications.stage }).from(applications).where(eq(applications.id, applicationId));
  const next: Stage = r.kind === "recruiter_screen" ? "screening" : "interviewing";
  const order = ["saved", "applied", "no_response", "screening", "interviewing"];
  if (app && order.includes(app.stage) && order.indexOf(app.stage) < order.indexOf(next)) await setStage(applicationId, next);
  await logEvent(applicationId, "interview", `Added a round: ${r.kind.replace(/_/g, " ")}${startsAt ? ` on ${startsAt.toISOString()}` : ""}`);
  return { id: row.id };
}

export async function getRound(id: number) {
  const [r] = await db.select().from(interviews).where(eq(interviews.id, id));
  return r ?? null;
}

export async function setRoundStatus(id: number, status: "scheduled" | "done" | "cancelled") {
  const r = await getRound(id);
  if (!r) return;
  await db.update(interviews).set({ status }).where(eq(interviews.id, id));
  await logEvent(r.applicationId, "interview", `Round ${status === "done" ? "done" : status === "cancelled" ? "cancelled" : "rescheduled"}`);
}

export async function deleteRound(id: number) {
  await db.delete(interviews).where(eq(interviews.id, id));
}

/** Thank-you or check-in draft for a round, written from the CV; you send it yourself. */
export async function draftAfter(id: number, which: "thankYou" | "checkIn") {
  const [r, profile] = await Promise.all([getRound(id), getProfile()]);
  if (!r || !profile?.cv) return;
  const prep = await prepFor(r.applicationId);
  if (!prep) return;
  const cv = withCvDefaults(profile.cv);
  const body = (which === "thankYou" ? thankYouNote : checkInNote)({ company: prep.company, title: prep.title, who: r.who || null, cv });
  await db.update(interviews).set(which === "thankYou" ? { thankYou: body } : { checkIn: body }).where(eq(interviews.id, id));
}

export async function saveAfter(id: number, which: "thankYou" | "checkIn", body: string) {
  await db.update(interviews).set(which === "thankYou" ? { thankYou: body.slice(0, 4000) } : { checkIn: body.slice(0, 4000) }).where(eq(interviews.id, id));
}

/** Checks for a thank-you or check-in, using the data the prep page already loaded. */
export function afterChecks(r: Interview, body: string, ctx: { profile: Awaited<ReturnType<typeof getProfile>>; company: string; title: string }) {
  if (!ctx.profile?.cv) return [];
  return afterNoteChecks(body, { ...withCvDefaults(ctx.profile.cv), text: ctx.profile.cv.text }, ctx.profile.data, [ctx.company, ctx.title, r.who]);
}

/** Upcoming rounds across all applications (for the tracker). */
export async function upcomingRounds() {
  return db
    .select({ id: interviews.id, applicationId: interviews.applicationId, startsAt: interviews.startsAt, kind: interviews.kind })
    .from(interviews)
    .where(and(eq(interviews.status, "scheduled"), gte(interviews.startsAt, new Date(Date.now() - 2 * 3600_000))))
    .orderBy(asc(interviews.startsAt));
}

// --- Your notes per question ----------------------------------------------------------

export async function savePrepNote(applicationId: number, key: string, o: { answer: string; storyId: number | null; confidence: number | null; practiced: boolean }) {
  const set = { answer: o.answer.slice(0, 4000), storyId: o.storyId, confidence: o.confidence, updatedAt: new Date(), ...(o.practiced ? { practicedAt: new Date() } : {}) };
  await db.insert(prepNotes).values({ applicationId, key: key.slice(0, 200), ...set }).onConflictDoUpdate({ target: [prepNotes.applicationId, prepNotes.key], set });
}

// --- Stories ----------------------------------------------------------------------------

/** Every CV bullet, grouped by role, then each project's lines: the only places a story can start from. */
export async function storySources() {
  const p = await getProfile();
  if (!p?.cv) return null;
  const cv = withCvDefaults(p.cv);
  return [
    ...cv.roles.map((r) => ({ role: [r.title, r.employer].filter(Boolean).join(" at "), lines: r.bullets })),
    ...cv.projects.map((pr) => ({ role: `Project: ${pr.name}`, lines: pr.lines })),
  ];
}

export async function listStories() {
  return db.select().from(stories).orderBy(desc(stories.updatedAt));
}

export async function startStory(line: string, role: string): Promise<{ id: number } | { error: string }> {
  const sources = await storySources();
  if (!sources) return { error: "Upload your CV on Profile first: stories start from its lines." };
  if (!sources.some((s) => s.role === role && s.lines.includes(line))) return { error: "Stories can only start from a line on your CV." };
  const p = (await getProfile())!;
  const s = storyFromLine(line, role);
  const flags = storyChecks(s, { ...withCvDefaults(p.cv!), text: p.cv!.text }, p.data);
  const [row] = await db.insert(stories).values({ ...s, flags }).returning({ id: stories.id });
  return { id: row.id };
}

export async function saveStory(id: number, s: Pick<Story, "title" | "situation" | "task" | "action" | "result">) {
  const [row] = await db.select().from(stories).where(eq(stories.id, id));
  const p = await getProfile();
  if (!row || !p?.cv) return;
  const next = { ...row, ...s };
  const flags = storyChecks(next, { ...withCvDefaults(p.cv), text: p.cv.text }, p.data);
  await db.update(stories).set({ ...s, flags, updatedAt: new Date() }).where(eq(stories.id, id));
}

export async function deleteStory(id: number) {
  await db.update(prepNotes).set({ storyId: null }).where(eq(prepNotes.storyId, id));
  await db.delete(stories).where(eq(stories.id, id));
}

export async function storiesByIds(ids: number[]) {
  return ids.length ? db.select().from(stories).where(inArray(stories.id, ids)) : [];
}
