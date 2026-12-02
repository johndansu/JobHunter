import Link from "next/link";
import { deleteNoteAction, markNoteAction, saveNoteAction, setClosenessAction, startNoteAction } from "@/app/people/actions";
import { CopyButton } from "@/components/CopyButton";
import { timeAgo } from "@/components/bits";
import { blocking } from "@/server/lib/checks";
import { CLOSENESS_LABEL, formerEmployer } from "@/server/lib/contacts";
import { getProfile } from "@/server/matching";
import { NOTE_STATUS_LABEL, peopleForJob, type NoteStatus } from "@/server/people";

/** "You worked here" and "People you know here" on a job page (AFT-05, AFT-06). */
export async function PeoplePanel({ job }: { job: { id: number; company: string; category: string; title: string } }) {
  const [{ people, notes, cap }, profile] = await Promise.all([peopleForJob(job), getProfile()]);
  const worked = formerEmployer(job.company, profile?.cv ?? null, profile?.otherProfile?.roles ?? []);
  if (!people.length && !worked) return null;
  const back = `/jobs/${job.id}#people`;
  const noted = new Set(notes.map((n) => n.contactId));

  return (
    <div id="people" className="space-y-3 rounded-lg border border-line bg-surface p-4 text-sm">
      {worked ? (
        <p className="rounded bg-good-soft px-3 py-2 text-good">
          You worked at {worked}. Former employers interview former staff about twice as often as other applicants, so mention it and ask your old colleagues first.
        </p>
      ) : null}
      {people.length ? (
        <>
          <div>
            <div className="font-medium">People you know here ({people.length})</div>
            <p className="mt-1 text-xs text-muted">
              Referred candidates pass first screens far more often (52% against 35% in Ashby&apos;s data). Ask people who do similar work and know you first. You send the note yourself; JobHunter never messages anyone.
            </p>
          </div>
          <ul className="space-y-3">
            {people.slice(0, 8).map((p) => (
              <li key={p.id} className="border-t border-line pt-3">
                <div className="font-medium">{p.name}</div>
                <div className="text-muted">{p.position || "Role not listed"}</div>
                {p.reasons.length ? <div className="mt-1 text-xs text-muted">{p.reasons.join(" · ")}</div> : null}
                {p.recentAsk ? <div className="mt-1 text-xs text-warn">You asked them about {p.recentAsk.title} {timeAgo(p.recentAsk.sentAt)}. Give it time before asking again.</div> : null}
                <form action={setClosenessAction} className="mt-2 flex flex-wrap items-center gap-2">
                  <input type="hidden" name="contactId" value={p.id} />
                  <input type="hidden" name="back" value={back} />
                  <select name="closeness" defaultValue={p.closeness ?? ""} className="min-w-0 rounded border border-line bg-bg px-2 py-1 text-xs">
                    <option value="">How well do you know them?</option>
                    {Object.entries(CLOSENESS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                  <button className="text-xs underline">Save</button>
                </form>
                {!noted.has(p.id) && notes.length < cap ? (
                  <form action={startNoteAction} className="mt-2 flex flex-wrap gap-2">
                    <input type="hidden" name="contactId" value={p.id} />
                    <input type="hidden" name="jobId" value={job.id} />
                    <button name="kind" value={p.closeness === "barely" ? "chat" : "referral"} className="rounded border border-accent px-2 py-1 text-xs font-medium text-accent">
                      {p.closeness === "barely" ? "Draft a note asking about the team" : "Draft a note"}
                    </button>
                    {p.closeness !== "barely" ? <button name="kind" value="chat" className="px-1 py-1 text-xs underline">or just ask about the team</button> : null}
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
          {people.length > 8 ? <Link href={`/people?q=${encodeURIComponent(job.company)}`} className="text-xs underline">All {people.length} people at {job.company}</Link> : null}
          {notes.length >= cap ? <p className="text-xs text-muted">{cap} notes is the most for one job. Wait to hear back before asking anyone else here.</p> : null}
        </>
      ) : null}

      {notes.map((n) => {
        const blocks = blocking(n.flags);
        const warns = n.flags.filter((f) => f.severity === "warn");
        const draft = n.status === "draft";
        return (
          <div key={n.id} id={`note-${n.id}`} className="space-y-2 rounded border border-line bg-bg p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">Note to {n.contact.name}</span>
              <span className="text-xs text-muted">{NOTE_STATUS_LABEL[n.status as NoteStatus]}{n.sentAt ? ` · ${timeAgo(n.sentAt)}` : ""}</span>
            </div>
            {draft ? (
              <form action={saveNoteAction} className="space-y-2">
                <input type="hidden" name="noteId" value={n.id} />
                <input type="hidden" name="jobId" value={job.id} />
                <textarea name="body" defaultValue={n.body} rows={12} className="w-full rounded border border-line bg-surface px-2 py-1.5 font-mono text-xs leading-relaxed" />
                <button className="rounded border border-line bg-surface px-3 py-1.5">Save and check</button>
              </form>
            ) : (
              <pre className="whitespace-pre-wrap break-words rounded border border-line bg-surface p-2 text-xs">{n.body}</pre>
            )}
            {blocks.map((f, i) => (
              <p key={`b${i}`} className="rounded bg-bad-soft px-2 py-1.5 text-xs text-bad"><strong>{f.title}.</strong> {f.why}{f.quote ? <> &ldquo;{f.quote}&rdquo;</> : null}</p>
            ))}
            {warns.map((f, i) => (
              <p key={`w${i}`} className="rounded bg-warn-soft px-2 py-1.5 text-xs text-warn"><strong>{f.title}.</strong> {f.why}</p>
            ))}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {!blocks.length ? <CopyButton text={n.body} /> : null}
              <form action={markNoteAction} className="contents">
                <input type="hidden" name="noteId" value={n.id} />
                <input type="hidden" name="jobId" value={job.id} />
                {draft ? (
                  <button name="status" value="sent" disabled={blocks.length > 0} className="rounded bg-accent px-3 py-1.5 font-medium text-white disabled:opacity-50">I sent it</button>
                ) : (
                  <>
                    {(["replied", "referred", "declined", "no_reply"] as NoteStatus[]).filter((s) => s !== n.status).map((s) => (
                      <button key={s} name="status" value={s} className="rounded border border-line px-2 py-1">{NOTE_STATUS_LABEL[s]}</button>
                    ))}
                    <button name="status" value="draft" className="underline">Not sent after all</button>
                  </>
                )}
              </form>
              {draft ? (
                <form action={deleteNoteAction} className="contents">
                  <input type="hidden" name="noteId" value={n.id} />
                  <input type="hidden" name="jobId" value={job.id} />
                  <button className="text-bad underline">Delete</button>
                </form>
              ) : null}
            </div>
            {draft && !blocks.length ? <p className="text-xs text-muted">Send it however you usually talk to {n.contact.name.split(" ")[0]}: a LinkedIn message, WhatsApp or email. Then mark it sent.</p> : null}
          </div>
        );
      })}
    </div>
  );
}
