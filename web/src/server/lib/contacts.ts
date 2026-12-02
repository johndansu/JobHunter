import { strFromU8, unzipSync } from "fflate";
import { factLock, authenticityLint, type Flag } from "./checks";
import { letterConsistency, parseCsv } from "./consistency";
import type { CvParse } from "./cv";
import { categorize, normCompany } from "./normalize";
import type { Profile } from "./profile";

/**
 * Warm paths (AFT-06): people the candidate already knows, from files they
 * export themselves (LinkedIn connections, a contacts CSV, vCards). Never
 * scraped, never messaged by the app. Only name, employer, role and the date
 * you connected are kept; email addresses, phone numbers and profile links are
 * dropped on import.
 */

export type ContactSource = "linkedin" | "csv" | "vcard";
export type ContactIn = { name: string; company: string; position: string; connectedOn: string | null; source: ContactSource };
export type ContactRead = { contacts: ContactIn[]; dropped: { emails: number; phones: number; links: number }; skipped: number; files: string[] };

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

/** "12 Mar 2021", "2021-03-12", "Mar 12, 2021" → "2021-03-12"; anything else → null. */
export function isoDate(s: string): string | null {
  const t = s.trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?\s+(\d{4})$/);
  if (m && MONTHS[m[2].toLowerCase()]) return `${m[3]}-${String(MONTHS[m[2].toLowerCase()]).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = t.match(/^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})$/);
  if (m && MONTHS[m[1].toLowerCase()]) return `${m[3]}-${String(MONTHS[m[1].toLowerCase()]).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  return null;
}

const clean = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, 200);

type Headers = { name?: number; first?: number; last?: number; company?: number; position?: number; connected?: number; email: number[]; phone: number[]; link: number[] };

function headerMap(head: string[]): Headers {
  const h: Headers = { email: [], phone: [], link: [] };
  head.forEach((raw, i) => {
    const c = raw.trim().toLowerCase();
    if (/^(name|full name|display name|contact name)$/.test(c)) h.name ??= i;
    else if (/^(first name|given name|first)$/.test(c)) h.first ??= i;
    else if (/^(last name|family name|surname|last)$/.test(c)) h.last ??= i;
    else if (/^(company|company name|organi[sz]ation|organi[sz]ation name|organi[sz]ation 1 - name|employer|current company)$/.test(c)) h.company ??= i;
    else if (/^(position|title|job title|role|organi[sz]ation title|organi[sz]ation 1 - title|current title|headline)$/.test(c)) h.position ??= i;
    else if (/^(connected on|connected|date connected)$/.test(c)) h.connected ??= i;
    else if (/e-?mail/.test(c)) h.email.push(i);
    else if (/phone|mobile|tel/.test(c)) h.phone.push(i);
    else if (/^(url|profile url|website|linkedin|web page|link)/.test(c)) h.link.push(i);
  });
  return h;
}

function fromCsv(text: string, source: ContactSource, out: ContactRead) {
  const rows = parseCsv(text);
  // LinkedIn's Connections.csv starts with a few lines of notes before the header row.
  const at = rows.findIndex((r) => {
    const h = headerMap(r);
    return (h.name != null || h.first != null) && (h.company != null || h.position != null);
  });
  if (at < 0) return false;
  const h = headerMap(rows[at]);
  for (const r of rows.slice(at + 1)) {
    const name = clean(h.name != null ? r[h.name] : [h.first != null ? r[h.first] : "", h.last != null ? r[h.last] : ""].join(" "));
    const company = clean(h.company != null ? r[h.company] : "");
    if (!name || !company) {
      out.skipped++;
      continue;
    }
    out.dropped.emails += h.email.filter((i) => clean(r[i])).length;
    out.dropped.phones += h.phone.filter((i) => clean(r[i])).length;
    out.dropped.links += h.link.filter((i) => clean(r[i])).length;
    out.contacts.push({ name, company, position: clean(h.position != null ? r[h.position] : ""), connectedOn: h.connected != null ? isoDate(r[h.connected] ?? "") : null, source });
  }
  return true;
}

const unescapeV = (s: string) => s.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1");

