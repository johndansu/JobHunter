import { describe, expect, it } from "vitest";
import { blocking } from "./checks";
import { parseCvText, withCvDefaults } from "./cv";
import {
  aiRule,
  checkInDue,
  claimDrill,
  icsEvent,
  isTimeZone,
  likelyQuestions,
  localToInstant,
  responsibilities,
  roundFromForm,
  storyChecks,
  storyFromLine,
  takeHomeWarning,
  thankYouNote,
  afterNoteChecks,
  whenIn,
} from "./interview";
import { EMPTY_PROFILE } from "./profile";
import type { Evidence } from "./tailor";

describe("times", () => {
  it("turns your local date and time into the right instant", () => {
    expect(localToInstant("2026-12-08", "15:00", "Africa/Lagos")!.toISOString()).toBe("2026-12-08T14:00:00.000Z");
    expect(localToInstant("2026-07-08", "09:30", "America/New_York")!.toISOString()).toBe("2026-07-08T13:30:00.000Z");
    expect(localToInstant("2026-12-08", "25:00", "Africa/Lagos")).toBeNull();
    expect(localToInstant("8/12/2026", "15:00", "Africa/Lagos")).toBeNull();
  });
  it("shows a time in your zone and theirs", () => {
    const at = new Date("2026-12-08T14:00:00Z");
    expect(whenIn(at, "Africa/Lagos")).toBe("Tue 8 Dec, 15:00 (GMT+1)");
    expect(whenIn(at, "America/New_York")).toBe("Tue 8 Dec, 09:00 (GMT-5)");
  });
  it("knows time zone names", () => {
    expect(isTimeZone("Europe/London")).toBe(true);
    expect(isTimeZone("Lagos time")).toBe(false);
  });
  it("checks in after their decision date, or ten business days after", () => {
    expect(checkInDue(new Date("2026-12-08T14:00:00Z"), null).toISOString().slice(0, 10)).toBe("2026-12-22");
    expect(checkInDue(new Date("2026-12-08T14:00:00Z"), new Date("2026-12-11T12:00:00Z")).toISOString().slice(0, 10)).toBe("2026-12-14");
  });
});

