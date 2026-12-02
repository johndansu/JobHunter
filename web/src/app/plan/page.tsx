import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { saveReviewAction, savePlanAction, toggleBlockAction } from "@/app/plan/actions";
import { DAYS, SUGGESTED, TARGET_MAX, addDays, isWeek, progress, weekLabel, weekOf, type Block } from "@/server/lib/weekPlan";
import { doneIn, getPlan, planTimezone, recentWeeks } from "@/server/plans";

type SP = Promise<Record<string, string | string[] | undefined>>;
const input = "rounded border border-line bg-bg px-2 py-1.5";
const WHERE = ["My matches (Strong and Good)", "New since yesterday", "Employers' own job boards", "People I know at hiring companies", "Speculative applications", "Interview preparation"];

export default function PlanPage({ searchParams }: { searchParams: SP }) {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <Plan searchParams={searchParams} />
    </Suspense>
  );
}

async function Plan({ searchParams }: { searchParams: SP }) {
  await connection();
  const sp = await searchParams;
  const tz = await planTimezone();
  const current = weekOf(new Date(), tz);
  const week = isWeek(sp.week) && sp.week <= addDays(current, 7) ? sp.week : current;
  const [row, done, history] = await Promise.all([getPlan(week), doneIn(week, tz), recentWeeks(tz)]);
  const plan = row?.plan ?? null;
  const prog = plan ? progress(plan, done) : null;
  const past = week < current;
  const editing = !plan || sp.edit === "1";
  const blocks: Block[] = [...(plan?.blocks ?? []), ...Array.from({ length: Math.max(3, 7 - (plan?.blocks.length ?? 0)) }, () => ({ day: 0, time: "", what: "", done: false }))].slice(0, 12);
  const label = week === current ? "This week" : week === addDays(current, 7) ? "Next week" : past ? "Past week" : "Week";

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Weekly plan</h1>
        <p className="text-sm text-muted">
          Write down what you&apos;ll do, when, and where. In a trial with job seekers in Johannesburg, writing a plan like this raised job offers by about a quarter; reminders on their own made no difference. There are no streaks here, and a missed week can be planned or reviewed late.
        </p>
      </div>
      {typeof sp.error === "string" ? <p className="rounded bg-bad-soft px-3 py-2 text-sm text-bad">{sp.error}</p> : null}
      {typeof sp.ok === "string" ? <p className="rounded bg-good-soft px-3 py-2 text-sm text-good">{sp.ok}</p> : null}

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <Link href={`/plan?week=${addDays(week, -7)}`} className="rounded border border-line bg-surface px-3 py-1.5">← Previous</Link>
        <span className="font-medium">{label}: {weekLabel(week)}</span>
        {week < addDays(current, 7) ? <Link href={`/plan?week=${addDays(week, 7)}`} className="rounded border border-line bg-surface px-3 py-1.5">Next →</Link> : <span />}
      </div>

      {plan && prog && !editing ? (
        <section className="space-y-3 rounded-lg border border-line bg-surface p-4 text-sm">
          <ul className="space-y-1">{prog.lines.map((l) => <li key={l}>{l}</li>)}</ul>
          {plan.focus ? <p className="text-muted">Focus: {plan.focus}</p> : null}
          {plan.where.length ? <p className="text-muted">Where: {plan.where.join(" · ")}</p> : null}
          <ul className="divide-y divide-line rounded border border-line">
            {plan.blocks.map((b, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span className={b.done ? "text-muted line-through" : ""}>
                  <strong>{DAYS[b.day]} {b.time}</strong> · {b.what}
                </span>
                <form action={toggleBlockAction}>
                  <input type="hidden" name="week" value={week} />
                  <input type="hidden" name="index" value={i} />
                  <button className="text-xs underline">{b.done ? "Not done" : "Done"}</button>
                </form>
              </li>
            ))}
          </ul>
          <Link href={`/plan?week=${week}&edit=1`} className="inline-block text-xs underline">Change the plan</Link>
          {past || week === current ? (
            <form action={saveReviewAction} className="space-y-2 border-t border-line pt-3">
              <input type="hidden" name="week" value={week} />
              <label className="block">
                <span className="mb-1 block font-medium">Looking back</span>
                <span className="mb-1 block text-xs text-muted">What helped, what got in the way, and what you&apos;ll change next week. Only you see this.</span>
                <textarea name="review" defaultValue={row?.review ?? ""} rows={3} className={`w-full ${input}`} />
              </label>
              <button className="rounded border border-line bg-bg px-3 py-1.5">Save review</button>
            </form>
          ) : null}
        </section>
      ) : (
        <form action={savePlanAction} className="space-y-4 rounded-lg border border-line bg-surface p-4 text-sm">
          <input type="hidden" name="week" value={week} />
          {past && !plan ? <p className="rounded bg-warn-soft px-3 py-2 text-warn">This week has passed. You can still write down what you did, so your history is complete.</p> : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block font-medium">Tailored applications</span>
              <input type="number" name="applications" min={0} max={60} defaultValue={plan?.applications ?? SUGGESTED.applications} className={`w-24 ${input}`} />
              <span className="mt-1 block text-xs text-muted">Counted when you mark one Applied with a CV you approved here. More than {TARGET_MAX} a week usually means less care in each.</span>
            </label>
            <label className="block">
              <span className="mb-1 block font-medium">Notes to people you know</span>
              <input type="number" name="notes" min={0} max={30} defaultValue={plan?.notes ?? SUGGESTED.notes} className={`w-24 ${input}`} />
              <span className="mt-1 block text-xs text-muted">Counted when you mark a note sent on a job page.</span>
            </label>
          </div>
          <label className="block">
            <span className="mb-1 block font-medium">What are you looking for this week?</span>
            <input name="focus" defaultValue={plan?.focus ?? ""} placeholder="e.g. support lead roles open to Nigeria, EMEA time zones" className={`w-full ${input}`} />
          </label>
          <fieldset>
            <legend className="mb-1 font-medium">Where you&apos;ll look</legend>
            <div className="grid gap-1 sm:grid-cols-2">
              {WHERE.map((w) => (
                <label key={w} className="flex items-center gap-2"><input type="checkbox" name="where" value={w} defaultChecked={plan?.where.includes(w)} /> {w}</label>
              ))}
            </div>
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="mb-1 font-medium">When: your time slots</legend>
            <p className="text-xs text-muted">Pick the day and time, and say exactly what you&apos;ll do (&ldquo;apply to 2 Strong matches&rdquo;, &ldquo;message Ada about the Acme role&rdquo;).</p>
            {blocks.map((b, i) => (
              <div key={i} className="flex flex-wrap gap-2">
                <select name={`day${i}`} defaultValue={b.day} className={input}>{DAYS.map((d, k) => <option key={d} value={k}>{d}</option>)}</select>
                <input name={`time${i}`} defaultValue={b.time} placeholder={i === 0 ? "9–11am" : "Time"} className={`w-24 ${input}`} />
                <input name={`what${i}`} defaultValue={b.what} placeholder={i === 0 ? "Apply to 2 Strong matches" : "What you'll do"} className={`min-w-0 flex-1 ${input}`} />
                {b.done ? <input type="hidden" name={`done${i}`} value="on" /> : null}
              </div>
            ))}
          </fieldset>
          <div className="flex flex-wrap items-center gap-3">
            <button className="rounded bg-accent px-3 py-1.5 font-medium text-white">Save plan</button>
            {plan ? <Link href={`/plan?week=${week}`} className="text-xs underline">Cancel</Link> : null}
          </div>
        </form>
      )}

      <section>
        <h2 className="mb-2 text-sm font-medium text-muted">Recent weeks</h2>
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface text-sm">
          {history.map((h) => (
            <li key={h.week} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
              <Link href={`/plan?week=${h.week}`} className="font-medium hover:underline">{weekLabel(h.week)}</Link>
              <span className="text-xs text-muted">
                {h.plan
                  ? `${h.done.appliedWithApprovedCv}/${h.plan.plan.applications} applications · ${h.done.notesSent}/${h.plan.plan.notes} notes · ${h.plan.plan.blocks.filter((b) => b.done).length}/${h.plan.plan.blocks.length} slots${h.plan.review ? " · reviewed" : ""}`
                  : h.week === current ? "Not planned yet" : "No plan written: you can add one"}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
