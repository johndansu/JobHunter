/**
 * Recompute pay for every job from what is already stored: the source's pay field, else the
 * posting's text. Fetches nothing. Shows the changes; writes them only with --apply.
 * `npm run backfill:pay` then `npm run backfill:pay -- --apply`
 */
import { isDeepStrictEqual } from "node:util";
import "dotenv/config";

const apply = process.argv.includes("--apply");
const { db, client } = await import("../src/server/db");
const { jobs, postings } = await import("../src/server/db/schema");
const { payFromText } = await import("../src/server/lib/payText");
const { makeSalary } = await import("../src/server/lib/salary");
const { jobicySalary } = await import("../src/server/sources/feeds");
const { eq } = await import("drizzle-orm");
type Salary = ReturnType<typeof makeSalary>;

/** The pay field in each source's stored record (same reading as the adapters). */
/* eslint-disable @typescript-eslint/no-explicit-any -- raw source records are untyped JSON */
const fromField: Record<string, (r: any) => Salary> = {
  himalayas: (r) => makeSalary(r.minSalary, r.maxSalary, r.currency, r.salaryPeriod),
  remotejobs: (r) => makeSalary(r.salary_min, r.salary_max, r.salary_currency, r.salary_period),
  remoteok: (r) => makeSalary(r.salary_min, r.salary_max, "USD", "year"),
  jobicy: (r) => jobicySalary(r),
  lever: (r) => (r.salaryRange ? makeSalary(r.salaryRange.min, r.salaryRange.max, r.salaryRange.currency, r.salaryRange.interval) : null),
  ashby: (r) => {
    const pay = r.compensation?.summaryComponents?.find((c: any) => c.compensationType === "Salary");
    return pay ? makeSalary(pay.minValue, pay.maxValue, pay.currencyCode, pay.interval) : null;
  },
};

const rows = await db
  .select({ job: jobs, raw: postings.raw, source: postings.sourceId })
  .from(jobs)
  .leftJoin(postings, eq(postings.id, jobs.canonicalPostingId));

const n = { jobs: rows.length, unchanged: 0, added: 0, corrected: 0, quoteOnly: 0, removed: 0 };
const bySource: Record<string, { added: number; corrected: number; removed: number }> = {};
const samples: string[] = [];
for (const { job, raw, source } of rows) {
  const field = source && raw ? (fromField[source]?.(raw) ?? null) : null;
  const text = field ? null : payFromText(job.descriptionText, job.locationText, job.eligibility.countries);
  const s = field ?? text?.salary ?? null;
  const next = { salaryMin: s?.min ?? null, salaryMax: s?.max ?? null, salaryCurrency: s?.currency ?? null, salaryPeriod: s?.period ?? null, salaryInfo: text?.info ?? null };
  const had = job.salaryMin != null || job.salaryMax != null;
  const same = next.salaryMin === job.salaryMin && next.salaryMax === job.salaryMax && next.salaryCurrency === job.salaryCurrency && next.salaryPeriod === job.salaryPeriod;
  if (same && isDeepStrictEqual(next.salaryInfo, job.salaryInfo)) {
    n.unchanged++;
    continue;
  }
  const b = (bySource[source ?? "none"] ??= { added: 0, corrected: 0, removed: 0 });
  if (!had && s) (n.added++, b.added++);
  else if (had && !s) (n.removed++, b.removed++, samples.push(`removed #${job.id} ${source}: ${job.salaryMin}–${job.salaryMax} ${job.salaryCurrency} ${job.salaryPeriod}`));
  else if (had && !same) (n.corrected++, b.corrected++, samples.push(`corrected #${job.id} ${source}: ${job.salaryMin}–${job.salaryMax} ${job.salaryCurrency} ${job.salaryPeriod} → ${s!.min}–${s!.max} ${s!.currency} ${s!.period}`));
  else n.quoteOnly++;
  if (apply) {
    const trust = job.trust.filter((t) => t.kind !== "salary_listed");
    await db
      .update(jobs)
      .set({ ...next, trust: s ? [...trust, { kind: "salary_listed" as const, text: "Salary listed" }] : trust })
      .where(eq(jobs.id, job.id));
  }
}
console.log(apply ? "applied" : "dry run (nothing written)", n);
console.table(bySource);
console.log(samples.slice(0, 25).join("\n"));
await client.end();
