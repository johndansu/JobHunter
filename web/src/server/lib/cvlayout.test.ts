import { describe, expect, it } from "vitest";
import { parseCvText } from "./cv";
import { findSkills } from "./skills";

// A fictional CV in the "dates first" layout many PDF templates produce:
// dates, then location, then title, then employer; projects in their own section;
// skills grouped under sub-headings with levels; PDF line wrapping.
const CV = [
  "TEMI SAMPLE",
  "Backend Engineer",
  "temi@example.com +234 800 000 0000 Abuja, Nigeria github.com/temi-sample",
  "linkedin.com/in/temi-sample",
  "PROFESSIONAL EXPERIENCE",
  "2022 – Present",
  "Abuja, Nigeria (Remote)",
  "Contract Backend Engineer",
  "Independent – Various Clients",
  "Delivered backend services for 8 client projects, each with its own deployment and",
  "monitoring setup.",
  "Built Django APIs with token authentication.",
  "2020 – 2022",
  "Kano, Nigeria",
  "IT Support Officer",
  "Northfield Mills Limited",
  "Maintained the office network and user accounts.",
  "2019 – 2020 Industrial Training – Software Development",
  "Federal Ministry of Digital Services",
  "Tested internal tools and wrote user guides.",
  "SELECTED PROJECTS",
  "Live · GitHub Ledgerline – Invoice Tracker",
  "Python, FastAPI, PostgreSQL",
  "Built an invoice tracker that sends reminders and reconciles payments across",
  "3 bank feeds, with role-based access.",
  "GitHub Quillmark – Markdown Notes",
  "React, TypeScript, Vite",
  "Built an offline-first notes app with full-text search.",
  "PROFESSIONAL SUMMARY",
  "Backend engineer working on contracts and in-house teams, focused on reliable APIs.",
  "EDUCATION",
  "2015 – 2019 Bachelor of Science (B.Sc.) in Computer Science",
  "Riverside University, Lokoja",
  "CORE SKILLS",
  "Programming Languages",
  "Python (Advanced)",
  "TypeScript (Intermediate)",
  "Databases",
  "PostgreSQL, SQLite",
  "Engineering Practices",
  "System Design (Foundational-",
  "Intermediate)",
].join("\n");

describe("CV reader: dates-first layout", () => {
  const cv = parseCvText(CV);

  it("reads title and employer below the dates, skipping the location line", () => {
    expect(cv.roles.map((r) => [r.title, r.employer, r.start, r.end])).toEqual([
      ["Contract Backend Engineer", "Independent – Various Clients", "2022", "Present"],
      ["IT Support Officer", "Northfield Mills Limited", "2020", "2022"],
      ["Industrial Training – Software Development", "Federal Ministry of Digital Services", "2019", "2020"],
    ]);
    expect(cv.roles.every((r) => !r.flags.includes("employer not found") && !r.flags.includes("title not found"))).toBe(true);
  });

  it("joins lines the PDF wrapped, and keeps each role's own bullets", () => {
    expect(cv.roles[0].bullets).toEqual([
      "Delivered backend services for 8 client projects, each with its own deployment and monitoring setup.",
      "Built Django APIs with token authentication.",
    ]);
    expect(cv.roles[1].bullets).toEqual(["Maintained the office network and user accounts."]);
    expect(cv.roles[2].bullets).toEqual(["Tested internal tools and wrote user guides."]);
  });

  it("keeps projects apart from jobs", () => {
    expect(cv.projects).toEqual([
      { name: "Ledgerline – Invoice Tracker", tools: ["Python", "FastAPI", "PostgreSQL"], lines: ["Built an invoice tracker that sends reminders and reconciles payments across 3 bank feeds, with role-based access."], quote: "Live · GitHub Ledgerline – Invoice Tracker\nPython, FastAPI, PostgreSQL" },
      { name: "Quillmark – Markdown Notes", tools: ["React", "TypeScript", "Vite"], lines: ["Built an offline-first notes app with full-text search."], quote: "GitHub Quillmark – Markdown Notes\nReact, TypeScript, Vite" },
    ]);
    expect(cv.roles.flatMap((r) => r.bullets).join(" ")).not.toMatch(/Ledgerline|invoice/i);
  });

  it("finds the location in the contact line and the school under the degree", () => {
    expect(cv.contact.location).toBe("Abuja, Nigeria");
    expect(cv.education).toEqual([{ text: "2015 – 2019 Bachelor of Science (B.Sc.) in Computer Science · Riverside University, Lokoja" }]);
  });

  it("treats skill sub-headings as headings and drops level labels", () => {
    const skills = cv.skills.map((s) => s.skill);
    expect(skills).toEqual(expect.arrayContaining(["Python", "TypeScript", "PostgreSQL", "SQLite"]));
    expect(skills).not.toEqual(expect.arrayContaining(["Programming Languages"]));
    expect(skills.some((s) => /^Databases$|^Engineering Practices$|\(Advanced\)|Foundational/.test(s))).toBe(false);
  });

  it("doesn't turn \"working on contracts\" into a legal skill", () => {
    expect(cv.skills.map((s) => s.skill)).not.toContain("Contract drafting");
    expect(findSkills("Experience drafting contracts and NDAs.").map((s) => s.skill)).toContain("Contract drafting");
  });
});

describe("CV reader: the classic layout still works", () => {
  it("reads title and employer above the dates", () => {
    const cv = parseCvText(["Ada Sample", "", "Experience", "Customer Support Lead | Paystackish Ltd", "Jan 2022 – Present", "- Cut first-response time by 40%."].join("\n"));
    expect(cv.roles.map((r) => [r.title, r.employer, r.bullets])).toEqual([["Customer Support Lead", "Paystackish Ltd", ["Cut first-response time by 40%."]]]);
  });
});
