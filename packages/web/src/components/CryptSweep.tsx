import { useEffect, useRef, useState, type JSX } from "react";
import { useWorkbench } from "../state/useWorkbenchStore";
import { prefersReducedMotion } from "./motion";

interface Props {
  /** Bumped by each successful Spec.Audit. Each change replays the crimson sweep across the sheet. */
  auditNonce: number;
  /** The pulse nonce of a Doc.InjectFlaw run, or 0. Each change replays the edge pulse. */
  flawNonce: number;
}

/**
 * Two short crimson flashes over the manuscript sheet. A Spec.Audit run sweeps a light bar from top to bottom (420ms).
 * A Doc.InjectFlaw run pulses the sheet's edges (220ms). Both draw only in halloween, and both are skipped under
 * prefers-reduced-motion. The starting nonce is read on mount, so a theme switch does not replay a run that already
 * happened.
 */
export function CryptSweep({ auditNonce, flawNonce }: Props): JSX.Element | null {
  const theme = useWorkbench((s) => s.theme);
  // Each run gets a number. The number keys the element, so React mounts a new one and the CSS animation starts again.
  const [sweepRun, setSweepRun] = useState(0);
  const [flawRun, setFlawRun] = useState(0);
  const seenAudit = useRef(auditNonce);
  const seenFlaw = useRef(flawNonce);

  useEffect(() => {
    if (auditNonce === seenAudit.current) return;
    seenAudit.current = auditNonce;
    if (theme === "halloween" && auditNonce > 0 && !prefersReducedMotion()) setSweepRun(auditNonce);
  }, [auditNonce, theme]);

  useEffect(() => {
    if (flawNonce === seenFlaw.current) return;
    seenFlaw.current = flawNonce;
    if (theme === "halloween" && flawNonce > 0 && !prefersReducedMotion()) setFlawRun(flawNonce);
  }, [flawNonce, theme]);

  // Leaving halloween drops a run in progress. Otherwise a return to halloween inside the animation window would remount
  // the element and replay the old run.
  useEffect(() => {
    if (theme === "halloween") return;
    setSweepRun(0);
    setFlawRun(0);
  }, [theme]);

  if (theme !== "halloween") return null;
  return (
    <>
      {sweepRun > 0 ? (
        <div key={`sweep-${sweepRun}`} className="crypt-sweep" onAnimationEnd={() => setSweepRun(0)} />
      ) : null}
      {flawRun > 0 ? (
        <div key={`flaw-${flawRun}`} className="crypt-flaw" onAnimationEnd={() => setFlawRun(0)} />
      ) : null}
    </>
  );
}
