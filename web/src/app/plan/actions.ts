"use server";

import { redirect } from "next/navigation";
import { isWeek, planAdvice, planFromForm } from "@/server/lib/weekPlan";
import { saveReview, savePlan, toggleBlock } from "@/server/plans";

const weekOfForm = (f: FormData) => {
  const w = f.get("week");
  if (!isWeek(w)) redirect("/plan?error=Unknown%20week");
  return w as string;
};
const back = (week: string, m: { error?: string; ok?: string }) =>
  redirect(`/plan?week=${week}&${m.error ? `error=${encodeURIComponent(m.error)}` : `ok=${encodeURIComponent(m.ok ?? "")}`}`);

export async function savePlanAction(formData: FormData) {
  const week = weekOfForm(formData);
  const plan = planFromForm(formData);
  if ("error" in plan) back(week, { error: plan.error });
  await savePlan(week, plan as Exclude<typeof plan, { error: string }>);
  const advice = planAdvice(plan as Exclude<typeof plan, { error: string }>);
  back(week, { ok: ["Plan saved.", ...advice].join(" ") });
}

export async function toggleBlockAction(formData: FormData) {
  const week = weekOfForm(formData);
  await toggleBlock(week, Number(formData.get("index")));
  redirect(`/plan?week=${week}`);
}

export async function saveReviewAction(formData: FormData) {
  const week = weekOfForm(formData);
  await saveReview(week, String(formData.get("review") ?? ""));
  back(week, { ok: "Review saved." });
}
