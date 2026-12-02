import { seniorityOf } from "./normalize";
import { canonicalSkill, findSkills } from "./skills";

/**
 * Rule-based CV reader (no-AI mode, D-16). It pre-fills the profile form; the
 * candidate confirms everything. Every extracted item keeps the CV line it came
 * from (PROF-02), and dates/years are computed in code (PROF-03).
 */

export type CvRole = { title: string; employer: string | null; start: string | null; end: string | null; current: boolean; months: number | null; quote: string; flags: string[]; bullets: string[] };
export type CvContact = { name: string | null; email: string | null; phone: string | null; location: string | null; links: string[] };
export type CvProject = { name: string; tools: string[]; lines: string[]; quote: string };
export type CvParse = {
  roles: CvRole[];
  /** A "Projects" section, kept apart from jobs so it never counts as work experience. */
  projects: CvProject[];
  skills: { skill: string; quote: string }[];
  education: { text: string }[];
  languages: { language: string; level: string | null; quote: string }[];
  totalYears: number | null;
  seniorityGuess: string | null;
  warnings: string[];
  summary: string | null;
  contact: CvContact;
  /** Invisible characters or look-alike letters found in the file (DOC-06). */
  hidden: string[];
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_RE = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DATE = `(?:${MONTH_RE}\\.?\\s+\\d{4}|\\d{1,2}\\s*/\\s*\\d{4}|\\d{4})`;
const RANGE_RE = new RegExp(`(${DATE})\\s*(?:-|–|—|to|until)\\s*(${DATE}|present|current|now|date|ongoing)`, "i");

const SECTION_RE = /^(?:(?:selected|key|personal|featured|relevant|side|notable|other|recent|open[- ]source)\s+)?(work experience|professional experience|relevant experience|experience|employment history|employment|career history|work history|education|academic background|qualifications|skills|technical skills|core skills|key skills|competencies|languages|certifications|certificates|licenses( (and|&) certifications)?|summary|profile|professional summary|about me|projects|portfolio|volunteer(ing)?( experience)?|references|awards|interests)\s*:?$/i;

/** A line that reads like a heading, title or name, not a sentence. */
const titleLike = (l: string) => l.length > 1 && l.length < 75 && !/[.!?;:,]$/.test(l) && /^[\p{Lu}\d]/u.test(l) && !/^[•\-*–▪●◦]/.test(l);
/** "Northfield Mills Limited", "Federal Ministry of Digital Services", "Independent – Various Clients". */
function properNoun(l: string): boolean {
  const words = l.split(/[\s–—|·]+/).filter((w) => /\p{L}/u.test(w) && !/^(of|and|the|for|in|at|de|&)$/i.test(w));
  return titleLike(l) && words.length > 0 && words.length <= 8 && words.filter((w) => /^[\p{Lu}\d]/u.test(w)).length / words.length >= 0.75;
}
/** "Lagos, Nigeria", "Lagos, Nigeria (Remote)", "Remote", "Hybrid – London". */
const LOCATION_LINE = /^(?:(?:remote|hybrid|on-?site)\b[^.]{0,30}|[\p{L} .'-]{2,40},\s*[\p{L} .'-]{2,40}(?:\s*\([^)]{2,20}\))?)$/iu;
/** Sub-headings inside a skills section ("Databases", "DevOps & Tooling"), not skills. */
const SKILL_GROUP = /^(programming languages|languages|databases?|backend( engineering)?|frontend( engineering)?|devops( (&|and) tooling)?|tools( (&|and) technologies)?|technologies|frameworks( (&|and) libraries)?|libraries|cloud( (&|and) devops)?|engineering practices|practices|soft skills|other|methodologies|platforms|testing|mobile|design|data)$/i;

/**
 * Undo line wrapping from PDF text: a line that stops mid-sentence continues on the
 * next one ("…deployment and" + "maintenance."). Headings and date lines are left alone.
 */
function unwrap(lines: string[]): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const prev = out.at(-1);
    const continues =
      prev != null &&
      !SECTION_RE.test(prev) &&
      !RANGE_RE.test(line) &&
      !/^[•\-*–▪●◦]/.test(line) &&
      (/^[\p{Ll}(]/u.test(line) ||
        /[-&/,(]$/.test(prev) ||
        (prev.split("(").length > prev.split(")").length && /\)/.test(line)) ||
        // A long line cut mid-sentence, continuing with a number: "…across" + "72 patterns, and …"
        (prev.length >= 70 && /^\d/.test(line) && /[\p{Ll},]$/u.test(prev) && !titleLike(line)));
    if (continues && !/[.!?:]$/.test(prev)) out[out.length - 1] = `${prev}${/-$/.test(prev) ? "" : " "}${line}`;
    else out.push(line);
  }
  return out;
}

