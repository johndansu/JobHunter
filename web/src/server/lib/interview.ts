import { factLock, type Flag } from "./checks";
import type { CvParse } from "./cv";
import type { AiPolicy } from "./preflight";
import type { Profile } from "./profile";
import { addBusinessDays } from "./sendPolicy";
import type { CvDoc, Evidence } from "./tailor";
import { sentences } from "./text";
import { tzOffsetMinutes } from "./weekPlan";

/**
 * Interview preparation (AFT-07, AFT-08), without AI. Every prompt points to
 * the posting line or the CV line it comes from, or is labelled as a question
 * most interviews ask. Nothing here writes answers for the candidate; it helps
 * them prepare true ones and rehearse them.
 */

export const ROUND_KINDS = ["recruiter_screen", "hiring_manager", "technical", "take_home", "panel", "final", "other"] as const;
export type RoundKind = (typeof ROUND_KINDS)[number];
export const ROUND_LABEL: Record<RoundKind, string> = {
  recruiter_screen: "Recruiter screen",
  hiring_manager: "Hiring manager",
  technical: "Technical or skills test",
  take_home: "Take-home assignment",
  panel: "Panel",
  final: "Final round",
  other: "Other",
};
export const FORMATS = ["video", "phone", "in_person", "one_way_video", "ai_interviewer", "written"] as const;
export type Format = (typeof FORMATS)[number];
export const FORMAT_LABEL: Record<Format, string> = {
  video: "Video call",
  phone: "Phone call",
  in_person: "In person",
  one_way_video: "Recorded video (no one live)",
  ai_interviewer: "AI interviewer",
  written: "Written / take-home",
};

// --- Times ---------------------------------------------------------------------

/** "2026-12-08" + "15:00" in `tz` → the instant. null if either part is malformed. */
export function localToInstant(date: string, time: string, tz: string): Date | null {
  const d = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const t = time.match(/^(\d{1,2}):(\d{2})$/);
  if (!d || !t || +t[1] > 23 || +t[2] > 59) return null;
  const guess = Date.UTC(+d[1], +d[2] - 1, +d[3], +t[1], +t[2]);
  if (Number.isNaN(guess)) return null;
  // Two passes so a time next to a daylight-saving change lands right.
  let at = guess - tzOffsetMinutes(new Date(guess), tz) * 60000;
  at = guess - tzOffsetMinutes(new Date(at), tz) * 60000;
  return new Date(at);
}

/** "Tue 8 Dec, 15:00 (GMT+1)" in a time zone. */
export function whenIn(at: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "shortOffset" }).formatToParts(at);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${g("weekday")} ${g("day")} ${g("month")}, ${g("hour")}:${g("minute")} (${g("timeZoneName")})`;
}

export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// --- The round form -----------------------------------------------------------------------

export type RoundInput = { kind: RoundKind; format: Format; date: string; time: string; minutes: number; theirTz: string; who: string; decisionBy: string; hours: number | null; paid: boolean; notes: string };

export function roundFromForm(f: FormData): RoundInput | { error: string } {
  const s = (k: string, max = 200) => String(f.get(k) ?? "").trim().slice(0, max);
  const kind = s("kind") as RoundKind;
  const format = s("format") as Format;
  if (!ROUND_KINDS.includes(kind)) return { error: "Choose what kind of round it is." };
  if (!FORMATS.includes(format)) return { error: "Choose how the round happens." };
  const theirTz = s("theirTz", 60);
  if (theirTz && !isTimeZone(theirTz)) return { error: `"${theirTz}" isn't a time zone name. Use one like Europe/London or America/New_York, or leave it blank.` };
  const date = s("date", 10);
  const time = s("time", 5);
  if ((date || time) && !(date && time)) return { error: "Give both the date and the time, or neither (for a take-home with no fixed time)." };
  if (!date && kind !== "take_home" && format !== "written" && format !== "one_way_video") return { error: "Give the date and time of the round." };
  const decisionBy = s("decisionBy", 10);
  if (decisionBy && !/^\d{4}-\d{2}-\d{2}$/.test(decisionBy)) return { error: "The decision date should look like 2026-12-15." };
  const hours = f.get("hours") ? Math.max(0, Math.min(200, Number(f.get("hours")) || 0)) : null;
  return { kind, format, date, time, minutes: Math.max(5, Math.min(480, Number(f.get("minutes")) || 45)), theirTz, who: s("who"), decisionBy, hours, paid: f.get("paid") === "on", notes: s("notes", 2000) };
}

