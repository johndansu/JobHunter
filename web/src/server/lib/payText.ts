import type { Salary } from "./salary";

/**
 * Pay stated in a posting's own text (REC-10). Used only when the source gives
 * no pay field. It reads explicit amounts next to pay wording, never converts
 * or annualises them, and keeps the sentence. When the text is unclear (two
 * currencies, an unnamed "$" in Canada, no period) the amounts stay blank and
 * only the quote is kept.
 */
export type PayBasis = "base" | "ote" | "total";
export type SalaryInfo = {
  from: "text";
  quotes: string[]; // the posting's words (heading — sentence), shortened with … if long
  basis: PayBasis | null;
  several: boolean; // the posting gives more than one range (e.g. per location); min–max spans them
  periodInferred: boolean; // no "per year" in the text, but the amount can only be yearly
};
export type TextPay = { salary: Salary | null; info: SalaryInfo };

type Period = NonNullable<Salary["period"]>;
type Found = { min: number | null; max: number | null; currency: string; period: Period; inferred: boolean; basis: PayBasis | null; quote: string };
type Unclear = { quote: string; lo: number; hi: number };

const CODES = "USD|EUR|GBP|CAD|AUD|NZD|CHF|PLN|INR|SGD|HKD|NGN|ZAR|KES|GHS|PHP|BRL|MXN|SEK|NOK|DKK|CZK|RON|HUF|ILS|JPY|AED|COP|CLP|ARS|PEN|UYU|TWD|THB|MYR|IDR|VND|PKR|EGP|TRY|UAH";
const SYM = String.raw`(?:(?<![A-Za-z])(?:(?:USD|CAD|AUD|US|CA|AU|NZ|SG|HK)\s?|[CAS]))?\$|€|£|₦|₹`;
const NUM = String.raw`\d{1,3}(?:[,.\u00a0\u202f]\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?`;
const PER = String.raw`\s?(?:\/|per|an?)\s?(?:hour|hr|h|year|yr|annum|month|mo|week|wk|day)\b\.?`;
const amount = (n: string) =>
  String.raw`(?<s${n}>${SYM}|\b(?:${CODES}|euros?)\b)?\s?(?<n${n}>${NUM})(?<k${n}>\s?[kK]\b)?(?![\d%]|,\d)(?:\s?(?<c${n}>(?:${CODES}|euros?|zł)\b|€|£))?(?<p${n}>${PER})?(?:\s?\([^)$€£\d]{1,30}\)(?=\s*(?:-|–|—|to\b)))?`;
const RANGE = new RegExp(`${amount("a")}\\s*(?<sep>-|–|—|−|~|\\bto\\b|\\band\\b|\\bthrough\\b)\\s*${amount("b")}`, "gi");
const SINGLE = new RegExp(amount("a"), "gi");

const STRONG =
  /\b(salary|salaries|base pay|base compensation|base range|pay (?:range|rate|scale|band)|rate of pay|hiring range|compensation range|hourly (?:rate|pay|wage)|wage|remuneration|on[- ]target earnings|OTE|(?:cash|total|target|annual|base) compensation|compensation(?=\s*[:\-–])|pay(?=\s*[:\-–]))\b/i;
const WEAK = /\b(compensation|pay|paid|rate|earn|earning|earnings|base)\b/i;
const NOT_PAY =
  /\b(budget|stipend|reimburse\w*|allowance|401|revenue|ARR|MRR|GMV|raised|funding|funded|valued|valuation|series [a-h]|deals?|quota|contract values?|ACV|bookings|pipeline|sign(?:ing|-on)|referral|insurance|wellness|learning|professional development|home office|equipment|assets|customers|coworking|donat\w*|tuition|discount|portfolio|prize|grant|savings|spend|transactions?|processed|AUM|under management|bonus(?:es)? (?:of|up to)|perks?|credit)\b/i;
const NOT_PAY_AFTER =
  /^[\s)]*(?:\w+\s){0,2}?(?:budget|stipend|bonus|sign|allowance|reimburs\w*|in (?:equity|revenue|funding|arr)|arr\b|deals?|quota|worth of|401|referral|credit|(?:\([^)]*\) )?in (?:\w+ )?bonus)/i;