/** Parse "Mar 2021", "03/2021" or "2021" into a month index (months since year 0). */
export function toMonth(d: string, isEnd: boolean): number | null {
  const s = d.trim().toLowerCase();
  if (/^(present|current|now|date|ongoing)$/.test(s)) {
    const n = new Date();
    return n.getUTCFullYear() * 12 + n.getUTCMonth();
  }
  const m1 = s.match(new RegExp(`^(${MONTH_RE})\\.?\\s+(\\d{4})$`, "i"));
  if (m1) return Number(m1[2]) * 12 + MONTHS.indexOf(m1[1].slice(0, 3));
  const m2 = s.match(/^(\d{1,2})\s*\/\s*(\d{4})$/);
  if (m2) return Number(m2[2]) * 12 + Math.min(11, Math.max(0, Number(m2[1]) - 1));
  const m3 = s.match(/^(\d{4})$/);
  if (m3) return Number(m3[1]) * 12 + (isEnd ? 11 : 0);
  return null;
}

/** Total experience in years from role intervals, merging overlaps (rounded to 0.5). */
export function totalYears(intervals: [number, number][]): number | null {
  const valid = intervals.filter(([a, b]) => b >= a).sort((x, y) => x[0] - y[0]);
  if (!valid.length) return null;
  let months = 0;
  let [cs, ce] = valid[0];
  for (const [s, e] of valid.slice(1)) {
    if (s <= ce + 1) ce = Math.max(ce, e);
    else {
      months += ce - cs + 1;
      [cs, ce] = [s, e];
    }
  }
  months += ce - cs + 1;
  return Math.round((months / 12) * 2) / 2;
}

function splitTitleEmployer(text: string): { title: string; employer: string | null } {
  const t = text.replace(/[|•·]+/g, "|").replace(/\s{2,}/g, " ").trim().replace(/^[,|–—-]+|[,|–—-]+$/g, "").trim();
  const at = t.match(/^(.+?)\s+(?:at|@)\s+(.+)$/i);
  if (at) return { title: at[1].trim(), employer: at[2].trim() };
  const parts = t.split(/\s+[|–—]\s+|\s+-\s+|,\s+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) return { title: parts[0], employer: parts[1] };
  return { title: t, employer: null };
}

const LEVEL_WORDS: [RegExp, string][] = [
  [/\bnative|mother tongue|first language\b/i, "C2"],
  [/\bc2\b|\bproficient\b|\bbilingual\b/i, "C2"],
  [/\bc1\b|\bfluent\b|\badvanced\b/i, "C1"],
  [/\bb2\b|\bprofessional|upper[- ]intermediate|working proficiency\b/i, "B2"],
  [/\bb1\b|\bintermediate\b|\bconversational\b/i, "B1"],
  [/\ba2\b|\bbasic\b|\belementary\b/i, "A2"],
  [/\ba1\b|\bbeginner\b/i, "A1"],
];
const LANG_NAMES = /\b(English|French|Spanish|Portuguese|German|Italian|Dutch|Arabic|Mandarin|Chinese|Japanese|Korean|Hindi|Russian|Polish|Turkish|Swahili|Yoruba|Igbo|Hausa|Amharic|Swedish|Greek|Hebrew|Ukrainian|Romanian|Tagalog|Indonesian)\b/g;