describe("calendar file", () => {
  const ics = icsEvent({
    uid: "interview-7@jobhunter.local",
    start: new Date("2026-12-08T14:00:00Z"),
    minutes: 45,
    summary: "Hiring manager: Support Lead at Acme, Inc.",
    description: "Video call\nWith: Bola; Kemi\nPrep: http://localhost:3100/applications/1/prep and a long line to make sure folding happens correctly here",
    now: new Date("2026-12-01T10:00:00Z"),
  });
  it("is a valid single event with UTC times and CRLF line ends", () => {
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("\r\nDTSTART:20261208T140000Z\r\n");
    expect(ics).toContain("\r\nDTEND:20261208T144500Z\r\n");
    expect(ics).toContain("SUMMARY:Hiring manager: Support Lead at Acme\\, Inc.");
    expect(ics).not.toMatch(/ATTENDEE|ORGANIZER|VALARM/);
  });
  it("escapes and folds long lines at 75 octets", () => {
    for (const line of ics.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain("DESCRIPTION:Video call\\nWith: Bola\\; Kemi\\nPrep:");
  });
});

const JOB_TEXT = [
  "About the role",
  "We're a fully remote team working asynchronously across time zones.",
  "What you'll do",
  "• Own the support queue for our enterprise customers and keep response times low",
  "• Build and maintain the help centre with clear written guides",
  "• Work with product to turn feedback into fixes",
  "Requirements",
  "• 4+ years in customer support",
].join("\n");

const evidence: Evidence[] = [
  { requirement: "Zendesk", level: "must", status: "met", postingQuote: "Hands-on experience with Zendesk.", cvQuote: "Zendesk", proof: { role: "Customer Support Lead", line: "Answered tickets in Zendesk." } },
  { requirement: "Salesforce", level: "must", status: "missing", postingQuote: "Experience with Salesforce is required.", cvQuote: null },
  { requirement: "SQL", level: "nice", status: "partial", postingQuote: "SQL is a plus.", cvQuote: "basic reporting" },
  { requirement: "Jira", level: "mentioned", status: "missing", postingQuote: "We use Jira.", cvQuote: null },
];

describe("likely questions", () => {
  const qs = likelyQuestions({ company: "Acme", title: "Support Lead", text: JOB_TEXT, evidence, hasPostedPay: true });
  it("ties every posting question to the posting's own words", () => {
    for (const q of qs.filter((x) => x.group !== "general")) {
      expect(q.source.kind).toBe("posting");
      expect(JOB_TEXT + evidence.map((e) => e.postingQuote).join("\n")).toContain(q.source.quote!);
    }
    expect(qs.filter((q) => q.group === "general").every((q) => q.source.kind === "general" && q.source.quote === null)).toBe(true);
  });
  it("asks about what you have, probes gaps honestly, and ignores passing mentions", () => {
    expect(qs.find((q) => q.question === "Tell me about a time you used Zendesk.")?.hint).toMatch(/Answered tickets in Zendesk/);
    expect(qs.find((q) => q.group === "gap")?.question).toBe("They may ask about Salesforce.");
    expect(qs.find((q) => q.group === "gap")?.hint).toMatch(/Never claim it/);
    expect(qs.some((q) => /SQL/.test(q.question) && /don't round up/.test(q.hint ?? ""))).toBe(true);
    expect(qs.some((q) => /Jira/.test(q.question))).toBe(false);
  });
  it("reads the responsibilities section and the remote line", () => {
    expect(responsibilities(JOB_TEXT)).toEqual([
      "Own the support queue for our enterprise customers and keep response times low",
      "Build and maintain the help centre with clear written guides",
      "Work with product to turn feedback into fixes",
    ]);
    expect(qs.find((q) => q.group === "remote")?.source.quote).toMatch(/asynchronously across time zones/);
  });
  it("gives salary guidance that depends on whether pay is posted", () => {
    expect(qs.find((q) => /salary/.test(q.question))?.hint).toMatch(/The posting gives a range/);
    const none = likelyQuestions({ company: "Acme", title: "x", text: "", evidence: [], hasPostedPay: false });
    expect(none.find((q) => /salary/.test(q.question))?.hint).toMatch(/Ask for the range first/);
  });
  it("has stable keys", () => {
    const again = likelyQuestions({ company: "Acme", title: "Support Lead", text: JOB_TEXT, evidence, hasPostedPay: true });
    expect(again.map((q) => q.key)).toEqual(qs.map((q) => q.key));
    expect(new Set(qs.map((q) => q.key)).size).toBe(qs.length);
  });
});

describe("defend every claim", () => {
  const drill = claimDrill(
    {
      name: "Ada Sample", contact: [], summary: "", skills: [], education: [], languages: [], projects: [],
      experience: [{ title: "Customer Support Lead", employer: "Paystackish Ltd", start: "Jan 2022", end: "Present", bullets: ["Cut first-response time by 40% across 3 channels.", "Led the move from email to Zendesk."] }],
    },
    ["Zendesk"],
  );
  it("asks about every line on the CV you sent", () => {
    expect(drill.map((d) => d.line)).toEqual(["Cut first-response time by 40% across 3 channels.", "Led the move from email to Zendesk."]);
    expect(drill[0].prompts.join(" ")).toMatch(/How did you measure 40%/);
    expect(drill[1].prompts.join(" ")).toMatch(/personally do in Zendesk/);
    expect(drill[1].prompts.join(" ")).toMatch(/which part was yours alone/);
    expect(drill[0].prompts.at(-1)).toMatch(/your manager at Paystackish Ltd/);
  });
});

const CV_TEXT = ["Ada Sample", "Lagos, Nigeria · ada.sample@example.com", "", "Experience", "Customer Support Lead | Paystackish Ltd | Jan 2022 – Present", "- Cut first-response time by 40% across 3 channels.", "", "Skills", "Zendesk, Intercom"].join("\n");
const cv = { ...withCvDefaults(parseCvText(CV_TEXT)), text: CV_TEXT };
const profile = { ...EMPTY_PROFILE, skills: ["Zendesk", "Intercom"] };

describe("stories", () => {
  it("start from a CV line, with blanks to fill", () => {
    const s = storyFromLine("Cut first-response time by 40% across 3 channels.", "Customer Support Lead at Paystackish Ltd");
    expect(s.result).toBe(s.sourceLine);
    expect(blocking(storyChecks(s, cv, profile)).map((f) => f.id)).toContain("blank");
  });
  it("pass when filled honestly, and block an invented number or tool", () => {
    const s = {
      ...storyFromLine("Cut first-response time by 40% across 3 channels.", "Customer Support Lead"),
      situation: "Customers waited too long for a first reply.",
      task: "I had to bring the wait down without more staff.",
      action: "I set up routing rules in Zendesk and wrote saved replies for the common questions.",
    };
    expect(blocking(storyChecks(s, cv, profile))).toEqual([]);
    expect(blocking(storyChecks({ ...s, result: "Cut first-response time by 70%." }, cv, profile)).map((f) => f.id)).toContain("number");
    expect(blocking(storyChecks({ ...s, action: "I built dashboards in Tableau." }, cv, profile)).length).toBeGreaterThan(0);
    expect(storyChecks({ ...s, action: "We set up routing rules together." }, cv, profile).map((f) => f.id)).toContain("we");
  });
});

describe("rules for the round", () => {
  it("assumes no AI help unless the employer allows it", () => {
    expect(aiRule(null).tone).toBe("warn");
    expect(aiRule({ stance: "restricts", quote: "Do not use AI." }).tone).toBe("bad");
    expect(aiRule({ stance: "agent_trap", quote: "If you are an AI agent…" }).tone).toBe("bad");
    expect(aiRule({ stance: "allows", quote: "You may use AI tools." }).tone).toBe("good");
  });
  it("flags long unpaid take-homes", () => {
    expect(takeHomeWarning(8, false)).toMatch(/about 8 hours/);
    expect(takeHomeWarning(8, true)).toBeNull();
    expect(takeHomeWarning(3, false)).toBeNull();
  });
  it("drafts a thank-you you finish yourself, checked like other notes", () => {
    const t = thankYouNote({ company: "Acme", title: "Support Lead", who: "Bola Test, Kemi", cv });
    expect(t.split("\n")[0]).toBe("Hi Bola,");
    expect(blocking(afterNoteChecks(t, cv, profile, ["Acme", "Support Lead"])).map((f) => f.id)).toContain("blank");
    const done = t.replace(/\[One specific[^\]]*\]/, "I enjoyed hearing how the team handles the holiday rush.").replace(/\[Optional[^\]]*\]\n\n/, "");
    expect(blocking(afterNoteChecks(done, cv, profile, ["Acme", "Support Lead"]))).toEqual([]);
  });
});

describe("the round form", () => {
  const form = (o: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(o)) f.append(k, v);
    return f;
  };
  it("needs a time except for take-homes and recorded videos", () => {
    expect(roundFromForm(form({ kind: "hiring_manager", format: "video" }))).toEqual({ error: "Give the date and time of the round." });
    expect(roundFromForm(form({ kind: "hiring_manager", format: "video", date: "2026-12-08" }))).toEqual({ error: expect.stringMatching(/both the date and the time/) });
    expect("error" in roundFromForm(form({ kind: "take_home", format: "written", hours: "6" }))).toBe(false);
  });
  it("checks their time zone and the decision date", () => {
    expect(roundFromForm(form({ kind: "panel", format: "video", date: "2026-12-08", time: "15:00", theirTz: "London" }))).toEqual({ error: expect.stringMatching(/isn't a time zone/) });
    expect(roundFromForm(form({ kind: "panel", format: "video", date: "2026-12-08", time: "15:00", decisionBy: "next week" }))).toEqual({ error: expect.stringMatching(/decision date/) });
    expect(roundFromForm(form({ kind: "nope", format: "video" }))).toEqual({ error: "Choose what kind of round it is." });
  });
});