const OTHER_UNIT =
  /^\s*(?:USD|EUR|GBP|CAD)?\s*(?:\/|per|an?|for each|for every)\s*(?:completed\s|approved\s|audio\s|accepted\s)*(?:audio|min|minute|word|task|project|assessment|page|article|lesson|class|session|item|unit|video|image|piece|call|case|visit|survey|submission|user|employee|seat)/i;
const BIG = /^\s?(?:\+\s?)?(?:m|mm|mn|b|bn|million|billion|trillion)\b/i;
const HARD = new Set(["USD", "EUR", "GBP", "CAD", "AUD", "NZD", "CHF", "SGD"]);
const DOLLAR_ELSEWHERE =
  /\b(canada|canadian|ontario|toronto|vancouver|montreal|quebec|alberta|calgary|british columbia|australia|sydney|melbourne|new zealand|auckland|singapore|hong kong|(?<!new )mexico|colombia|chile|argentina|north america|latam|latin america|americas|taiwan|jamaica|ANZ)\b/i;
const US = /\b(united states|USA?|U\.S\.A?\.?|american?)\b/;

const DOLLAR_COUNTRIES = new Set(["CA", "AU", "NZ", "SG", "HK", "MX", "CO", "CL", "AR", "TW", "JM"]);

/** Lowest and highest believable amount, and the widest believable range, per period. */
const LIMIT: Record<Period, [number, number, number]> = {
  hour: [1, 1000, 15],
  day: [10, 6000, 8],
  week: [40, 30000, 8],
  month: [80, 120000, 8],
  year: [2000, 3_000_000, 6],
};
/** Currencies whose units are small, so ordinary pay is a big number. */
const LOOSE = new Set(["INR", "NGN", "PHP", "JPY", "HUF", "KES", "CZK", "COP", "CLP", "ARS", "IDR", "VND", "PKR", "THB", "TWD", "UAH", "EGP", "TRY"]);

function num(s: string): number {
  const t = s.replace(/[\u00a0\u202f]/g, ",");
  if (!/^\d{1,3}(?:[,.]\d{3})+(?:\.\d{1,2})?$/.test(t)) return Number(t.replace(/,/g, ""));
  const dec = t.match(/^(.*[,.]\d{3})\.(\d{1,2})$/);
  return Number((dec ? dec[1] : t).replace(/[,.]/g, "") + (dec ? `.${dec[2]}` : ""));
}

const DOLLARS: Record<string, string> = { US: "USD", USD: "USD", CA: "CAD", C: "CAD", CAD: "CAD", AU: "AUD", A: "AUD", AUD: "AUD", NZ: "NZD", S: "SGD", SG: "SGD", HK: "HKD" };
const SYMBOLS: Record<string, string> = { euro: "EUR", euros: "EUR", zł: "PLN", "€": "EUR", "£": "GBP", "₦": "NGN", "₹": "INR" };

function currencyOf(tok: string | undefined): string | null {
  if (!tok) return null;
  const s = tok.replace(/\s/g, "");
  // "pay us $500", "is $90,000": only capitals name a currency ("US$", "S$").
  if (s.endsWith("$")) return s === "$" || s !== s.toUpperCase() ? "$" : (DOLLARS[s.slice(0, -1)] ?? null);
  return SYMBOLS[s.toLowerCase()] ?? s.toUpperCase();
}

const WORDS: [RegExp, Period][] = [
  [/\b(?:hours?|hr|hourly|h)\b/i, "hour"],
  [/\b(?:annual|annually|annum|year|yearly|yr)\b/i, "year"],
  [/\b(?:month|monthly|mo)\b/i, "month"],
  [/\b(?:week|weekly|wk)\b/i, "week"],
  [/\b(?:day|daily)\b/i, "day"],
];
const unit = (s: string): Period | null => WORDS.find(([re]) => re.test(s))?.[1] ?? null;
const ABBREV: Record<string, Period> = { a: "year", h: "hour", m: "month" };
const PERIOD_AFTER =
  /^[\s*)]*(?:(?:USD|EUR|GBP|CAD|AUD|gross|net|base|dollars|euros?)[\s,]*)*(?:(?:\/|per|an?|each)\s?(hour|hr|h|year|yr|annum|month|mo|week|wk|day)\b|(annually|annual|yearly|hourly|monthly|weekly|daily)\b|p\.?\s?(a|h|m)\b\.?)/i;
