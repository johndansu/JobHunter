import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { blocking } from "./checks";
import { companyKey, draftNote, sameArea, formerEmployer, isoDate, noteChecks, rankContacts, readContacts, sameEmployer } from "./contacts";
import { parseCvText, withCvDefaults } from "./cv";
import { EMPTY_PROFILE } from "./profile";
import { addDays, isWeek, planAdvice, planFromForm, progress, tzOffsetMinutes, weekLabel, weekOf, weekRange } from "./weekPlan";

const file = (name: string, text: string) => ({ name, bytes: strToU8(text) });

// Fictional people only.
const LINKEDIN = [
  "Notes:",
  '"When exporting your connection data, you may notice that some of the email addresses are missing."',
  "",
  "First Name,Last Name,URL,Email Address,Company,Position,Connected On",
  "Ada,Sample,https://www.linkedin.com/in/ada-sample,ada@example.com,Grafana Labs,Senior Support Engineer,12 Mar 2021",
  'Bola,Test,https://www.linkedin.com/in/bola-test,,"Stripe, Inc.",Account Executive,03 Dec 2024',
  "Chi,Example,https://www.linkedin.com/in/chi,,Self-employed,Consultant,01 Jan 2020",
  "Dayo,Demo,,,,Student,05 May 2022",
].join("\n");

describe("reading contacts", () => {
  it("reads LinkedIn's Connections.csv and drops emails and profile links", () => {
    const r = readContacts([file("Connections.csv", LINKEDIN)]);
    expect(r.contacts.map((c) => [c.name, c.company, c.position, c.connectedOn, c.source])).toEqual([
      ["Ada Sample", "Grafana Labs", "Senior Support Engineer", "2021-03-12", "linkedin"],
      ["Bola Test", "Stripe, Inc.", "Account Executive", "2024-12-03", "linkedin"],
      ["Chi Example", "Self-employed", "Consultant", "2020-01-01", "linkedin"],
    ]);
    expect(r.skipped).toBe(1); // no company
    expect(r.dropped).toEqual({ emails: 1, phones: 0, links: 3 });
    expect(JSON.stringify(r.contacts)).not.toMatch(/example\.com|linkedin\.com/);
  });

  it("opens only Connections.csv inside the export ZIP", () => {
    const zip = zipSync({ "Basic_LinkedInDataExport/Connections.csv": strToU8(LINKEDIN), "Basic_LinkedInDataExport/messages.csv": strToU8("FROM,TO,CONTENT\nx,y,private") });
    const r = readContacts([{ name: "export.zip", bytes: zip }]);
    expect(r.contacts).toHaveLength(3);
    expect(r.files).toEqual(["export.zip › Connections.csv"]);
  });

  it("reads Google/Outlook CSVs and vCards", () => {
    const csv = "Name,Given Name,Family Name,Organization 1 - Name,Organization 1 - Title,E-mail 1 - Value,Phone 1 - Value\nEmeka Sample,Emeka,Sample,Paystack,Support Lead,e@example.com,+234 800 000 0000\n";
    const vcf = "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Funmi Test\r\nN:Test;Funmi;;;\r\nORG:Flutter\r\n wave;Support\r\nTITLE:Customer Success Manager\r\nEMAIL;TYPE=work:f@example.com\r\nTEL:+234 800\r\nEND:VCARD\r\nBEGIN:VCARD\r\nFN:No Company\r\nEND:VCARD\r\n";
    const r = readContacts([file("contacts.csv", csv), file("phone.vcf", vcf)]);
    expect(r.contacts.map((c) => [c.name, c.company, c.position, c.source])).toEqual([
      ["Emeka Sample", "Paystack", "Support Lead", "csv"],
      ["Funmi Test", "Flutterwave", "Customer Success Manager", "vcard"],
    ]);
    expect(r.dropped).toEqual({ emails: 2, phones: 2, links: 0 });
    expect(r.skipped).toBe(1);
  });

  it("keeps one copy of the same person", () => {
    expect(readContacts([file("Connections.csv", LINKEDIN), file("again.csv", LINKEDIN)]).contacts).toHaveLength(3);
  });

  it("reads LinkedIn and ISO dates", () => {
    expect(isoDate("03 Dec 2024")).toBe("2024-12-03");
    expect(isoDate("Dec 3, 2024")).toBe("2024-12-03");
    expect(isoDate("2024-12-03")).toBe("2024-12-03");
    expect(isoDate("sometime")).toBeNull();
  });
});

