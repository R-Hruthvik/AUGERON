import { useMemo, type JSX } from "react";
import { countProjected, flattenNodes, projectTree, type ViewSpecCode } from "@augeron/core";
import { cancelSourceEdit, clearSelection, useWorkbench } from "../state/useWorkbenchStore";
import { OberonTextRenderer } from "./OberonTextRenderer";
import { runOnClick } from "./runClick";

const PILLS: readonly { code: ViewSpecCode; label: string; tip: string }[] = [
  { code: "a", label: "All", tip: "View.Spec(a) · the full document" },
  { code: "h", label: "Skeleton", tip: "View.Spec(h) · headings only" },
  { code: "f", label: "Skim", tip: "View.Spec(f) · first sentence of each paragraph, plus flagged sentences" },
  { code: "u", label: "Unverified", tip: "View.Spec(u) · claims and assumptions with no citation" },
  { code: "r", label: "Conflicts", tip: "View.Spec(r) · requirements and flagged paragraphs" },
];

/**
 * The 40px X-Ray ribbon pinned at the top of the document pane. Left: the View-Spec pills, each with its visible and total
 * paragraph count in the tooltip. Right: Spec.Audit and Undo. While Edit.Source is open it shows Edit.Done and Cancel
 * instead, so the editor below can take the whole pane. A scope chip shows only while a selection exists.
 */
export function XRayRibbon({ sourceEdit }: { sourceEdit: boolean }): JSX.Element {
  const tree = useWorkbench((s) => s.wb.history.present);
  const view = useWorkbench((s) => s.wb.activeViewSpec);
  const level = useWorkbench((s) => s.wb.activeLevel);
  const brief = useWorkbench((s) => s.wb.activeBrief);
  const selectedCount = useWorkbench((s) => s.wb.selectedNodeIds.length);

  const total = useMemo(() => flattenNodes(tree).length, [tree]);
  const visible = useMemo(
    () => new Map(PILLS.map(({ code }) => [code, countProjected(projectTree(tree, code, level))])),
    [tree, level],
  );

  if (sourceEdit) {
    return (
      <div className="xray" role="toolbar" aria-label="Edit.Source">
        <span className="xray__title">Edit.Source</span>
        <span className="xray__end">
          <OberonTextRenderer text="Edit.Done" idPrefix="doc-done" plainClickRuns={true} />
          <button type="button" className="xray__quiet" onClick={cancelSourceEdit}>
            Cancel (Esc)
          </button>
        </span>
      </div>
    );
  }

  return (
    <div className="xray" role="toolbar" aria-label="X-Ray view specs">
      <div className="xray__pills" role="group" aria-label="View-Spec">
        {PILLS.map(({ code, label, tip }) => (
          <button
            key={code}
            type="button"
            className="rune"
            aria-pressed={brief === undefined && view === code}
            aria-label={`${label}, ${visible.get(code) ?? 0} of ${total} paragraphs`}
            data-tip={`${tip} · ${visible.get(code) ?? 0}/${total}`}
            onClick={runOnClick(`View.Spec(${code})`)}
          >
            <span className="rune__key">[{code}]</span>
            <span className="rune__label">{label}</span>
          </button>
        ))}
        <button
          type="button"
          className="rune"
          aria-pressed={brief !== undefined}
          data-tip="View.Brief(2) · the two key sentences of each section, with addresses"
          onClick={runOnClick("View.Brief(2)")}
        >
          <span className="rune__label">Brief</span>
        </button>
      </div>
      <span className="xray__end">
        {selectedCount > 0 ? (
          <button
            type="button"
            className="xray__scope"
            data-tip="Clear the selection. Commands then act on the whole document. Escape does the same."
            onClick={clearSelection}
          >
            {selectedCount} selected · clear
          </button>
        ) : null}
        <button
          type="button"
          className="btn-ember"
          data-tip="Spec.Audit · check the document for contradictions, broken references, vague terms and uncited claims"
          onClick={runOnClick("Spec.Audit")}
        >
          Spec.Audit
        </button>
        <button
          type="button"
          className="xray__quiet"
          data-tip="System.Undo · restore the previous text"
          onClick={runOnClick("System.Undo")}
        >
          Undo
        </button>
      </span>
    </div>
  );
}
