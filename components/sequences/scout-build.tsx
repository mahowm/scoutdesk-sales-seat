"use client";

import { useEffect, useState } from "react";
import { buildProgress, BUILD_STATUS } from "@/lib/scout/build-view";

export function ScoutBuild({ reducedMotion }: { reducedMotion?: boolean }) {
  const [motion, setMotion] = useState(reducedMotion ?? false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (reducedMotion !== undefined) {
      setMotion(reducedMotion);
      return;
    }
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => setMotion(query.matches);
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, [reducedMotion]);

  useEffect(() => {
    if (motion) return;
    const timer = window.setInterval(() => setTick((current) => current + 1), 700);
    return () => window.clearInterval(timer);
  }, [motion]);

  const view = buildProgress({ tick, reducedMotion: motion });

  return (
    <section className="scout-build max-w-full rounded-xl border border-line bg-card p-3" aria-label={BUILD_STATUS}>
      <p className="text-sm font-semibold text-pine" role="status" aria-live="polite">{view.status}</p>
      <div className="scout-build-bar mt-2 h-1.5 overflow-hidden rounded-full bg-line" aria-hidden="true">
        <div className="h-full rounded-full bg-copper" style={{ width: `${Math.round(view.progress * 100)}%` }} />
      </div>
      <ol className="mt-3 grid gap-2" aria-hidden="true">
        {view.lanes.map((lane) => (
          <li key={lane.title} className="scout-lane rounded-lg bg-paper p-2">
            <h3 className="text-sm font-semibold text-ink">{lane.title}</h3>
            <ul className="mt-2 grid gap-1.5">
              {lane.steps.slice(0, lane.revealed).map((step) => (
                <li key={step} className="scout-card rounded-lg border border-line bg-moss px-2.5 py-1.5 text-sm text-pine">{step}</li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  );
}