describe("matching people to employers", () => {
  it.each([
    ["Stripe, Inc.", "Stripe"],
    ["Grafana Labs", "Grafana"],
    ["The Wikimedia Foundation", "Wikimedia Foundation"],
    ["Meta Platforms", "Meta"],
    ["Backblaze External Website", "Backblaze"],
    ["PAYSTACK LIMITED", "Paystack"],
  ])("matches %s and %s", (a, b) => expect(sameEmployer(a, b)).toBe(true));

  it.each([
    ["Meta", "MetaMask"],
    ["Apple", "Applied Materials"],
    ["Google", "Google Cloud Partner Agency"],
    ["Notion", "Notional"],
    ["Stripe", "Stripe Partners Consulting"],
    ["Self-employed", "Self-employed"],
    ["Stealth Startup", "Stealth Startup"],
    ["Freelance", "Freelance"],
    ["Confidential", "Confidential"],
  ])("never matches %s with %s", (a, b) => expect(sameEmployer(a, b)).toBe(false));

  it("won't shorten a name to nothing", () => {
    expect(companyKey("AI Labs")).toBe("ai labs");
    expect(companyKey("Labs")).toBe("labs");
  });
});

describe("who to ask first", () => {
  const people = [
    { name: "Barely Known", position: "Support Engineer", closeness: "barely" as const, connectedOn: null },
    { name: "Same Area", position: "Customer Success Manager", closeness: null, connectedOn: "2020-01-01" },
    { name: "Close Friend", position: "Software Engineer", closeness: "close" as const, connectedOn: null },
    { name: "Best Fit", position: "Support Team Lead", closeness: "know" as const, connectedOn: null },
  ];
  it("puts people in the same line of work who know you first, and explains why", () => {
    const r = rankContacts(people, { category: "Customer Support & Success", title: "Customer Support Lead" }, new Date("2026-12-01"));
    expect(r.map((p) => p.name)).toEqual(["Best Fit", "Same Area", "Close Friend", "Barely Known"]);
    expect(r[0].reasons).toEqual(["Does similar work to this job", "You know each other"]);
    expect(sameArea("Senior Account Executive", { category: "Customer Support & Success", title: "Support Lead" })).toBe(false);
    expect(sameArea("Payroll Specialist", { category: "Other", title: "Payroll Manager (EMEA)" })).toBe(true);
    expect(r[1].reasons).toContain("Connected for 6 years");
    expect(r[3].reasons.at(-1)).toMatch(/ask about the team, not for a referral/);
  });
});

const CV_TEXT = [
  "Ada Sample",
  "Lagos, Nigeria · ada.sample@example.com",
  "",
  "Experience",
  "Customer Support Lead | Paystackish Ltd | Jan 2022 – Present",
  "- Cut first-response time by 40% across 3 channels.",
  "Support Specialist | Grafana Labs | Mar 2019 – Dec 2021",
  "- Answered tickets in Zendesk.",
  "",
  "Skills",
  "Zendesk, Intercom",
].join("\n");
const cv = { ...withCvDefaults(parseCvText(CV_TEXT)), text: CV_TEXT };
const profile = { ...EMPTY_PROFILE, skills: ["Zendesk", "Intercom"] };
const job = { company: "Acme", title: "Support Lead", url: "https://example.com/jobs/1", text: "We need a support lead with Zendesk." };
const contact = { name: "Bola Test", company: "Acme", position: "Account Executive" };

describe("the note you send yourself", () => {
  it("is built from your CV and the job, with blanks only you can fill", () => {
    const n = draftNote({ contact, job, cv, kind: "referral" });
    expect(n.split("\n")[0]).toBe("Hi Bola,");
    expect(n).toMatch(/currently working as Customer Support Lead at Paystackish Ltd/);
    expect(n).toMatch(/https:\/\/example\.com\/jobs\/1/);
    expect(n).toMatch(/grateful for a referral/);
    expect(n.trim().split("\n").at(-1)).toBe("Ada Sample");
    expect(draftNote({ contact, job, cv, kind: "chat" })).not.toMatch(/referral/);
  });

  it("blocks unfilled blanks and invented numbers, and passes once filled honestly", () => {
    const draft = draftNote({ contact, job, cv, kind: "referral" });
    expect(blocking(noteChecks({ body: draft, cv, profile, contact, job })).map((f) => f.id)).toContain("blank");
    const filled = draft
      .replace("[One line on how you know each other, or when you last spoke.]", "We met at the Lagos support meetup last year.")
      .replace("[Add one specific result from your CV that fits this role.]", "I cut first-response time by 40% across 3 channels.");
    expect(blocking(noteChecks({ body: filled, cv, profile, contact, job }))).toEqual([]);
    const inflated = filled.replace("40%", "75%");
    expect(blocking(noteChecks({ body: inflated, cv, profile, contact, job })).map((f) => f.id)).toContain("number");
  });

  it("warns when it doesn't greet the person by name", () => {
    const body = draftNote({ contact, job, cv, kind: "chat" }).replace("Hi Bola,", "Hi there,");
    expect(noteChecks({ body, cv, profile, contact, job }).map((f) => f.id)).toContain("greeting");
  });
});