// --- Calendar file (RFC 5545) ------------------------------------------------------

const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const icsTime = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
/** Lines longer than 75 octets are folded with CRLF + space. */
function fold(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let cur = "";
  let len = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (len + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
      len = 0;
    }
    cur += ch;
    len += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

/** One event, no attendees and no alarms: it goes into the candidate's own calendar only. */
export function icsEvent(o: { uid: string; start: Date; minutes: number; summary: string; description: string; now?: Date }): string {
  const end = new Date(o.start.getTime() + o.minutes * 60000);
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//JobHunter//Interview//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${o.uid}`,
    `DTSTAMP:${icsTime(o.now ?? new Date())}`,
    `DTSTART:${icsTime(o.start)}`,
    `DTEND:${icsTime(end)}`,
    `SUMMARY:${icsText(o.summary)}`,
    `DESCRIPTION:${icsText(o.description)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ]
    .map(fold)
    .join("\r\n")
    .concat("\r\n");
}

// --- Likely questions --------------------------------------------------------------

export type Prompt = {
  key: string; // stable id for saving your notes against it
  group: "posting" | "gap" | "remote" | "general";
  question: string;
  /** Where it comes from: a posting line, a CV line, or "most interviews". */
  source: { kind: "posting" | "cv" | "general"; quote: string | null };
  hint: string | null;
};

const RESP_HEAD =
  /^((key |your |main |core )?responsibilities|(key )?accountabilities|duties|what you('ll| will)? (do|be doing|work on|own)|what your (day|days|week) (will )?look(s)? like|a (typical )?day in the life|in this role,? you('ll| will)?|day[- ]to[- ]day|your (mission|impact|day[- ]to[- ]day)|the role|about the role|role overview|you will)[\s:.]*$/i;
const ANY_HEAD = /^[A-Z][^.!?]{2,60}:?$/;
const BULLET = /^[•●▪◦\-*–]\s*/;
const keyOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(0, 120);

/** Bullets under the posting's "Responsibilities" / "What you'll do" heading (bullets only, when the section has any). */
export function responsibilities(text: string, max = 5): string[] {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    if (!RESP_HEAD.test(lines[i].replace(BULLET, "")) || lines[i].length > 70) continue;
    const section: { text: string; bullet: boolean }[] = [];
    for (const l of lines.slice(i + 1)) {
      const bare = l.replace(BULLET, "");
      if (!BULLET.test(l) && bare.length < 70 && ANY_HEAD.test(bare)) break; // the next heading
      if (/^[A-Z][a-z]+:\s/.test(bare) && bare.length < 120) continue; // "Location: …" label lines
      section.push({ text: bare.replace(/[.;]$/, ""), bullet: BULLET.test(l) });
    }
    // Under a general heading ("About the role") only bullet points count; paragraphs there describe the company.
    const general = /^(the role|about the role|role overview|you will)\b/i.test(lines[i].replace(BULLET, ""));
    const pick = section.some((x) => x.bullet) ? section.filter((x) => x.bullet) : general ? [] : section;
    const out = pick.map((x) => x.text).filter((t) => t.length >= 25 && t.length <= 260).slice(0, max);
    if (out.length) return out;
  }
  return [];
}

export function likelyQuestions(o: { company: string; title: string; text: string; evidence: Evidence[]; hasPostedPay: boolean }): Prompt[] {
  const out: Prompt[] = [];
  const add = (p: Omit<Prompt, "key">) => {
    const key = keyOf(`${p.group} ${p.question}`);
    if (!out.some((x) => x.key === key)) out.push({ ...p, key });
  };

  for (const e of o.evidence.filter((x) => x.level !== "mentioned")) {
    if (e.status === "met")
      add({ group: "posting", question: `Tell me about a time you used ${e.requirement}.`, source: { kind: "posting", quote: e.postingQuote }, hint: e.cvQuote ? `Your CV: "${e.proof?.line ?? e.cvQuote}". Build the answer on that.` : null });
    else if (e.status === "partial")
      add({ group: "posting", question: `How much have you worked with ${e.requirement}?`, source: { kind: "posting", quote: e.postingQuote }, hint: `Your CV only partly shows this${e.cvQuote ? ` ("${e.cvQuote}")` : ""}. Say exactly how much you've done; don't round up.` });
    else if (e.level === "must")
      add({ group: "gap", question: `They may ask about ${e.requirement}.`, source: { kind: "posting", quote: e.postingQuote }, hint: "It isn't on your CV. Say so plainly, then say what's closest that you have done and how you'd get up to speed. Never claim it." });
  }
  for (const r of responsibilities(o.text))
    add({ group: "posting", question: `How would you approach this part of the job: "${r}"?`, source: { kind: "posting", quote: r }, hint: "Answer with what you've done that's closest, then how you'd do it here." });

  const remote = sentences(o.text).find((s) => /\b(async(hronous)?|time ?zones?|distributed|remote[- ]first|fully remote|written communication)\b/i.test(s));
  add({
    group: "remote",
    question: "How do you work with a team that isn't in your time zone?",
    source: remote ? { kind: "posting", quote: remote } : { kind: "general", quote: null },
    hint: "Give your real working hours and overlap, and one example of handing work over in writing.",
  });

  const general: [string, string][] = [
    ["Tell me about yourself.", "Two minutes: what you do now, one result from your CV that fits this job, and why this role is the next step."],
    [`Why ${o.company}?`, "Something specific from their own site or product, in your words. Generic praise is the most common weak answer."],
    ["Why are you looking to move?", "Forward-looking and short. Don't criticise a current or past employer."],
    [
      "What are your salary expectations?",
      o.hasPostedPay
        ? "The posting gives a range: you can say you're comfortable within it and ask how they place people in it. You don't have to give your current or past pay: several US states ban the question, and so do the EU pay-transparency rules where they're in force."
        : "Ask for the range first. You don't have to give your current or past pay: several US states ban the question, and so do the EU pay-transparency rules where they're in force.",
    ],
    ["Do you have any questions for us?", "Always yes. See the questions to ask below."],
  ];
  for (const [q, hint] of general) add({ group: "general", question: q, source: { kind: "general", quote: null }, hint });
  return out;
}

export const QUESTIONS_TO_ASK = [
  "What would a great first 90 days look like in this role?",
  "How does the team work across time zones day to day?",
  "What's the biggest challenge the team is working on right now?",
  "How is success measured for this role?",
  "What are the next steps, and when should I expect to hear back?",
];

// --- Defend every claim ------------------------------------------------------------

export type Drill = { role: string; line: string; prompts: string[] };

/** For each bullet in the CV you sent: the follow-ups an interviewer will ask about it. */
export function claimDrill(doc: CvDoc, knownTools: string[]): Drill[] {
  const out: Drill[] = [];
  for (const r of doc.experience) {
    const role = [r.title, r.employer].filter(Boolean).join(" at ");
    for (const b of r.bullets) {
      const prompts = ["Walk me through exactly what you did here, step by step."];
      const nums = b.match(/\d[\d,.]*\s?%?|\b\d+x\b/g);
      if (nums) prompts.push(`How did you measure ${nums[0].trim()}? What was it before, and how do you know the change was yours?`);
      const tools = knownTools.filter((t) => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(b));
      if (tools.length) prompts.push(`What did you personally do in ${tools[0]}? Could you show me?`);
      if (/\b(led|managed|owned|launched|built|designed|created|drove)\b/i.test(b)) prompts.push("Who else worked on it, and which part was yours alone?");
      if (r.employer) prompts.push(`If we called your manager at ${r.employer}, what would they say about this?`);
      out.push({ role, line: b, prompts });
    }
  }
  for (const p of doc.projects ?? []) {
    for (const l of p.lines) {
      const prompts = ["Walk me through how it works, and what you built yourself.", "Can you show me the code or a demo?"];
      const nums = l.match(/\d[\d,.]*\s?%?|\b\d+x\b/g);
      if (nums) prompts.push(`How did you arrive at ${nums[0].trim()}?`);
      if (p.tools.length) prompts.push(`Why ${p.tools.slice(0, 2).join(" and ")}? What would you change now?`);
      prompts.push("Who uses it, and what did you learn from them?");
      out.push({ role: `Project: ${p.name}`, line: l, prompts });
    }
  }
  return out;
}

// --- Stories (STAR) ---------------------------------------------------------------------

export type Story = { title: string; situation: string; task: string; action: string; result: string; sourceLine: string; sourceRole: string };

/** A story starts from a real CV line. The result is that line; the rest is yours to fill. */
export function storyFromLine(line: string, role: string): Story {
  return {
    title: line.length > 70 ? `${line.slice(0, 67).replace(/\s+\S*$/, "")}…` : line,
    situation: "[Where were you, and what was going on?]",
    task: "[What did you need to achieve?]",
    action: "[What did you do, step by step? Say \"I\", not \"we\".]",
    result: line,
    sourceLine: line,
    sourceRole: role,
  };
}

/** The fact lock, applied to a story: numbers and tools must be on your CV; no blanks. */
export function storyChecks(s: Story, cv: CvParse & { text: string }, profile: Profile): Flag[] {
  const text = [s.situation, s.task, s.action, s.result].join("\n\n");
  const flags = factLock({ kind: "letter", text, cv, profile, allowed: [s.sourceRole] }).filter((f) => f.id !== "signoff");
  if (/\bwe\b/i.test(s.action) && !/\bI\b/.test(s.action))
    flags.push({ id: "we", severity: "warn", title: "The action says \"we\" but never \"I\"", why: "Interviewers want your part. Say what you did yourself, and name the team only for context." });
  return flags.map((f) => (f.id === "blank" ? { ...f, why: "Text in [square brackets] is a prompt. Write your own words before you rehearse this story." } : f));
}

// --- Practice ------------------------------------------------------------------------

export const PRACTICE_CHECKS = [
  "I answered the question that was asked",
  "I used one specific example",
  "I said what I did, not only what \"we\" did",
  "I gave the result, with a number if my CV has one",
  "I kept it under two minutes",
];

// --- Rules for the round -----------------------------------------------------------------

/** What the employer allows during interviews (AFT-08). Default: no AI help unless they say so. */
export function aiRule(p: AiPolicy | null | undefined): { tone: "bad" | "warn" | "good"; text: string; quote: string | null } {
  if (!p || p.stance === "unknown")
    return { tone: "warn", text: "The posting doesn't say whether AI tools are allowed in interviews. Assume they aren't, and ask before using anything during an assessment.", quote: null };
  if (p.stance === "allows")
    return { tone: "good", text: "The employer says AI tools are allowed in some form. Check which rounds before using any, and practise explaining how you use them.", quote: p.quote };
  return { tone: "bad", text: "The employer restricts AI use. Don't use AI tools during interviews or assessments; using them can end the process.", quote: p.quote };
}

export const FORMAT_TIPS: Record<Format, string[]> = {
  video: ["Test the link, camera and microphone the day before.", "Have your ID nearby: remote employers increasingly check identity on camera.", "Keep your CV and your story notes open, but don't read from them."],
  phone: ["Stand or sit somewhere quiet with good signal.", "Keep your CV and story notes in front of you."],
  in_person: ["Plan the journey with time to spare.", "Bring your ID and a printed CV."],
  one_way_video: ["You'll usually get a short time to think, then a fixed time to answer, often with no retake. Practise with the timer below.", "Look at the camera, not the screen."],
  ai_interviewer: ["Answer the question asked, in full sentences: the software scores the transcript.", "It's fine to ask the employer for a human interviewer if you'd prefer; some will offer one."],
  written: ["Ask how long they expect it to take and whether it's paid if it's long.", "Say in a note which parts you did and any tools you used."],
};

/** Unpaid work requests (over half of surveyed job seekers have had one). */
export function takeHomeWarning(hours: number | null, paid: boolean): string | null {
  if (paid || hours == null) return null;
  if (hours > 4) return `An unpaid assignment of about ${hours} hours is a lot. It's reasonable to ask whether it's paid, or to offer a shorter version. Real client work, unpaid, is a red flag.`;
  return null;
}

export const QUESTIONS_THEY_SHOULDNT_ASK: [string, string][] = [
  ["Your age or date of birth", "\"I meet the age requirements for the job.\""],
  ["Marriage, children or plans for a family", "\"Nothing will affect my ability to do this job.\""],
  ["Religion, ethnicity or sexual orientation", "\"I'd rather keep the focus on the role. Can I tell you about…\""],
  ["Health or disability, beyond whether you can do the job", "\"I can do the job as described. If I ever need an adjustment, I'll let you know.\""],
  ["Your current or past salary (banned in several US states, and under EU pay-transparency rules where in force)", "\"I'd rather focus on the range for this role. What is it?\""],
];

// --- After the round ------------------------------------------------------------------

/** Check in one business day after their stated decision date, or ten business days after the round. */
export function checkInDue(roundAt: Date, decisionBy: Date | null): Date {
  return decisionBy ? addBusinessDays(decisionBy, 1) : addBusinessDays(roundAt, 10);
}

function signature(cv: CvParse): string {
  return cv.contact.name ?? "[Your name]";
}

export function thankYouNote(o: { company: string; title: string; who: string | null; cv: CvParse }): string {
  const first = o.who?.split(/[,;]/)[0]?.trim().split(/\s+/)[0];
  return [
    first ? `Hi ${first},` : `Hi ${o.company} team,`,
    "",
    `Thank you for your time today talking about the ${o.title} role. [One specific thing you discussed that you found interesting.]`,
    "",
    "[Optional: one line adding something you didn't get to say, from your CV.]",
    "",
    "Best,",
    signature(o.cv),
  ].join("\n");
}

export function checkInNote(o: { company: string; title: string; who: string | null; cv: CvParse }): string {
  const first = o.who?.split(/[,;]/)[0]?.trim().split(/\s+/)[0];
  return [
    first ? `Hi ${first},` : `Hi ${o.company} team,`,
    "",
    `I wanted to check in on the ${o.title} role after our conversation. I'm still very interested, and happy to send anything else that would help.`,
    "",
    "Best,",
    signature(o.cv),
  ].join("\n");
}

/** The same fact lock as other notes, minus "you didn't fill the optional line". */
export function afterNoteChecks(body: string, cv: CvParse & { text: string }, profile: Profile, allowed: string[]): Flag[] {
  return factLock({ kind: "letter", text: body, cv, profile, allowed }).map((f) =>
    f.id === "blank" ? { ...f, why: "Text in [square brackets] is a prompt. Write your own words, or delete the line, before you send it." } : f,
  );
}