const PERIOD_BEFORE = /\b(annual|annually|yearly|hourly|monthly|weekly|daily|per year|per hour|per month)\b(?! (?:bonus|review|equity|stipend|budget))/gi;

/** "per year" straight after the amounts, or "annual"/"hourly" in the words introducing them. */
function periodOf(after: string, before: string, inside: string): Period | null {
  const i = unit(inside);
  if (i) return i;
  before = before.replace(/salary\s?(?:\/|or|and)\s?hourly|hourly\s?(?:\/|or|and)\s?salar\w+/gi, "salary");
  const a = after.match(PERIOD_AFTER);
  if (a) return a[3] ? ABBREV[a[3].toLowerCase()] : unit(a[1] ?? a[2]);
  const b = [...before.matchAll(PERIOD_BEFORE)].at(-1);
  return b ? unit(b[1]) : null;
}

function plausible(lo: number, hi: number, period: Period, currency: string) {
  const [min, max, ratio] = LIMIT[period];
  return lo >= min && hi <= max * (LOOSE.has(currency) ? 100 : 1) && hi >= lo && hi / lo <= ratio;
}

function segments(text: string) {
  const lines = text.split("\n").map((l) => l.trim()).filter((l) => /[A-Za-z0-9]/.test(l));
  const segs = lines.flatMap((l, line) => l.split(/(?<=[a-z)\]][.!?])(?<!\b(?:Sr|Jr|Inc|Ltd|Dr|St|No|approx|min|max|incl)\.)\s+(?=[A-Z])/).map((t) => ({ text: t, line })));
  return { lines, segs };
}

/** Short lines just above ("Pay Range", "Zone 2", "United States"): the headings the amounts sit under. */
function headings(lines: string[], at: number): string[] {
  const out: string[] = [];
  for (let i = at - 1; i >= 0 && at - i <= 12; i--) {
    const l = lines[i];
    if (l.length > 170) {
      // A paragraph that introduces the figures still counts; nothing above it does.
      if (STRONG.test(l) && /(?:below|following|as follows|ranges?|is|:)[\s.:*]*$/i.test(l.slice(-60))) out.push(l.split(/(?<=[.!?])\s+/).at(-1)!);
      break;
    }
    out.push(l);
    if (STRONG.test(l)) break;
    if (/[.!?]$/.test(l) && !/\d{3}/.test(l)) break;
  }
  return out;
}

/** True when the sentence says more than the amounts themselves. */
const hasOwnWords = (seg: string, match: string) => /[A-Za-z]{4,}/.test(seg.replace(match, ""));

const clip = (s: string) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length <= 260 ? t : `${t.slice(0, 257).replace(/\s+\S*$/, "")}…`;
};

