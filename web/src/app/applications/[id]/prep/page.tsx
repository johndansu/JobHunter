import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { CopyButton } from "@/components/CopyButton";
import { PracticeTimer } from "@/components/PracticeTimer";
import { addRoundAction, deleteRoundAction, draftAfterAction, roundStatusAction, saveAfterAction, savePrepNoteAction } from "./actions";
import { afterChecks, listStories, prepFor } from "@/server/interviews";
import { blocking } from "@/server/lib/checks";
import {
  FORMATS,
  FORMAT_LABEL,
  FORMAT_TIPS,
  PRACTICE_CHECKS,
  QUESTIONS_THEY_SHOULDNT_ASK,
  QUESTIONS_TO_ASK,
  ROUND_KINDS,
  ROUND_LABEL,
  aiRule,
  checkInDue,
  takeHomeWarning,
  whenIn,
  type Prompt,
} from "@/server/lib/interview";
import type { Interview } from "@/server/db/schema";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function PrepPage(props: Props) {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <Prep {...props} />
    </Suspense>
  );
}

const card = "rounded-lg border border-line bg-surface p-4";
const input = "rounded border border-line bg-bg px-2 py-1.5";
const btn = "rounded border border-line bg-bg px-3 py-1.5 text-sm";
const TONE = { bad: "bg-bad-soft text-bad", warn: "bg-warn-soft text-warn", good: "bg-good-soft text-good" } as const;
const GROUPS: [Prompt["group"], string, string][] = [
  ["posting", "From the posting", "Each question comes from a line in the job posting, shown under it."],
  ["gap", "Gaps they may probe", "Requirements your CV doesn't show. Prepare an honest answer; never claim them."],
  ["remote", "Working remotely", ""],
  ["general", "Asked in most interviews", "Not from this posting: these come up in nearly every interview."],
];