export function parseCvText(raw: string): CvParse {
  const lines = unwrap(raw.replace(/\r/g, "").split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean));
  const warnings: string[] = [];
  let section = "";
  const roles: CvRole[] = [];
  const projects: CvProject[] = [];
  const education: { text: string }[] = [];
  const languages: CvParse["languages"] = [];
  const explicitSkills: { skill: string; quote: string }[] = [];
  const summary: string[] = [];
  const bulletLine = new Map<number, { role: number; idx: number }>(); // line index -> where it was filed

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length <= 40 && SECTION_RE.test(line.replace(/[:\-–]+$/, "").trim())) {
      section = line.toLowerCase();
      continue;
    }
    if (/project|portfolio/.test(section)) {
      // "Live · GitHub Name – What it is", then a tools line, then what it does.
      const name = line.replace(/^(?:(?:live|demo|github|code|website|link)\s*[·|•]?\s*)+/i, "").trim();
      const next = lines[i + 1] ?? "";
      const toolsLine = /,/.test(next) && !/[.!?]$/.test(next) && next.length < 120;
      // "Project name | Tool, Tool" on one line (the layout JobHunter's own CVs use).
      const header = line.match(/^([^|]{2,90}?)\s+\|\s+([^|]+)$/);
      if (header && !/^[•\-*–▪●◦]/.test(line) && !/[.!?]$/.test(line)) {
        projects.push({ name: header[1].replace(/^(?:(?:live|demo|github|code|website|link)\s*[·|•]?\s*)+/i, "").trim(), tools: header[2].split(/\s*[,;·]\s*/).map((t) => t.trim()).filter(Boolean), lines: [], quote: line });
      } else if (titleLike(line) && name && toolsLine) {
        projects.push({ name, tools: next.split(/\s*[,;·|]\s*/).map((t) => t.trim()).filter(Boolean), lines: [], quote: `${line}\n${next}` });
        i++;
      } else if (projects.length) projects[projects.length - 1].lines.push(line.replace(/^[•\-*–▪●◦]\s*/, ""));
      else if (titleLike(line)) projects.push({ name, tools: [], lines: [], quote: line });
      continue;
    }
    const range = line.match(RANGE_RE);
    if (range && !/education|academic|qualification/.test(section)) {
      const start = range[1];
      const end = range[2];
      const rest = line.replace(range[0], " ").replace(/[()]/g, " ").trim();
      // Title/employer are on the same line, on the line(s) just above the dates, or (dates first) just below.
      let src = rest.length >= 3 ? rest : "";
      let quote = line;
      const below: string[] = [];
      let skip = 0;
      if (src && properNoun(lines[i + 1] ?? "") && !RANGE_RE.test(lines[i + 1] ?? "") && !LOCATION_LINE.test(lines[i + 1] ?? "")) {
        // "2019 – 2020 Industrial Training – Software Development" / "Federal Ministry of …"
        src = `${rest} @@ ${lines[i + 1]}`;
        quote = `${line}\n${lines[i + 1]}`;
        skip = 1;
      }
      const aboveIsTitle = i > 0 && titleLike(lines[i - 1]) && !RANGE_RE.test(lines[i - 1]) && !SECTION_RE.test(lines[i - 1]) && !roles.some((r) => r.quote.includes(lines[i - 1]));
      if (!src && !aboveIsTitle) {
        // Dates first: optional location line, then the title, then the employer.
        let j = i + 1;
        if (LOCATION_LINE.test(lines[j] ?? "") && !SECTION_RE.test(lines[j] ?? "")) j++;
        if (titleLike(lines[j] ?? "") && !RANGE_RE.test(lines[j]) && !SECTION_RE.test(lines[j])) {
          below.push(lines[j]);
          if (properNoun(lines[j + 1] ?? "") && !RANGE_RE.test(lines[j + 1]) && !SECTION_RE.test(lines[j + 1]) && !LOCATION_LINE.test(lines[j + 1])) below.push(lines[j + 1]);
          src = below.length === 2 ? `${below[0]} @@ ${below[1]}` : below[0];
          quote = [line, ...lines.slice(i + 1, j + below.length)].join("\n");
          skip = j + below.length - 1 - i;
        }
      }
      if (!src && i > 0 && !RANGE_RE.test(lines[i - 1]) && !SECTION_RE.test(lines[i - 1])) {
        src = lines[i - 1];
        quote = `${lines[i - 1]}\n${line}`;
        if (i > 1 && !RANGE_RE.test(lines[i - 2]) && lines[i - 2].length < 80 && !SECTION_RE.test(lines[i - 2]) && !/[.!?]$/.test(lines[i - 2]) && !roles.some((r) => r.quote.includes(lines[i - 2]))) {
          src = `${lines[i - 2]} | ${lines[i - 1]}`;
          quote = `${lines[i - 2]}\n${quote}`;
        }
      }
      // Lines used as this role's title were filed as the previous role's bullets: take them back.
      for (const back of [i - 1, i - 2]) {
        const at = bulletLine.get(back);
        if (at && quote.includes(lines[back])) roles[at.role].bullets[at.idx] = "";
      }
      // "@@" marks a title and employer that sat on separate lines: no guessing from dashes.
      const { title, employer } = src.includes(" @@ ") ? { title: src.split(" @@ ")[0].trim(), employer: src.split(" @@ ")[1].trim() } : splitTitleEmployer(src || "Unknown role");
      const s = toMonth(start, false);
      const e = toMonth(end, true);
      const flags: string[] = [];
      if (s == null || e == null) flags.push("date not understood");
      if (!employer) flags.push("employer not found");
      if (!src) flags.push("title not found");
      roles.push({
        title, employer, start, end,
        current: /present|current|now|date|ongoing/i.test(end),
        months: s != null && e != null ? e - s + 1 : null,
        quote, flags, bullets: [],
      });
      i += skip;
      continue;
    }
    if (/education|academic|qualification/.test(section) && /\b(b\.?sc|bsc|b\.?a\b|ba\b|b\.?eng|b\.?tech|bachelor|m\.?sc|msc|mba|master|ph\.?d|doctor|hnd|ond|diploma|certificate|degree|nce\b|waec|neco)\b/i.test(line)) {
      education.push({ text: line });
      continue;
    }
    // The school on the line under the degree.
    if (/education|academic|qualification/.test(section) && education.length && /\b(university|college|polytechnic|institute|school|academy)\b/i.test(line) && !education.at(-1)!.text.includes("·")) {
      education[education.length - 1].text += ` · ${line}`;
      continue;
    }
    if (/language/.test(section) || /^languages?\s*:/i.test(line)) {
      for (const m of line.matchAll(LANG_NAMES)) {
        const after = line.slice(m.index!, m.index! + m[0].length + 30);
        const level = LEVEL_WORDS.find(([re]) => re.test(after))?.[1] ?? null;
        if (!languages.some((l) => l.language === m[1])) languages.push({ language: m[1], level, quote: line });
      }
      continue;
    }
    if (/summary|profile/.test(section)) {
      summary.push(line);
      continue;
    }
    if (roles.length && /experience|employment|work|career/.test(section)) {
      const r = roles.length - 1;
      bulletLine.set(i, { role: r, idx: roles[r].bullets.length });
      roles[r].bullets.push(line.replace(/^[•\-*–▪●◦]\s*/, ""));
      continue;
    }
    if (/skill|competenc/.test(section) || /^(skills|tools|technologies)\s*:/i.test(line)) {
      for (const part of line.replace(/^(skills|tools|technologies)\s*:/i, "").split(/[,;•|·]/)) {
        // "Python (Advanced)" → Python; "Databases" on its own is a sub-heading, not a skill.
        const p = part.replace(/\s*\((?:advanced|intermediate|foundational|beginner|basic|expert|proficient|working knowledge|[^)]*-\s*[^)]*)\)\s*$/i, "").trim();
        if (p.length >= 2 && p.length <= 40 && !SKILL_GROUP.test(p)) explicitSkills.push({ skill: canonicalSkill(p), quote: line });
      }
    }
  }

  // Overlapping roles are fine (counted once); flag them so the candidate can check.
  const intervals: [number, number][] = [];
  for (const r of roles) {
    const s = r.start ? toMonth(r.start, false) : null;
    const e = r.end ? toMonth(r.end, true) : null;
    if (s != null && e != null) {
      if (intervals.some(([a, b]) => s <= b && e >= a)) r.flags.push("overlaps another role");
      intervals.push([s, e]);
    }
  }

  const found = findSkills(raw);
  const skills = [...found];
  for (const e of explicitSkills) if (!skills.some((s) => s.skill.toLowerCase() === e.skill.toLowerCase())) skills.push(e);

  if (!roles.length) warnings.push("No job dates were found. If your CV uses an unusual layout, add your roles in the form.");
  if (lines.filter((l) => l.length < 25).length > lines.length * 0.6) warnings.push("Many very short lines: the CV may use columns, so check the extracted roles carefully.");
  const years = totalYears(intervals);
  const latest = roles.find((r) => r.current) ?? roles[0];
  let seniorityGuess = latest ? seniorityOf(latest.title) : null;
  if (!seniorityGuess && years != null) seniorityGuess = years >= 8 ? "Senior" : years >= 3 ? "Mid" : "Junior";

  for (const r of roles) r.bullets = r.bullets.filter(Boolean);

  const head = lines.slice(0, 6).join("  ");
  const email = raw.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)?.[0] ?? null;
  const phone = head.match(/(\+?\d[\d\s\-().]{7,}\d)/)?.[1]?.trim() ?? null;
  const links = [...new Set([...raw.matchAll(/\b(?:https?:\/\/)?(?:www\.)?(?:linkedin\.com\/in|github\.com|behance\.net|dribbble\.com)\/[A-Za-z0-9_\-/.]+/gi)].map((m) => m[0]))];
  const first = lines[0] ?? "";
  const name = /^[\p{L}'.\- ]{3,60}$/u.test(first) && first.split(" ").length <= 5 && !SECTION_RE.test(first) ? first : null;
  // "Lagos, Nigeria" on its own, or inside a contact line next to the email and phone.
  const location =
    lines.slice(1, 4).map((l) => l.split(/[·|•]/)[0].trim()).find((l) => /^[\p{L} .'-]+,\s*[\p{L} .'-]+$/u.test(l)) ??
    lines
      .slice(1, 4)
      .map((l) => l.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\+?\d[\d\s\-().]{7,}\d|\S+\.(?:com|io|dev|app|me|net|org)\S*/g, " | "))
      .flatMap((l) => l.split(/\s*[|·•]\s*/))
      .map((l) => l.match(/\b(\p{Lu}[\p{L}'.-]+(?: \p{Lu}[\p{L}'.-]+)?, \p{Lu}[\p{L}'.-]+(?: \p{Lu}[\p{L}'.-]+)?)\s*$/u)?.[1] ?? null)
      .find(Boolean) ??
    null;

  // Hidden content an applicant may not know their template carries (DOC-06).
  const hidden = hiddenContent(raw);

  return {
    roles, projects, skills, education, languages, totalYears: years, seniorityGuess, warnings,
    summary: summary.length ? summary.join(" ") : null,
    contact: { name, email, phone, location, links },
    hidden,
  };
}

