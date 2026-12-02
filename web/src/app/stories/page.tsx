import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { deleteStoryAction, saveStoryAction, startStoryAction } from "./actions";
import { listStories, storySources } from "@/server/interviews";
import { blocking } from "@/server/lib/checks";

type SP = Promise<Record<string, string | string[] | undefined>>;
const input = "w-full rounded border border-line bg-bg px-2 py-1.5";

export default function StoriesPage({ searchParams }: { searchParams: SP }) {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <Stories searchParams={searchParams} />
    </Suspense>
  );
}

const PARTS = [
  ["situation", "Situation", "Where were you, and what was going on?"],
  ["task", "Task", "What did you need to achieve?"],
  ["action", "Action", "What did you do, step by step? Say \"I\"."],
  ["result", "Result", "What changed? Use the number from your CV if it has one."],
] as const;

async function Stories({ searchParams }: { searchParams: SP }) {
  await connection();
  const sp = await searchParams;
  const [stories, sources] = await Promise.all([listStories(), storySources()]);
  const used = new Set(stories.map((s) => s.sourceLine));

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Your stories</h1>
        <p className="text-sm text-muted">
          Short, true stories you can tell in interviews, in Situation, Task, Action, Result order. Each one starts from a line on your CV, and the same checks as your CV apply: numbers and tools must be on it. A handful of good stories answers most behavioural questions.
        </p>
      </div>
      {typeof sp.error === "string" ? <p className="rounded bg-bad-soft px-3 py-2 text-sm text-bad">{sp.error}</p> : null}
      {typeof sp.ok === "string" ? <p className="rounded bg-good-soft px-3 py-2 text-sm text-good">{sp.ok}</p> : null}

      {stories.map((s) => {
        const blocks = blocking(s.flags);
        const warns = s.flags.filter((f) => f.severity === "warn");
        return (
          <section key={s.id} id={`story-${s.id}`} className="space-y-3 rounded-lg border border-line bg-surface p-4 text-sm">
            <p className="text-xs text-muted">From your CV ({s.sourceRole}): &ldquo;{s.sourceLine}&rdquo;</p>
            <form action={saveStoryAction} className="space-y-3">
              <input type="hidden" name="storyId" value={s.id} />
              <label className="block"><span className="mb-1 block font-medium">Title</span><input name="title" defaultValue={s.title} className={input} /></label>
              {PARTS.map(([k, label, hint]) => (
                <label key={k} className="block">
                  <span className="mb-1 block font-medium">{label} <span className="font-normal text-muted">· {hint}</span></span>
                  <textarea name={k} defaultValue={s[k]} rows={k === "action" ? 4 : 2} className={input} />
                </label>
              ))}
              {blocks.map((f, i) => <p key={`b${i}`} className="rounded bg-bad-soft px-2 py-1.5 text-xs text-bad"><strong>{f.title}.</strong> {f.why}{f.quote ? <> &ldquo;{f.quote}&rdquo;</> : null}</p>)}
              {warns.map((f, i) => <p key={`w${i}`} className="rounded bg-warn-soft px-2 py-1.5 text-xs text-warn"><strong>{f.title}.</strong> {f.why}</p>)}
              {!blocks.length && !warns.length ? <p className="text-xs text-good">Ready to rehearse.</p> : null}
              <div className="flex flex-wrap items-center gap-3">
                <button className="rounded border border-line bg-bg px-3 py-1.5">Save and check</button>
              </div>
            </form>
            <form action={deleteStoryAction}>
              <input type="hidden" name="storyId" value={s.id} />
              <button className="text-xs text-bad underline">Delete story</button>
            </form>
          </section>
        );
      })}

      <section className="rounded-lg border border-line bg-surface p-4 text-sm">
        <h2 className="font-medium">Start a story from a CV line</h2>
        {!sources ? (
          <p className="mt-2 text-muted"><Link href="/profile" className="underline">Upload your CV</Link> first.</p>
        ) : (
          <div className="mt-2 space-y-3">
            <p className="text-muted">Pick lines with a clear result. Lines that already have a story are marked.</p>
            {sources.map((r) => (
              <div key={r.role}>
                <div className="font-medium">{r.role}</div>
                {!r.lines.length ? <p className="text-xs text-muted">No bullet points under this role on your CV.</p> : null}
                <ul className="mt-1 space-y-1">
                  {r.lines.map((l) => (
                    <li key={l} className="flex flex-wrap items-start justify-between gap-2 border-t border-line pt-1">
                      <span className="min-w-0 flex-1">{l}</span>
                      {used.has(l) ? (
                        <span className="text-xs text-muted">Has a story</span>
                      ) : (
                        <form action={startStoryAction}>
                          <input type="hidden" name="line" value={l} />
                          <input type="hidden" name="role" value={r.role} />
                          <button className="text-xs text-accent underline">Start a story</button>
                        </form>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
