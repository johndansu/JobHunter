/**
 * Weekly plan coach (AFT-11). The candidate writes down what, when and where
 * they'll search each week. Writing the plan is what helped in the Johannesburg
 * trial (job offers +26%); reminders alone did nothing. So: no streaks, no
 * nagging, progress counts what was done this week, and a missed week can be
 * planned or reviewed late.
 */

export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
export type Block = { day: number; time: string; what: string; done: boolean };
export type PlanInput = { applications: number; notes: number; blocks: Block[]; where: string[]; focus: string };

/** Up to this many tailored applications a week; more usually means less care each (MAIL-10). */
export const TARGET_MAX = 25;
export const SUGGESTED = { applications: 10, notes: 3 };

/** Offset of `tz` from UTC in minutes at `at`. */
export function tzOffsetMinutes(at: Date, tz: string): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - (at.getTime() - at.getMilliseconds())) / 60000);
}

/** "YYYY-MM-DD" of the Monday that starts the week containing `at`, in the candidate's time zone. */
export function weekOf(at: Date, tz: string): string {
  const local = new Date(at.getTime() + tzOffsetMinutes(at, tz) * 60000);
  const dow = (local.getUTCDay() + 6) % 7; // Monday = 0
  local.setUTCDate(local.getUTCDate() - dow);
  return local.toISOString().slice(0, 10);
}

export const addDays = (week: string, n: number) => {
  const d = new Date(`${week}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** The instants a week starts and ends, in the candidate's time zone. */
export function weekRange(week: string, tz: string): { start: Date; end: Date } {
  const at = (day: string) => {
    const guess = Date.parse(`${day}T00:00:00Z`);
    return new Date(guess - tzOffsetMinutes(new Date(guess), tz) * 60000);
  };
  return { start: at(week), end: at(addDays(week, 7)) };
}

export const isWeek = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).getUTCDay() === 1;

/** "24–30 Nov" */
export function weekLabel(week: string): string {
  const f = (d: string, month: boolean) => new Intl.DateTimeFormat("en-GB", { day: "numeric", ...(month ? { month: "short" } : {}), timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
  const end = addDays(week, 6);
  return week.slice(5, 7) === end.slice(5, 7) ? `${f(week, false)}–${f(end, true)}` : `${f(week, true)} – ${f(end, true)}`;
}

/** Read the plan form. Returns the plan or what to fix. */
export function planFromForm(f: FormData): PlanInput | { error: string } {
  const n = (k: string, max: number) => Math.max(0, Math.min(max, Math.round(Number(f.get(k)) || 0)));
  const blocks: Block[] = [];
  for (let i = 0; i < 12; i++) {
    const what = String(f.get(`what${i}`) ?? "").trim().slice(0, 200);
    const time = String(f.get(`time${i}`) ?? "").trim().slice(0, 40);
    if (!what && !time) continue;
    const day = Number(f.get(`day${i}`));
    if (!what) return { error: `Say what you'll do in time slot ${i + 1}.` };
    if (!time) return { error: `Give a time for "${what}".` };
    blocks.push({ day: day >= 0 && day <= 6 ? day : 0, time, what, done: f.get(`done${i}`) === "on" });
  }
  const plan = {
    applications: n("applications", 60),
    notes: n("notes", 30),
    blocks: blocks.sort((a, b) => a.day - b.day),
    where: f.getAll("where").map(String).filter(Boolean).slice(0, 12),
    focus: String(f.get("focus") ?? "").trim().slice(0, 500),
  };
  if (!plan.blocks.length) return { error: "Add at least one time slot: when and where you'll search is the part of a plan that makes it happen." };
  return plan;
}

export type Done = { applied: number; appliedWithApprovedCv: number; notesSent: number };

export type Progress = {
  applications: { done: number; target: number; unchecked: number };
  notes: { done: number; target: number };
  blocks: { done: number; total: number };
  /** Plain sentences, never a score or streak. */
  lines: string[];
};

export function progress(plan: PlanInput, done: Done): Progress {
  const lines: string[] = [];
  const blocksDone = plan.blocks.filter((b) => b.done).length;
  if (plan.applications) lines.push(`${done.appliedWithApprovedCv} of ${plan.applications} tailored applications sent.`);
  if (done.applied > done.appliedWithApprovedCv)
    lines.push(`${done.applied - done.appliedWithApprovedCv} more marked Applied without an approved CV here, so they aren't counted as tailored.`);
  if (plan.notes) lines.push(`${done.notesSent} of ${plan.notes} notes to people you know sent.`);
  if (plan.blocks.length) lines.push(`${blocksDone} of ${plan.blocks.length} time slots done.`);
  return {
    applications: { done: done.appliedWithApprovedCv, target: plan.applications, unchecked: done.applied - done.appliedWithApprovedCv },
    notes: { done: done.notesSent, target: plan.notes },
    blocks: { done: blocksDone, total: plan.blocks.length },
    lines,
  };
}

/** Advice shown when saving: about the plan, never about the person. */
export function planAdvice(plan: PlanInput): string[] {
  const out: string[] = [];
  if (plan.applications > TARGET_MAX) out.push(`More than ${TARGET_MAX} tailored applications in a week usually means less care in each. Fewer, better-matched applications tend to do better.`);
  if (plan.applications === 0 && plan.notes === 0) out.push("The plan has no applications or notes. That's fine for a week of preparation; say what you'll prepare in the time slots.");
  if (plan.blocks.every((b) => b.what.length < 12)) out.push("Make each slot specific (\"apply to 2 Strong matches in support\"), not just \"job search\". Specific plans are the ones people keep.");
  return out;
}
