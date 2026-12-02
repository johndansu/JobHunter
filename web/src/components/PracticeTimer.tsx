"use client";

import { useEffect, useState } from "react";

/** Thinking time, then answer time, like a recorded-video interview. Nothing is recorded or sent anywhere. */
export function PracticeTimer({ questions }: { questions: string[] }) {
  const [i, setI] = useState(0);
  const [phase, setPhase] = useState<"idle" | "think" | "answer" | "done">("idle");
  const [left, setLeft] = useState(0);
  const [think, setThink] = useState(30);
  const [answer, setAnswer] = useState(120);

  useEffect(() => {
    if (phase !== "think" && phase !== "answer") return;
    const t = setTimeout(() => {
      if (left > 1) return setLeft(left - 1);
      // Time's up: thinking turns into answering, answering ends.
      if (phase === "think") {
        setPhase("answer");
        setLeft(answer);
      } else setPhase("done");
    }, 1000);
    return () => clearTimeout(t);
  }, [phase, left, answer]);

  if (!questions.length) return null;
  const q = questions[i % questions.length];
  const mmss = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;

  return (
    <div className="space-y-3 text-sm">
      <p className="rounded border border-line bg-bg p-3 text-base">{q}</p>
      <div className="flex flex-wrap items-center gap-3">
        {phase === "idle" || phase === "done" ? (
          <button type="button" className="rounded bg-accent px-3 py-1.5 font-medium text-white" onClick={() => { setPhase("think"); setLeft(think); }}>
            {phase === "done" ? "Again" : "Start"}
          </button>
        ) : (
          <>
            <span className={`font-mono text-2xl ${phase === "answer" && left <= 15 ? "text-bad" : ""}`} aria-live="polite">{mmss}</span>
            <span className="text-muted">{phase === "think" ? "Think" : "Answer out loud"}</span>
            <button
              type="button"
              className="underline"
              onClick={() => {
                if (phase === "think") {
                  setPhase("answer");
                  setLeft(answer);
                } else setPhase("done");
              }}
            >
              {phase === "think" ? "Ready" : "Finished"}
            </button>
          </>
        )}
        <button type="button" className="underline" onClick={() => { setI((n) => n + 1); setPhase("idle"); }}>Next question</button>
      </div>
      <div className="flex flex-wrap gap-3 text-xs text-muted">
        <label>Think <select value={think} onChange={(e) => setThink(+e.target.value)} className="rounded border border-line bg-bg px-1 py-0.5">{[15, 30, 60].map((s) => <option key={s} value={s}>{s}s</option>)}</select></label>
        <label>Answer <select value={answer} onChange={(e) => setAnswer(+e.target.value)} className="rounded border border-line bg-bg px-1 py-0.5">{[60, 90, 120, 180].map((s) => <option key={s} value={s}>{s / 60} min</option>)}</select></label>
      </div>
    </div>
  );
}
