import { useEffect, useRef } from "react";
import { useStore } from "../../lib/store";
import { useTour, findActiveImport } from "../../lib/tour/controller";

/**
 * Resumes the deferred import walkthrough. When the welcome tour ended while an
 * import was still processing it set `pendingImportDemo`; the moment that import
 * flips to "ready" (and no other tour is running) we auto-play `import-demo`,
 * which spotlights the now-ready banner. If the import errors or is dealt with
 * first, the flag is cleared so nothing dangles.
 */
export default function TourImportWatcher() {
  const pending = useStore((s) => s.pendingImportDemo);
  const importJobs = useStore((s) => s.importJobs); // re-runs the effect as jobs progress
  const setPending = useStore((s) => s.setPendingImportDemo);
  const flowId = useTour((s) => s.flowId);
  const fired = useRef(false); // fire the resume exactly once

  useEffect(() => {
    if (!pending || flowId || fired.current) return; // wait for any running tour to finish first
    const job = findActiveImport();
    if (!job) {
      setPending(false); // import errored / was accepted / dismissed → nothing to demo
      return;
    }
    if (job.status === "ready") {
      // Don't clear `pending` yet — doing so re-runs this effect and would cancel the
      // timer. Mark fired, then start the demo and clear the flag together.
      fired.current = true;
      window.setTimeout(() => {
        useTour.getState().start("import-demo");
        setPending(false);
      }, 600);
    }
    // still uploading → keep waiting; this effect re-runs when importJobs changes
  }, [pending, importJobs, flowId, setPending]);

  return null;
}
