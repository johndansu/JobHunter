import { describe, expect, it } from "vitest";
import { blocking, factLock, specificity } from "./checks";
import { parseCvText, withCvDefaults } from "./cv";
import { claimDrill } from "./interview";
import { EMPTY_PROFILE } from "./profile";
import { readBackCv, renderCv } from "./render";
import type { Requirements } from "./requirements";
import { buildCvDoc, changeLog, cvDocToText, evidenceMatrix, parseCvDocText } from "./tailor";

// Fictional candidate with two jobs and two projects.
const MASTER = [
  "Temi Sample",
  "temi@example.com · +234 800 000 0000 · Abuja, Nigeria",
  "",
  "Experience",
  "Backend Engineer | Brightline Ltd | Jan 2022 – Present",
  "- Built Django APIs with token authentication for 8 client teams.",
  "IT Support Officer | Northfield Mills Limited | Jan 2020 – Dec 2021",
  "- Maintained the office network and user accounts.",
  "",
  "Selected projects",
  "Ledgerline – Invoice Tracker | Python, FastAPI, PostgreSQL",
  "- Built an invoice tracker that reconciles payments across 3 bank feeds.",
  "Quillmark – Markdown Notes | React, TypeScript",
  "- Built an offline-first notes app with full-text search.",
  "",
  "Education",
  "B.Sc. Computer Science, Riverside University (2019)",
  "",
  "Skills",
  "Python, Django, FastAPI, PostgreSQL, React, TypeScript",
].join("\n");

const cv = { ...withCvDefaults(parseCvText(MASTER)), text: MASTER };
const profile = { ...EMPTY_PROFILE, skills: ["Python", "Django", "FastAPI", "PostgreSQL", "React", "TypeScript"], years: 4 };
const req: Requirements = {
  skills: [
    { skill: "React", level: "must", quote: "Strong React skills." },
    { skill: "TypeScript", level: "must", quote: "TypeScript in production." },
  ],
  years: null, languages: [], degree: null, seniority: null,
} as Requirements;

describe("projects in the master CV", () => {
  it("reads one-line \"Name | tools\" project headers", () => {
    expect(cv.projects.map((p) => [p.name, p.tools, p.lines])).toEqual([
      ["Ledgerline – Invoice Tracker", ["Python", "FastAPI", "PostgreSQL"], ["Built an invoice tracker that reconciles payments across 3 bank feeds."]],
      ["Quillmark – Markdown Notes", ["React", "TypeScript"], ["Built an offline-first notes app with full-text search."]],
    ]);
    expect(cv.roles).toHaveLength(2);
  });
});

describe("projects in the tailored CV", () => {
  // The master CV has no summary, so the draft leaves a blank; fill it as the candidate would.
  const doc = { ...buildCvDoc(cv, profile, req), summary: "Backend engineer building APIs and tools in Python and React." };
  const text = cvDocToText(doc);

  it("puts the projects most relevant to the job first, word for word", () => {
    expect(doc.projects.map((p) => p.name)).toEqual(["Quillmark – Markdown Notes", "Ledgerline – Invoice Tracker"]);
    expect(text).toContain("PROJECTS\nQuillmark – Markdown Notes | React, TypeScript\n- Built an offline-first notes app with full-text search.\n");
    expect(text.indexOf("EXPERIENCE")).toBeLessThan(text.indexOf("PROJECTS"));
    expect(text.indexOf("PROJECTS")).toBeLessThan(text.indexOf("EDUCATION"));
  });

  it("survives editing as plain text", () => {
    expect(parseCvDocText(text)).toEqual(doc);
  });

  it("passes the fact lock as built, and blocks a project that isn't on the CV", () => {
    expect(blocking(factLock({ kind: "cv", text, cv, profile }))).toEqual([]);
    const invented = text.replace("PROJECTS\n", "PROJECTS\nPaygrid – Payroll Engine | Python\n- Ran payroll for a company.\n\n");
    expect(blocking(factLock({ kind: "cv", text: invented, cv, profile })).map((f) => f.id)).toContain("project");
    const numbers = text.replace("3 bank feeds", "12 bank feeds");
    expect(blocking(factLock({ kind: "cv", text: numbers, cv, profile })).map((f) => f.id)).toContain("number");
    const tool = text.replace("| React, TypeScript", "| React, TypeScript, Kubernetes");
    expect(blocking(factLock({ kind: "cv", text: tool, cv, profile })).map((f) => f.id)).toContain("skill");
  });

  it("shows project lines in the change log and checks them for detail", () => {
    const log = changeLog(parseCvDocText(text), cv, req);
    expect(log.filter((e) => e.where.startsWith("Project:")).map((e) => [e.where, e.status])).toEqual([
      ["Project: Quillmark – Markdown Notes", "from_cv"],
      ["Project: Ledgerline – Invoice Tracker", "from_cv"],
    ]);
    const vague = cvDocToText({ ...doc, projects: [{ name: "Quillmark – Markdown Notes", tools: [], lines: ["Worked on things."] }] });
    expect(specificity(parseCvDocText(vague)).map((f) => f.quote)).toContain("Worked on things.");
  });

  it("uses projects as proof when no job shows a skill", () => {
    const ev = evidenceMatrix(req, cv, profile);
    expect(ev.find((e) => e.requirement === "React")).toMatchObject({ status: "met", proof: { role: "Project: Quillmark – Markdown Notes" } });
  });

  it("drills each project line for the interview", () => {
    const d = claimDrill(doc, profile.skills).filter((x) => x.role.startsWith("Project:"));
    expect(d.map((x) => x.role)).toEqual(["Project: Quillmark – Markdown Notes", "Project: Ledgerline – Invoice Tracker"]);
    expect(d[1].prompts.join(" ")).toMatch(/How did you arrive at 3/);
    expect(d[0].prompts.join(" ")).toMatch(/show me the code or a demo/);
  });

  it("renders to PDF and Word, and reads back with projects kept apart from jobs", async () => {
    const r = await renderCv(text);
    for (const fmt of ["pdf", "docx"] as const) {
      const rb = await readBackCv(fmt === "pdf" ? r.pdf : r.docx, fmt, r.doc, r.substitutions);
      const failed = rb.checks.filter((c) => c.status === "fail");
      expect(failed, `${fmt}: ${JSON.stringify(failed)}`).toEqual([]);
      expect(rb.checks.find((c) => c.label === "Projects read correctly")?.status).toBe("pass");
      expect(rb.checks.find((c) => c.label === "Job titles, employers and dates read correctly")?.detail).toBe("2 roles");
    }
  });

  it("keeps CVs without projects exactly as before", () => {
    const plain = buildCvDoc({ ...cv, projects: [] }, profile, req);
    expect(cvDocToText(plain)).not.toContain("PROJECTS");
    expect(parseCvDocText(cvDocToText(plain)).projects).toEqual([]);
  });
});