function fromVcf(text: string, out: ContactRead) {
  const unfolded = text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "");
  for (const card of unfolded.split(/BEGIN:VCARD/i).slice(1)) {
    const field = (key: string) => {
      const m = card.match(new RegExp(`^(?:item\\d+\\.)?${key}(?:;[^:\\n]*)?:(.*)$`, "im"));
      return m ? unescapeV(m[1]) : "";
    };
    const n = field("N").split(";");
    const name = clean(field("FN") || [n[1], n[0]].filter(Boolean).join(" "));
    const company = clean(field("ORG").split(";")[0]);
    if (!name || !company) {
      out.skipped++;
      continue;
    }
    out.dropped.emails += (card.match(/^(?:item\d+\.)?EMAIL/gim) ?? []).length;
    out.dropped.phones += (card.match(/^(?:item\d+\.)?TEL/gim) ?? []).length;
    out.dropped.links += (card.match(/^(?:item\d+\.)?URL/gim) ?? []).length;
    out.contacts.push({ name, company, position: clean(field("TITLE") || field("ROLE")), connectedOn: null, source: "vcard" });
  }
}

/** Read contacts from the files the candidate uploads. Other files inside a LinkedIn ZIP are never opened. */
export function readContacts(files: { name: string; bytes: Uint8Array }[]): ContactRead {
  const out: ContactRead = { contacts: [], dropped: { emails: 0, phones: 0, links: 0 }, skipped: 0, files: [] };
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) {
      const unz = unzipSync(f.bytes, { filter: (x) => /(^|\/)connections\.csv$/i.test(x.name) });
      for (const [n, b] of Object.entries(unz)) if (fromCsv(strFromU8(b), "linkedin", out)) out.files.push(`${f.name} › ${n.split("/").pop()}`);
    } else if (/\.vcf$/i.test(f.name)) {
      fromVcf(strFromU8(f.bytes), out);
      out.files.push(f.name);
    } else if (/\.csv$/i.test(f.name)) {
      if (fromCsv(strFromU8(f.bytes), /connections/i.test(f.name) ? "linkedin" : "csv", out)) out.files.push(f.name);
    }
  }
  // The same person twice (two files, or a re-export): keep one.
  const seen = new Set<string>();
  out.contacts = out.contacts.filter((c) => {
    const k = `${c.name.toLowerCase()}|${companyKey(c.company)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return out;
}

// --- Matching people to employers -------------------------------------------

/** Words that don't distinguish one company from another ("Grafana Labs" = "Grafana"). */
const GENERIC = /\s+(labs?|technologies|technology|tech|platforms?|group|holdings?|global|international|hq|software|systems|solutions|digital|online|io|app|apps|ai|studios?|ventures|worldwide)$/;
/** Not an employer anyone can refer you to. */
const NOT_EMPLOYER = /^(self( |-)?employed|freelance\w*|independent\w*|stealth( startup| mode)?|confidential|consultant|contractor|various|none|n a|na|unemployed|student|retired|open to work|looking for \w+|career break|my own company|own business)$/;

/** The key used to say "same employer". Whole names only: "Meta" never matches "MetaMask". */
export function companyKey(company: string): string {
  let k = normCompany(company).replace(/^the\s+/, "");
  for (let i = 0; i < 2; i++) {
    const shorter = k.replace(GENERIC, "");
    if (shorter.length >= 3) k = shorter;
  }
  return NOT_EMPLOYER.test(k) || k.length < 2 ? "" : k;
}

export const sameEmployer = (a: string, b: string) => {
  const x = companyKey(a);
  return !!x && x === companyKey(b);
};

export type Closeness = "close" | "know" | "barely";
export const CLOSENESS_LABEL: Record<Closeness, string> = {
  close: "Knows my work well",
  know: "We know each other",
  barely: "Barely know them",
};

export type RankedContact<T> = T & { score: number; reasons: string[] };

/**
 * Who to ask first: someone in the same line of work as the job, who knows you.
 * Same-function referrals are interviewed and hired more often (Ashby), and the
 * person has to be able to say something true about you.
 */
/** Words that say what someone does, not how senior they are. */
const ROLE_NOISE = /^(senior|sr|junior|jr|lead|leader|head|chief|principal|staff|manager|management|director|vp|vice|president|team|of|and|the|for|to|in|at|specialist|associate|assistant|officer|executive|ii|iii|iv|i|remote|global|emea|apac|americas|intern|coordinator|representative|partner|analyst|consultant)$/;
const roleWords = (s: string) => new Set(s.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2 && !ROLE_NOISE.test(w)));

/** Same line of work: the same job category, or a shared word that names the work ("support", "payroll"). */
export function sameArea(position: string, job: { category: string; title: string }): boolean {
  if (!position) return false;
  const area = categorize(position);
  if (area !== "Other" && area === job.category) return true;
  const t = roleWords(job.title);
  return [...roleWords(position)].some((w) => t.has(w));
}

export function rankContacts<T extends { position: string; closeness: Closeness | null; connectedOn: string | null }>(people: T[], job: { category: string; title: string }, now = new Date()): RankedContact<T>[] {
  return people
    .map((p) => {
      const reasons: string[] = [];
      let score = 0;
      if (sameArea(p.position, job)) {
        score += 3;
        reasons.push("Does similar work to this job");
      }
      const tie = { close: [3, "Knows your work well"], know: [2, "You know each other"], barely: [-1, "You barely know them: ask about the team, not for a referral"] } as const;
      if (p.closeness) {
        score += tie[p.closeness][0];
        reasons.push(tie[p.closeness][1]);
      }
      if (p.connectedOn) {
        const years = (now.getTime() - Date.parse(p.connectedOn)) / (365.25 * 86_400_000);
        if (years >= 2) {
          score += 0.5;
          reasons.push(`Connected for ${Math.floor(years)} years`);
        }
      }
      return { ...p, score, reasons };
    })
    .sort((a, b) => b.score - a.score);
}

/** Employers on the candidate's CV (and their own profile export), for "You worked here" (AFT-05). */
export function formerEmployer(company: string, cv: CvParse | null, otherRoles: { employer: string }[] = []): string | null {
  const key = companyKey(company);
  if (!key) return null;
  const hit = [...(cv?.roles ?? []).map((r) => r.employer ?? ""), ...otherRoles.map((r) => r.employer)].find((e) => e && companyKey(e) === key);
  return hit ?? null;
}

// --- The note you send yourself ------------------------------------------------

export const NOTES_PER_JOB = 3;
export type NoteKind = "referral" | "chat";

const firstName = (name: string) => name.split(/\s+/)[0];

/**
 * A short, honest note for you to send yourself (LinkedIn message, WhatsApp,
 * email). Built only from your CV and the job; the [blanks] are things only you
 * know. "chat" asks about the team without asking for a referral.
 */
export function draftNote(o: { contact: { name: string }; job: { company: string; title: string; url: string }; cv: CvParse; kind: NoteKind }): string {
  const latest = o.cv.roles[0];
  const now = latest && (latest.current || /present|current|now/i.test(latest.end ?? ""));
  const me = latest
    ? `I'm ${now ? "currently working" : "most recently worked"} as ${latest.title}${latest.employer ? ` at ${latest.employer}` : ""}. [Add one specific result from your CV that fits this role.]`
    : "[Say in one sentence what you do, with one specific result from your CV.]";
  const ask =
    o.kind === "referral"
      ? "Would you be open to a quick chat about the team? If you think I'd be a good fit, I'd be grateful for a referral, but no pressure at all."
      : "Would you be open to a quick chat about what it's like on the team? I'd value your view before I apply.";
  return [
    `Hi ${firstName(o.contact.name)},`,
    "",
    "[One line on how you know each other, or when you last spoke.]",
    "",
    `I saw that ${o.job.company} is hiring a ${o.job.title}: ${o.job.url}`,
    me,
    "",
    ask,
    "",
    "Thanks,",
    o.cv.contact.name ?? "[Your name]",
  ].join("\n");
}

/** The same fact lock as letters and emails, plus checks that suit a personal note. */
export function noteChecks(o: { body: string; cv: CvParse & { text: string }; profile: Profile; contact: { name: string; company: string; position: string }; job: { company: string; title: string; url: string; text: string } }): Flag[] {
  const allowed = [o.job.title, o.job.company, o.job.url, o.contact.name, o.contact.company, o.contact.position];
  const flags: Flag[] = [
    ...factLock({ kind: "letter", text: o.body, cv: o.cv, profile: o.profile, allowed }).map((f) =>
      f.id === "blank" ? { ...f, why: "Text in [square brackets] is a prompt for you to write. Replace it with your own words before you send the note." } : f,
    ),
    ...letterConsistency(o.body, o.cv, o.job.company).filter((f) => f.id !== "signoff" || !/\[Your name\]/.test(o.body)),
    ...authenticityLint({ letterText: o.body, jobText: o.job.text, locale: null, ownWriting: o.cv.summary, allowed: [o.job.title, o.job.company] }),
  ];
  const words = o.body.replace(/\[[^\]]*\]/g, " ").split(/\s+/).filter(Boolean).length;
  if (words > 150) flags.push({ id: "length", severity: "warn", title: `The note is ${words} words`, why: "Keep a note to someone you know under about 120 words. They can ask for more; a long message is easy to put off." });
  if (!new RegExp(`\\b${firstName(o.contact.name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(o.body.split("\n")[0] ?? ""))
    flags.push({ id: "greeting", severity: "warn", title: "The note doesn't greet them by name", why: "A note that could go to anyone reads as a mass message, even to people who know you." });
  return flags;
}