async function Prep({ params, searchParams }: Props) {
  await connection();
  const { id } = await params;
  const sp = await searchParams;
  const [p, stories] = await Promise.all([prepFor(Number(id)), listStories()]);
  if (!p) notFound();
  const rule = aiRule(p.aiPolicy);
  const hidden = <input type="hidden" name="applicationId" value={p.app.id} />;
  const readyCount = p.questions.filter((q) => p.notes.get(q.key)?.confidence === 3).length;

  return (
    <div className="space-y-5">
      <div>
        <Link href={`/applications/${p.app.id}`} className="text-sm text-muted hover:text-ink">← Back to the application</Link>
        <h1 className="mt-2 text-xl font-semibold sm:text-2xl">Interview prep: {p.title}</h1>
        <p className="text-muted">{p.company} · times shown in your time zone ({p.tz})</p>
      </div>
      {typeof sp.error === "string" ? <p className="rounded bg-bad-soft px-3 py-2 text-sm text-bad">{sp.error}</p> : null}
      {typeof sp.ok === "string" ? <p className="rounded bg-good-soft px-3 py-2 text-sm text-good">{sp.ok}</p> : null}

      <div className={`rounded px-3 py-2 text-sm ${TONE[rule.tone]}`}>
        <strong>AI during interviews:</strong> {rule.text}
        {rule.quote ? <span className="mt-1 block opacity-80">&ldquo;{rule.quote}&rdquo;</span> : null}
      </div>

      {/* Rounds (AFT-01 sub-steps) */}
      <section id="rounds" className={`${card} space-y-4`}>
        <h2 className="font-medium">Rounds</h2>
        {!p.rounds.length ? <p className="text-sm text-muted">No rounds yet. When they invite you, add the round here: it moves the application to Interviewing and gives you a calendar file.</p> : null}
        {p.rounds.map((r) => <Round key={r.id} r={r} tz={p.tz} now={p.now} hidden={hidden} ctx={{ profile: p.profile, company: p.company, title: p.title }} />)}

        <details id="add-round" open={!p.rounds.length} className="rounded border border-line p-3 text-sm">
          <summary className="cursor-pointer font-medium">Add a round</summary>
          <form action={addRoundAction} className="mt-3 grid gap-3 sm:grid-cols-2">
            {hidden}
            <label className="block"><span className="mb-1 block">Kind</span><select name="kind" className={`w-full ${input}`}>{ROUND_KINDS.map((k) => <option key={k} value={k}>{ROUND_LABEL[k]}</option>)}</select></label>
            <label className="block"><span className="mb-1 block">How</span><select name="format" className={`w-full ${input}`}>{FORMATS.map((k) => <option key={k} value={k}>{FORMAT_LABEL[k]}</option>)}</select></label>
            <label className="block"><span className="mb-1 block">Date (your time)</span><input type="date" name="date" className={`w-full ${input}`} /></label>
            <label className="block"><span className="mb-1 block">Time (your time)</span><input type="time" name="time" className={`w-full ${input}`} /></label>
            <label className="block"><span className="mb-1 block">Length (minutes)</span><input type="number" name="minutes" defaultValue={45} min={5} max={480} className={`w-24 ${input}`} /></label>
            <label className="block"><span className="mb-1 block">Their time zone (optional)</span><input name="theirTz" placeholder="e.g. Europe/London" className={`w-full ${input}`} /></label>
            <label className="block sm:col-span-2"><span className="mb-1 block">With (names or roles they gave you)</span><input name="who" className={`w-full ${input}`} /></label>
            <label className="block"><span className="mb-1 block">They&apos;ll decide by (if they said)</span><input type="date" name="decisionBy" className={`w-full ${input}`} /></label>
            <label className="block"><span className="mb-1 block">Take-home: expected hours</span><input type="number" name="hours" min={0} max={200} step={0.5} className={`w-24 ${input}`} /> <label className="ml-2"><input type="checkbox" name="paid" /> paid</label></label>
            <label className="block sm:col-span-2"><span className="mb-1 block">Notes</span><textarea name="notes" rows={2} className={`w-full ${input}`} /></label>
            <div className="sm:col-span-2"><button className="rounded bg-accent px-3 py-1.5 font-medium text-white">Add round</button></div>
          </form>
        </details>
      </section>

      {/* Likely questions */}
      <section id="questions" className={`${card} space-y-4`}>
        <div>
          <h2 className="font-medium">Likely questions</h2>
          <p className="text-sm text-muted">Write short notes, not a script, link a story, and say how ready you feel. {readyCount} of {p.questions.length} marked ready.</p>
        </div>
        {GROUPS.map(([g, label, note]) => {
          const qs = p.questions.filter((q) => q.group === g);
          if (!qs.length) return null;
          return (
            <div key={g} className="space-y-3">
              <h3 className="text-sm font-medium text-muted">{label}</h3>
              {note ? <p className="-mt-2 text-xs text-muted">{note}</p> : null}
              {qs.map((q, i) => {
                const n = p.notes.get(q.key);
                const anchor = `${g}-${i}`;
                return (
                  <details key={q.key} id={`q-${anchor}`} className="rounded border border-line p-3 text-sm" open={sp.open === anchor}>
                    <summary className="cursor-pointer">
                      <span className="font-medium">{q.question}</span>
                      {n?.confidence ? <span className="ml-2 text-xs text-muted">{["", "shaky", "okay", "ready"][n.confidence]}</span> : null}
                    </summary>
                    {q.source.quote ? <blockquote className="mt-2 border-l-2 border-line pl-2 text-xs text-muted break-words">Posting: &ldquo;{q.source.quote}&rdquo;</blockquote> : null}
                    {q.hint ? <p className="mt-2 text-xs">{q.hint}</p> : null}
                    <form action={savePrepNoteAction} className="mt-2 space-y-2">
                      {hidden}
                      <input type="hidden" name="key" value={q.key} />
                      <input type="hidden" name="anchor" value={anchor} />
                      <textarea name="answer" defaultValue={n?.answer ?? ""} rows={3} placeholder="Your notes: the example, what you did, the result" className={`w-full ${input}`} />
                      <div className="flex flex-wrap items-center gap-2">
                        <select name="storyId" defaultValue={n?.storyId ?? ""} className={`min-w-0 max-w-full ${input}`}>
                          <option value="">No story linked</option>
                          {stories.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
                        </select>
                        <select name="confidence" defaultValue={n?.confidence ?? ""} className={input}>
                          <option value="">How ready?</option>
                          <option value="1">Shaky</option>
                          <option value="2">Okay</option>
                          <option value="3">Ready</option>
                        </select>
                        <label className="flex items-center gap-1"><input type="checkbox" name="practiced" /> I practised it out loud</label>
                        <button className={btn}>Save</button>
                      </div>
                      {n?.practicedAt ? <p className="text-xs text-muted">Last practised {n.practicedAt.toISOString().slice(0, 10)}</p> : null}
                    </form>
                  </details>
                );
              })}
            </div>
          );
        })}
        <p className="text-xs text-muted">No stories yet? <Link href="/stories" className="underline">Build them from your CV lines</Link>; one good story answers several questions.</p>
      </section>

      {/* Defend every claim */}
      <section className={`${card} space-y-3`}>
        <div>
          <h2 className="font-medium">Defend every claim</h2>
          <p className="text-sm text-muted">Interviewers ask about what&apos;s on the CV you sent. Be ready to explain every line in detail{p.cvApproved ? "" : " (this uses your latest CV draft; it isn't approved yet)"}.</p>
        </div>
        {!p.drill.length ? <p className="text-sm text-muted">No tailored CV for this application yet.</p> : null}
        {p.drill.map((d, i) => (
          <details key={i} className="rounded border border-line p-3 text-sm">
            <summary className="cursor-pointer"><span className="text-muted">{d.role}:</span> {d.line}</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5">{d.prompts.map((x) => <li key={x}>{x}</li>)}</ul>
          </details>
        ))}
      </section>

      {/* Practice */}
      <section className={`${card} space-y-3`}>
        <div>
          <h2 className="font-medium">Practise out loud</h2>
          <p className="text-sm text-muted">Thinking time, then answer time, like a recorded interview. Nothing is recorded. Practice may make you calmer; no study shows it changes offers on its own.</p>
        </div>
        <PracticeTimer questions={p.questions.map((q) => q.question)} />
        <div className="text-sm">
          <p className="font-medium">After each answer, check:</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted">{PRACTICE_CHECKS.map((c) => <li key={c}>{c}</li>)}</ul>
        </div>
      </section>

      <section className={`${card} grid gap-4 text-sm sm:grid-cols-2`}>
        <div>
          <h2 className="font-medium">Questions to ask them</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">{QUESTIONS_TO_ASK.map((q) => <li key={q}>{q}</li>)}</ul>
        </div>
        <div>
          <h2 className="font-medium">Questions they shouldn&apos;t ask</h2>
          <p className="mt-1 text-xs text-muted">Rules differ by country, but these are off-limits in many. A calm way to answer:</p>
          <ul className="mt-2 space-y-1">{QUESTIONS_THEY_SHOULDNT_ASK.map(([q, a]) => <li key={q}><span className="font-medium">{q}:</span> <span className="text-muted">{a}</span></li>)}</ul>
        </div>
      </section>
    </div>
  );
}

function Round({ r, tz, now, hidden, ctx }: { r: Interview; tz: string; now: number; hidden: React.ReactNode; ctx: Parameters<typeof afterChecks>[2] }) {
  const past = r.startsAt ? r.startsAt.getTime() < now : false;
  const warn = r.kind === "take_home" || r.format === "written" ? takeHomeWarning(r.hours, r.paid) : null;
  const due = r.status === "done" && r.startsAt ? checkInDue(r.startsAt, r.decisionBy ? new Date(`${r.decisionBy}T12:00:00Z`) : null) : null;
  const tyFlags = r.thankYou ? afterChecks(r, r.thankYou, ctx) : [];
  const ciFlags = r.checkIn ? afterChecks(r, r.checkIn, ctx) : [];
  const status = (s: string, label: string) => (
    <form action={roundStatusAction} className="contents">
      {hidden}
      <input type="hidden" name="roundId" value={r.id} />
      <button name="status" value={s} className="underline">{label}</button>
    </form>
  );

  return (
    <div id={`round-${r.id}`} className="space-y-2 rounded border border-line bg-bg p-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-medium">{ROUND_LABEL[r.kind]} · {FORMAT_LABEL[r.format]}</div>
          <div className="text-muted">
            {r.startsAt ? whenIn(r.startsAt, tz) : "No fixed time"}
            {r.startsAt && r.theirTz ? ` · their time ${whenIn(r.startsAt, r.theirTz)}` : ""}
            {` · ${r.minutes} min`}
          </div>
          {r.who ? <div className="text-muted">With {r.who}</div> : null}
          {r.decisionBy ? <div className="text-muted">They&apos;ll decide by {r.decisionBy}</div> : null}
          {r.notes ? <div className="mt-1 whitespace-pre-wrap">{r.notes}</div> : null}
        </div>
        <span className="text-xs text-muted">{r.status === "done" ? "Done" : r.status === "cancelled" ? "Cancelled" : past ? "Time has passed: mark it done" : "Scheduled"}</span>
      </div>
      {warn ? <p className="rounded bg-warn-soft px-2 py-1.5 text-xs text-warn">{warn}</p> : null}
      {r.status === "scheduled" ? (
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted">{FORMAT_TIPS[r.format].map((t) => <li key={t}>{t}</li>)}</ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-3 text-xs">
        {r.startsAt ? <a href={`/api/interviews/${r.id}/ics`} className="rounded border border-line px-2 py-1">Add to calendar (.ics)</a> : null}
        {r.status !== "done" ? status("done", "Mark done") : status("scheduled", "Not done yet")}
        {r.status !== "cancelled" ? status("cancelled", "Cancelled") : null}
        <form action={deleteRoundAction} className="contents">
          {hidden}
          <input type="hidden" name="roundId" value={r.id} />
          <button className="text-bad underline">Delete</button>
        </form>
      </div>

      {r.status === "done" ? (
        <div className="space-y-3 border-t border-line pt-3">
          <AfterNote r={r} which="thankYou" body={r.thankYou} flags={tyFlags} hidden={hidden} label="Thank-you note" when="Send it today, while the conversation is fresh." />
          <AfterNote r={r} which="checkIn" body={r.checkIn} flags={ciFlags} hidden={hidden} label="Check-in" when={due ? `If you haven't heard back, check in on ${due.toISOString().slice(0, 10)}${r.decisionBy ? " (the day after their decision date)" : " (about 10 business days after the round)"}.` : ""} />
        </div>
      ) : null}
    </div>
  );
}

function AfterNote({ r, which, body, flags, hidden, label, when }: { r: Interview; which: "thankYou" | "checkIn"; body: string | null; flags: { id: string; severity: string; title: string; why: string }[]; hidden: React.ReactNode; label: string; when: string }) {
  const blocks = blocking(flags as never);
  return (
    <div className="space-y-2">
      <div className="font-medium">{label}</div>
      {when ? <p className="text-xs text-muted">{when}</p> : null}
      {!body ? (
        <form action={draftAfterAction}>
          {hidden}
          <input type="hidden" name="roundId" value={r.id} />
          <button name="which" value={which} className="rounded border border-accent px-2 py-1 text-xs text-accent">Draft it</button>
        </form>
      ) : (
        <form action={saveAfterAction} className="space-y-2">
          {hidden}
          <input type="hidden" name="roundId" value={r.id} />
          <input type="hidden" name="which" value={which} />
          <textarea name="body" defaultValue={body} rows={8} className={`w-full ${input} font-mono text-xs`} />
          {blocks.map((f, i) => <p key={i} className="rounded bg-bad-soft px-2 py-1.5 text-xs text-bad"><strong>{f.title}.</strong> {f.why}</p>)}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button className={btn}>Save and check</button>
            {!blocks.length ? <CopyButton text={body} /> : null}
            <span className="text-muted">Send it yourself, by email or the channel they used.</span>
          </div>
        </form>
      )}
    </div>
  );
}