describe("you worked here", () => {
  it("finds former employers on the CV and in your profile export", () => {
    expect(formerEmployer("Grafana", cv)).toBe("Grafana Labs");
    expect(formerEmployer("Acme", cv, [{ employer: "ACME Inc." }])).toBe("ACME Inc.");
    expect(formerEmployer("Paystack", cv)).toBeNull(); // "Paystackish" is someone else
  });
});

describe("weekly plan", () => {
  it("starts weeks on Monday in your time zone", () => {
    // Sunday 23:30 UTC is already Monday 00:30 in Lagos.
    expect(weekOf(new Date("2026-11-29T23:30:00Z"), "Africa/Lagos")).toBe("2026-11-30");
    expect(weekOf(new Date("2026-11-29T23:30:00Z"), "UTC")).toBe("2026-11-23");
    expect(weekOf(new Date("2026-12-02T12:00:00Z"), "America/New_York")).toBe("2026-11-30");
    expect(tzOffsetMinutes(new Date("2026-12-02T12:00:00Z"), "Africa/Lagos")).toBe(60);
    const { start, end } = weekRange("2026-11-30", "Africa/Lagos");
    expect(start.toISOString()).toBe("2026-11-29T23:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-06T23:00:00.000Z");
    expect(isWeek("2026-11-30")).toBe(true);
    expect(isWeek("2026-12-01")).toBe(false);
    expect(addDays("2026-11-30", -7)).toBe("2026-11-23");
    expect(weekLabel("2026-11-30")).toBe("30 Nov – 6 Dec");
    expect(weekLabel("2026-12-07")).toBe("7–13 Dec");
  });

  const form = (o: Record<string, string | string[]>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) f.append(k, x);
    return f;
  };

  it("needs at least one specific time slot", () => {
    expect(planFromForm(form({ applications: "10", notes: "3" }))).toEqual({ error: expect.stringMatching(/at least one time slot/) });
    expect(planFromForm(form({ day0: "1", time0: "9–11am", what0: "" }))).toEqual({ error: expect.stringMatching(/Say what you'll do/) });
    const p = planFromForm(form({ applications: "12", notes: "3", focus: "support roles", where: ["My matches (Strong and Good)"], day0: "2", time0: "9–11am", what0: "Apply to 3 Strong matches", day1: "0", time1: "6pm", what1: "Message Bola about Acme", done1: "on" }));
    expect(p).toEqual({ applications: 12, notes: 3, focus: "support roles", where: ["My matches (Strong and Good)"], blocks: [{ day: 0, time: "6pm", what: "Message Bola about Acme", done: true }, { day: 2, time: "9–11am", what: "Apply to 3 Strong matches", done: false }] });
  });

  it("counts only tailored applications, in plain sentences with no streaks", () => {
    const plan = { applications: 10, notes: 3, focus: "", where: [], blocks: [{ day: 0, time: "9am", what: "Apply to 3 Strong matches", done: true }, { day: 2, time: "9am", what: "Apply to 3 more", done: false }] };
    const p = progress(plan, { applied: 6, appliedWithApprovedCv: 4, notesSent: 1 });
    expect(p.lines).toEqual([
      "4 of 10 tailored applications sent.",
      "2 more marked Applied without an approved CV here, so they aren't counted as tailored.",
      "1 of 3 notes to people you know sent.",
      "1 of 2 time slots done.",
    ]);
    expect(JSON.stringify(p)).not.toMatch(/streak/i);
  });

  it("advises against volume and vague slots", () => {
    expect(planAdvice({ applications: 40, notes: 0, focus: "", where: [], blocks: [{ day: 0, time: "9am", what: "jobs", done: false }] }).join(" ")).toMatch(/More than 25[^]*Make each slot specific/);
    expect(planAdvice({ applications: 10, notes: 2, focus: "", where: [], blocks: [{ day: 0, time: "9am", what: "Apply to 2 Strong matches", done: false }] })).toEqual([]);
  });
});
