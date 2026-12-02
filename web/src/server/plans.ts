import { and, desc, eq, gte, isNotNull, lt, sql } from "drizzle-orm";
import { db } from "./db";
import { applications, documents, outreach, weeklyPlans } from "./db/schema";
import { DEFAULT_VIEWER } from "./ingest/derive";
import { getProfile } from "./matching";
import { addDays, weekOf, weekRange, type Done, type PlanInput } from "./lib/weekPlan";

export async function planTimezone(): Promise<string> {
  return (await getProfile())?.data.timezone ?? DEFAULT_VIEWER.timezone;
}

export async function getPlan(week: string) {
  const [row] = await db.select().from(weeklyPlans).where(eq(weeklyPlans.week, week));
  return row ?? null;
}

export async function savePlan(week: string, plan: PlanInput) {
  await db
    .insert(weeklyPlans)
    .values({ week, plan })
    .onConflictDoUpdate({ target: weeklyPlans.week, set: { plan, updatedAt: new Date() } });
}

export async function saveReview(week: string, review: string) {
  await db.update(weeklyPlans).set({ review: review.trim().slice(0, 2000), updatedAt: new Date() }).where(eq(weeklyPlans.week, week));
}

export async function toggleBlock(week: string, index: number) {
  const row = await getPlan(week);
  if (!row || !row.plan.blocks[index]) return;
  const blocks = row.plan.blocks.map((b, i) => (i === index ? { ...b, done: !b.done } : b));
  await db.update(weeklyPlans).set({ plan: { ...row.plan, blocks }, updatedAt: new Date() }).where(eq(weeklyPlans.week, week));
}

/** What actually happened in a week: applications marked Applied (tailored = an approved CV here) and notes you sent. */
export async function doneIn(week: string, tz: string): Promise<Done> {
  const { start, end } = weekRange(week, tz);
  const inWeek = (col: typeof applications.appliedAt | typeof outreach.sentAt) => and(gte(col, start), lt(col, end));
  const approvedCv = sql<boolean>`exists (select 1 from ${documents} d where d.application_id = ${applications.id} and d.kind = 'cv' and d.approved_at is not null)`;
  const [[a], [o]] = await Promise.all([
    db.select({ applied: sql<number>`count(*)::int`, tailored: sql<number>`count(*) filter (where ${approvedCv})::int` }).from(applications).where(and(isNotNull(applications.appliedAt), inWeek(applications.appliedAt))),
    db.select({ n: sql<number>`count(*)::int` }).from(outreach).where(and(isNotNull(outreach.sentAt), inWeek(outreach.sentAt))),
  ]);
  return { applied: a.applied, appliedWithApprovedCv: a.tailored, notesSent: o.n };
}

/** The last few weeks, newest first, with or without a plan: a missed week is shown so it can be planned or reviewed late. */
export async function recentWeeks(tz: string, count = 6) {
  const current = weekOf(new Date(), tz);
  const weeks = Array.from({ length: count }, (_, i) => addDays(current, -7 * i));
  const rows = await db.select().from(weeklyPlans).where(gte(weeklyPlans.week, weeks.at(-1)!)).orderBy(desc(weeklyPlans.week));
  return Promise.all(weeks.map(async (w) => ({ week: w, plan: rows.find((r) => r.week === w) ?? null, done: await doneIn(w, tz) })));
}