export function payFromText(text: string, location: string | null, countries: string[] = []): TextPay | null {
  if (!/[$€£₦₹]|\b(?:USD|EUR|GBP|CAD|AUD|CHF|PLN|INR|SGD|NGN|ZAR|PHP|BRL|MXN)\b/.test(text)) return null;
  text = text.replace(/Â(?=[\s\u00a0$€£])/g, ""); // broken encoding in some feeds
  const { lines, segs } = segments(text);
  // A bare "$" is US dollars unless the job is, or may be, somewhere else that uses "$".
  const placeKnown = !!location || countries.length > 0;
  // (A worldwide job lists many countries; its "$" is the usual US one.)
  const dollarUnsure = (countries.length <= 3 && (DOLLAR_ELSEWHERE.test(location ?? "") || countries.some((c) => DOLLAR_COUNTRIES.has(c)))) || (!placeKnown && DOLLAR_ELSEWHERE.test(text) && !US.test(text));
  const found: Found[] = [];
  const unclear: Unclear[] = [];
  const loose: Unclear[] = [];
  const otherRates: Unclear[] = [];

  for (const seg of segs) {
    if (!/\d/.test(seg.text)) continue;
    const taken: [number, number][] = [];
    const heads = headings(lines, seg.line);
    const strongHead = heads.find((h) => STRONG.test(h)) ?? null;

    const consider = (m: RegExpMatchArray, range: boolean) => {
      const g = m.groups as Record<string, string | undefined>;
      const start = m.index!;
      const before = seg.text.slice(0, start);
      const after = seg.text.slice(start + m[0].length);
      if (BIG.test(after) || OTHER_UNIT.test(after) || /^[^.;]{0,25}\bper (?:referred|referral|customer|client|candidate|company|sale|deal|lead|location)\b/i.test(after)) return;
      const curA = currencyOf(g.ca) ?? currencyOf(g.sa);
      const curB = range ? (currencyOf(g.cb) ?? currencyOf(g.sb)) : null;
      let raw = [curA, curB].find((c) => c && c !== "$") ?? curA ?? curB;
      if (!raw) return;
      const spelled = after.match(new RegExp(`^\\s*\\(?(?:in )?(${CODES})\\b`));
      if (raw === "$" && spelled) raw = spelled[1].toUpperCase();
      if (curA && curB && curA !== "$" && curB !== "$" && curA !== curB) return;

      const near = `${before.slice(-110)} ${after.slice(0, 60)}`;
      const strongHere = STRONG.test(before) || STRONG.test(after.slice(0, 90));
      const label = strongHere ? seg.text : strongHead;
      if (range && !hasOwnWords(seg.text, m[0]) && !strongHead && !strongHere) loose.push({ lo: num(g.na!), hi: num(g.nb!), quote: clip(seg.text) });
      const hourly = range && unit(`${g.pa ?? ""} ${g.pb ?? ""}`) === "hour";
      if (!label && !(range && WEAK.test(near)) && !hourly) return;
      if (NOT_PAY.test(before.slice(-70)) && !STRONG.test(before.slice(-45))) return;
      if (NOT_PAY_AFTER.test(after)) return;
      // "a bonus which can range up to $35,100"; but "(excluding equity and bonus): $170,765" is the pay.
      if (/\b(?:bonus(?:es)?|commissions?|incentives?|equity|raises?)\b(?![^.;:]*\b(?:salary|pay|compensation|base)\b)[^.;:]{0,45}$/i.test(before)) return;
      if (/\b(?:variable|incentive|additional|equity|deferred)\s+(?:compensation|pay|earnings?|range)\b[^.]{0,30}$/i.test(`${before.trim() ? "" : (heads[0] ?? "")}${before}`)) return;

      let lo = num(g.na!) * (g.ka ? 1000 : 1);
      let hi = range ? num(g.nb!) * (g.kb ? 1000 : 1) : lo;
      const third = range ? after.match(new RegExp(`^\\s*[-–—]\\s*[$€£]?\\s?(${NUM})`)) : null;
      if (third && num(third[1]) > hi && num(third[1]) < hi * 2) hi = num(third[1]);
      // "$80-100k": the k belongs to both.
      if (range && g.kb && !g.ka && lo < 1000 && lo <= num(g.nb!)) lo *= 1000;
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo <= 0 || hi < lo) return;

      const sub = heads[0] && heads[0] !== strongHead && heads[0].length < 70 ? heads[0] : "";
      const quote = clip(strongHere ? seg.text : [strongHead, sub, seg.text].filter(Boolean).join(" — "));
      const explicit = periodOf(after, `${strongHere ? "" : (strongHead ?? "")} ${before}`, `${g.pa ?? ""} ${g.pb ?? ""}`);

      let currency = raw;
      if (raw === "$") {
        const local = `${before} ${after.slice(0, 80)} ${heads[0] ?? ""}`;
        const elsewhereHere = DOLLAR_ELSEWHERE.test(local) || /\b(?:CAD|CAN|AUD|NZD|SGD|HKD|MXN)\b/.test(`${before.slice(-40)} ${after.slice(0, 40)}`);
        if (elsewhereHere || (dollarUnsure && !US.test(local))) {
          unclear.push({ quote, lo, hi });
          return;
        }
        currency = "USD";
      }
      const period = explicit ?? (HARD.has(currency) && lo >= 20000 ? "year" : null);
      const tooBig = !LOOSE.has(currency) && period === "year" && (explicit ? hi > 1_500_000 : hi > 900_000);
      if (!period || tooBig || !plausible(lo, hi, period, currency)) {
        if (label && range && lo >= 10) unclear.push({ quote, lo, hi });
        return;
      }

      let min: number | null = lo;
      let max: number | null = hi;
      if (!range) {
        // A lone figure must be introduced as the pay itself.
        const intro = /(?:salary|compensation|pay|rate|wage|OTE|base|earnings?|remuneration)\b[^.$€£]{0,32}$/i.test(before);
        if (!intro) {
          // Another rate under the same pay heading: a lone figure elsewhere isn't the whole story.
          if (explicit && (strongHead || strongHere) && (g.pa || !before.trim())) otherRates.push({ quote, lo, hi });
          return;
        }
        if (/^[^\w$€£]{0,4}(?:and|or|to|through)?[^\w$€£]{0,4}(?:[$€£]|\d{2,3},\d{3})/i.test(after)) {
          unclear.push({ quote, lo, hi });
          return;
        }
        if (/\bbetween\s*$/i.test(before)) return;
        const tag = `${before.trim() ? "" : (heads[0] ?? "")} ${before}`;
        if (/\b(?:up to|maximum|max\.?|as (?:high|much) as)\s*(?:\w+\s?){0,3}[\s:–-]*$/i.test(tag)) min = null;
        else if (/\b(?:from|starting (?:at|from)|starts (?:at|from)|at least)\s*$|\b(?:minimum|min\.?)\s*(?:\w+\s?){0,3}[\s:–-]*$/i.test(tag) || /^\+|^\s*\(?minimum/i.test(after)) max = null;
      }
      const tail = after.slice(0, 90).split(/[$€£]|\bOTE\b|\bon[- ]target\b/i)[0];
      // After an earlier amount, skip the words that still describe that one ("… base salary, with OTE of").
      const cut = before.match(/^.*[$€£]\s?\d(?:[\d,.]*\d)?[kK]?/)?.[0].length ?? 0;
      const lead = cut ? before.slice(cut).replace(/^(?![^,;.):]*\b(?:with|target|total)\b)[^,;.):]*\b(?:salary|pay|base|OTE|compensation)\b[^,;.):]*[,;.)]/i, "") : before;
      const where = `${strongHere ? "" : [...heads].reverse().join(" · ")} ${lead} ${tail}`;
      let basis: PayBasis | null = null;
      if (/^[\s(]*(?:(?:USD|per year|annually|annual)\s)?(?:OTE|on[- ]target)\b/i.test(after)) basis = "ote";
      else if (/^[\s(]*(?:(?:USD|per year|annually|annual)\s)?base\b(?!\s*(?:\+|&|plus\b|and\b))/i.test(after)) basis = "base";
      else if (/\b(?:base(?: salary| pay)?|salary) (?:and|plus|\+) [^.]{0,40}(?:commission|variable|bonus|incentive)/i.test(after.slice(0, 90)) && /\b(?:earnings|total\w*|compensation)\b/i.test(before)) basis = "total";
      else if (/\b(OTE|on[- ]target|target (?:annual )?earnings)\b/i.test(where) && !/\bbase (?:salary|pay|compensation)\b[^.]{0,40}$/i.test(before)) basis = "ote";
      else if (/\b(total|cash) (?:\w+ ){0,2}(?:compensation|pay|earnings)\b(?<!base compensation)|including base and variable/i.test(where)) basis = "total";
      else if (/\bbase\b/i.test(where)) basis = "base";
      found.push({ min, max, currency, period, inferred: !explicit, basis, quote });
    };

    for (const m of seg.text.matchAll(RANGE)) {
      if (m.groups!.sep.toLowerCase() === "and" && !/\b(?:between|from|range[sd]?)\b[^.]{0,40}$/i.test(seg.text.slice(0, m.index))) continue;
      taken.push([m.index!, m.index! + m[0].length]);
      consider(m, true);
    }
    for (const m of seg.text.matchAll(SINGLE)) {
      if (taken.some(([a, b]) => m.index! < b && m.index! + m[0].length > a)) continue;
      consider(m, false);
    }
  }
  if (found.length) unclear.push(...loose.filter((l) => l.lo >= 20000 && l.hi > l.lo && !found.some((f) => f.min! <= l.lo && f.max! >= l.hi)));
  if (found.length && found.every((f) => f.min === f.max)) unclear.push(...otherRates);
  return merge(found, unclear);
}

