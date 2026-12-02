import { getRound, prepFor } from "@/server/interviews";
import { FORMAT_LABEL, ROUND_LABEL, icsEvent } from "@/server/lib/interview";

/** The round as a calendar file for your own calendar: no attendees, nothing sent to anyone. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await getRound(Number(id));
  if (!r?.startsAt) return new Response("Not found", { status: 404 });
  const prep = await prepFor(r.applicationId);
  if (!prep) return new Response("Not found", { status: 404 });
  const prepUrl = new URL(`/applications/${r.applicationId}/prep`, req.url).toString();
  const body = icsEvent({
    uid: `interview-${r.id}@jobhunter.local`,
    start: r.startsAt,
    minutes: r.minutes,
    summary: `${ROUND_LABEL[r.kind]}: ${prep.title} at ${prep.company}`,
    description: [FORMAT_LABEL[r.format], r.who ? `With: ${r.who}` : "", r.notes, `Prep: ${prepUrl}`].filter(Boolean).join("\n"),
  });
  return new Response(body, {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": `attachment; filename="interview-${r.id}.ics"`, "Cache-Control": "no-store" },
  });
}
