import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { deleteAllContactsAction, deleteContactAction, importContactsAction, setClosenessAction } from "@/app/people/actions";
import { timeAgo } from "@/components/bits";
import { CLOSENESS_LABEL } from "@/server/lib/contacts";
import { NOTE_STATUS_LABEL, listContacts, openNotes, type NoteStatus } from "@/server/people";

type SP = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

export default function PeoplePage({ searchParams }: { searchParams: SP }) {
  return (
    <Suspense fallback={<p className="text-muted">Loading…</p>}>
      <People searchParams={searchParams} />
    </Suspense>
  );
}

async function People({ searchParams }: { searchParams: SP }) {
  await connection();
  const sp = await searchParams;
  const q = one(sp.q);
  const hiring = sp.hiring === "1";
  const [res, notes] = await Promise.all([listContacts({ q, hiring, page: Number(one(sp.page)) || 1 }), openNotes()]);
  const href = (patch: Record<string, string | undefined>) => {
    const u = new URLSearchParams(Object.entries({ q, hiring: hiring ? "1" : undefined, ...patch }).filter(([, v]) => v) as [string, string][]);
    return `/people?${u}`;
  };
  const here = href({ page: res.page > 1 ? String(res.page) : undefined });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">People you know</h1>
        <p className="text-sm text-muted">
          A referral from someone who knows your work is the strongest way into a company. Import your contacts, and each job shows who you know there. JobHunter drafts a note; you send it yourself. It never messages anyone, and it never looks people up online.
        </p>
      </div>
      {typeof sp.error === "string" ? <p className="rounded bg-bad-soft px-3 py-2 text-sm text-bad">{sp.error}</p> : null}
      {typeof sp.ok === "string" ? <p className="rounded bg-good-soft px-3 py-2 text-sm text-good">{sp.ok}</p> : null}

      <section className="rounded-lg border border-line bg-surface p-4 text-sm">
        <h2 className="font-medium">Import contacts</h2>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-muted">
          <li>LinkedIn: Settings → Data privacy → Get a copy of your data → Connections. Upload <strong className="text-ink">Connections.csv</strong> (or the ZIP if it&apos;s under 9 MB).</li>
          <li>Or a contacts CSV with name and company columns (Google or Outlook export), or a .vcf file from your phone.</li>
          <li>Kept: name, employer, role, and the date you connected. Email addresses, phone numbers and profile links are dropped as the file is read.</li>
        </ul>
        <form action={importContactsAction} className="mt-3 flex flex-wrap items-center gap-3">
          <input type="file" name="files" multiple accept=".csv,.zip,.vcf,text/csv,text/vcard,application/zip" className="min-w-0 text-sm" />
          <button className="rounded bg-accent px-3 py-1.5 font-medium text-white">Import</button>
        </form>
      </section>

      {notes.length ? (
        <section>
          <h2 className="mb-2 text-sm font-medium text-muted">Notes in progress ({notes.length})</h2>
          <ul className="divide-y divide-line rounded-lg border border-line bg-surface text-sm">
            {notes.map((n) => (
              <li key={n.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                <Link href={`/jobs/${n.jobId}#note-${n.id}`} className="min-w-0 hover:underline">
                  {n.name} · {n.title} at {n.company}
                </Link>
                <span className="text-xs text-muted">{NOTE_STATUS_LABEL[n.status as NoteStatus]}{n.sentAt ? ` ${timeAgo(n.sentAt)}` : ""}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {res.companiesHiring.length ? (
        <section>
          <h2 className="mb-2 text-sm font-medium text-muted">Hiring now where you know someone ({res.companiesHiring.length})</h2>
          <ul className="flex flex-wrap gap-2 text-sm">
            {res.companiesHiring.slice(0, 30).map((c) => (
              <li key={c.key}>
                <Link href={c.jobs === 1 ? `/jobs/${c.firstJob}#people` : `/?q=${encodeURIComponent(`"${c.company}"`)}`} className="inline-block rounded border border-line bg-surface px-3 py-1.5 hover:border-accent">
                  {c.company} <span className="text-muted">· {c.jobs} job{c.jobs === 1 ? "" : "s"} · {c.people} {c.people === 1 ? "person" : "people"}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {res.total ? (
        <section className="space-y-3">
          <form className="flex flex-wrap items-center gap-2 text-sm" action="/people">
            <input name="q" defaultValue={q} placeholder="Search name, company or role" className="w-full min-w-0 rounded border border-line bg-surface px-2 py-1.5 sm:w-auto sm:max-w-xs sm:flex-1" />
            <label className="flex items-center gap-1.5"><input type="checkbox" name="hiring" value="1" defaultChecked={hiring} /> At companies hiring now</label>
            <button className="rounded border border-line bg-surface px-3 py-1.5">Filter</button>
            <span className="text-muted">{res.shown.toLocaleString()} of {res.total.toLocaleString()}</span>
          </form>
          <ul className="divide-y divide-line rounded-lg border border-line bg-surface text-sm">
            {res.rows.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                <div className="min-w-0">
                  <div className="font-medium">{c.name}</div>
                  <div className="text-muted">
                    {c.position ? `${c.position} · ` : ""}{c.company}
                    {c.hiring ? <span className="text-accent"> · {c.hiring} job{c.hiring === 1 ? "" : "s"} here</span> : null}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <form action={setClosenessAction} className="flex items-center gap-1.5">
                    <input type="hidden" name="contactId" value={c.id} />
                    <input type="hidden" name="back" value={here} />
                    <select name="closeness" defaultValue={c.closeness ?? ""} className="rounded border border-line bg-bg px-2 py-1 text-xs">
                      <option value="">How well do you know them?</option>
                      {Object.entries(CLOSENESS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                    <button className="text-xs underline">Save</button>
                  </form>
                  <form action={deleteContactAction}>
                    <input type="hidden" name="contactId" value={c.id} />
                    <input type="hidden" name="back" value={here} />
                    <button className="text-xs text-bad underline">Remove</button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
          {res.pages > 1 ? (
            <nav className="flex items-center justify-between text-sm">
              {res.page > 1 ? <Link className="rounded border border-line bg-surface px-3 py-1.5" href={href({ page: String(res.page - 1) })}>← Previous</Link> : <span />}
              <span className="text-muted">Page {res.page} of {res.pages}</span>
              {res.page < res.pages ? <Link className="rounded border border-line bg-surface px-3 py-1.5" href={href({ page: String(res.page + 1) })}>Next →</Link> : <span />}
            </nav>
          ) : null}
          <details className="text-sm">
            <summary className="cursor-pointer text-muted">Delete all contacts</summary>
            <form action={deleteAllContactsAction} className="mt-2 flex flex-wrap items-center gap-2">
              <input name="confirm" placeholder="Type DELETE" className="rounded border border-line bg-bg px-2 py-1.5" />
              <button className="rounded border border-bad px-3 py-1.5 text-bad">Delete all contacts and notes</button>
            </form>
          </details>
        </section>
      ) : null}
    </div>
  );
}