function merge(all: Found[], unclear: Unclear[]): TextPay | null {
  const isRange = (f: Found) => f.min != null && f.max != null && f.min !== f.max;
  const lows = all.filter((f) => f.max == null);
  const highs = all.filter((f) => f.min == null);
  if (all.length === 2 && lows.length === 1 && highs.length === 1 && lows[0].currency === highs[0].currency && lows[0].period === highs[0].period && lows[0].min! <= highs[0].max!)
    all = [{ ...lows[0], max: highs[0].max, quote: clip(`${lows[0].quote} … ${highs[0].quote}`) }];
  // A full range beats a lone figure; base pay beats on-target or total pay.
  let list = all.some(isRange) ? all.filter(isRange) : all;
  if (list.some((f) => f.basis === "base" || (f.basis == null && /\bsalar/i.test(f.quote)))) list = list.filter((f) => f.basis !== "ote" && f.basis !== "total");
  unclear = unclear.filter((u) => !all.some((f) => f.min === u.lo && f.max === u.hi));
  const key = (f: Found) => `${f.min}|${f.max}|${f.currency}|${f.period}`;
  list = list.filter((f, i) => list.findIndex((x) => key(x) === key(f)) === i);

  const quotes = (xs: { quote: string }[]) => [...new Set(xs.map((x) => x.quote))].slice(0, 4);
  const blank = (xs: { quote: string }[]): TextPay => ({
    salary: null,
    info: { from: "text", quotes: quotes(xs), basis: null, several: xs.length > 1, periodInferred: false },
  });
  if (!list.length) return unclear.length ? blank(unclear) : null;
  // The same pay stated per hour and per year: keep the first as written.
  if (list.length === 2 && list[0].currency === list[1].currency && list[0].period !== list[1].period) {
    const h = list.find((f) => f.period === "hour");
    const y = list.find((f) => f.period === "year");
    if (h?.min && y?.min && Math.abs((h.min * 2080) / y.min - 1) < 0.06) list = [list[0]];
  }
  if (list.length === 2 && list.every(isRange)) {
    const [a, b] = list;
    const inside = (x: Found, y: Found) => x.currency === y.currency && x.period === y.period && x.min! >= y.min! && x.max! <= y.max!;
    const own = (x: Found) => /\bthis (?:role|opening|position|job)\b/i.test(x.quote) && !/job level|general guideline/i.test(x.quote);
    if (own(a) && !own(b) && inside(a, b)) list = [a];
    else if (own(b) && !own(a) && inside(b, a)) list = [b];
  }
  const stray = all.some((f) => !isRange(f) && list.some(isRange) && f.basis === list[0].basis && f.currency === list[0].currency && f.period === list[0].period && !list.some((r) => (f.min ?? f.max)! >= r.min! && (f.max ?? f.min)! <= r.max!));
  const apart = list.some((a) => list.some((b) => a.basis !== b.basis && isRange(a) && isRange(b) && (a.min! > b.max! || b.min! > a.max!)));
  const same = !stray && !apart && list.every((f) => f.currency === list[0].currency && f.period === list[0].period && (f.basis === "ote") === (list[0].basis === "ote"));
  // Lone figures that disagree, or an unclear second range, are not merged into a guess.
  if (!same || unclear.length || (list.length > 1 && !list.every(isRange))) return blank([...list, ...unclear]);
  const min = list.some((f) => f.min == null) ? null : Math.min(...list.map((f) => f.min!));
  const max = list.some((f) => f.max == null) ? null : Math.max(...list.map((f) => f.max!));
  return {
    salary: { min, max, currency: list[0].currency, period: list[0].period },
    info: { from: "text", quotes: quotes(list), basis: list.every((f) => f.basis === list[0].basis) ? list[0].basis : null, several: list.length > 1, periodInferred: list.every((f) => f.inferred) },
  };
}