/** Fill fields added after a CV was first stored (bullets, summary, contact, hidden). */
export function withCvDefaults<T extends Partial<CvParse>>(cv: T): T & CvParse {
  return {
    ...cv,
    roles: (cv.roles ?? []).map((r) => ({ ...r, bullets: r.bullets ?? [] })),
    projects: cv.projects ?? [],
    skills: cv.skills ?? [],
    education: cv.education ?? [],
    languages: cv.languages ?? [],
    totalYears: cv.totalYears ?? null,
    seniorityGuess: cv.seniorityGuess ?? null,
    warnings: cv.warnings ?? [],
    summary: cv.summary ?? null,
    contact: cv.contact ?? { name: null, email: null, phone: null, location: null, links: [] },
    hidden: cv.hidden ?? [],
  };
}

/** Invisible characters and look-alike letters (DOC-06). Used on uploaded CVs and on generated documents. */
export function hiddenContent(raw: string): string[] {
  const out: string[] = [];
  const zw = raw.match(/[​-‍⁠﻿­]/g);
  if (zw) out.push(`${zw.length} invisible character(s) (zero-width or soft hyphen)`);
  if (/[A-Za-z][Ѐ-ӿ]|[Ѐ-ӿ][A-Za-z]/.test(raw)) out.push("Cyrillic look-alike letters mixed into English words");
  if (/[‪-‮⁦-⁩]/.test(raw)) out.push("text-direction control characters");
  return out;
}

/** Plain text from an uploaded CV. PDF via unpdf, Word via mammoth, otherwise UTF-8 text. */
export async function extractCvText(file: { name: string; type: string; bytes: Uint8Array }): Promise<string> {
  const name = file.name.toLowerCase();
  if (file.type === "application/pdf" || name.endsWith(".pdf")) {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(file.bytes);
    const { text } = await extractText(pdf, { mergePages: false });
    return (Array.isArray(text) ? text : [text]).join("\n");
  }
  if (name.endsWith(".docx") || file.type.includes("wordprocessingml")) {
    const mammoth = await import("mammoth");
    const { value } = await mammoth.extractRawText({ buffer: Buffer.from(file.bytes) });
    return value;
  }
  return new TextDecoder().decode(file.bytes);
}
