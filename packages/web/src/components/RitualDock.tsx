import { useMemo, type JSX } from "react";
import { countProjected, flattenNodes, projectTree, type ViewSpecCode } from "@augeron/core";
import { clearSelection, dispatchLine, useWorkbench } from "../state/useWorkbenchStore";
import { CommandLine } from "./CommandLine";

const RUNES: readonly { code: ViewSpecCode; key: string; label: string; tip: string }[] = [
  { code: "a", key: "[a]", label: "All", tip: "View.Spec(a) · the full document" },
  { code: "h", key: "[h]", label: "Skeleton", tip: "View.Spec(h) · headings only" },
  { code: "f", key: "[f]", label: "Skim", tip: "View.Spec(f) · first sentence of each paragraph, plus flagged sentences" },
  { code: "u", key: "[u]", label: "Unverified", tip: "View.Spec(u) · claims and assumptions with no citation" },
  { code: "r", key: "[r]", label: "Conflicts", tip: "View.Spec(r) · requirements and flagged paragraphs" },
];

/**
 * The floating ritual dock under the manuscript. Row one is the command line, Spec.Audit, and Undo. Row two is the
 * View-Spec runes, each with its visible and total paragraph count, then the scope line. It is a flex sibling of the
 * manuscript, not an overlay, so it never covers a paragraph.
 */
export function RitualDock(): JSX.Element {
  const tree = useWorkbench((s) => s.wb.history.present);
  const view = useWorkbench((s) => s.wb.activeViewSpec);
  const level = useWorkbench((s) => s.wb.activeLevel);
  const brief = useWorkbench((s) => s.wb.activeBrief);
  const selectedCount = useWorkbench((s) => s.wb.selectedNodeIds.length);

  const total = useMemo(() => flattenNodes(tree).length, [tree]);
  const visible = useMemo(
    () => new Map(RUNES.map(({ code }) => [code, countProjected(projectTree(tree, code, level))])),
    [tree, level],
  );

  return (
    <div className="ritual-dock-wrap">
      <section className="ritual-dock" aria-label="Ritual dock">
        <div className="ritual-dock__commands">
          <CommandLine />
          <button
            type="button"
            className="ritual-dock__primary"
            data-tip="Spec.Audit · check the document for contradictions, broken references, vague terms and uncited claims"
            onClick={() => void dispatchLine("Spec.Audit")}
          >
            Spec.Audit
          </button>
          <button
            type="button"
            className="ritual-dock__quiet"
            data-tip="System.Undo · restore the previous text"
            onClick={() => void dispatchLine("System.Undo")}
          >
            Undo
          </button>
        </div>

        <div className="ritual-dock__runes" role="group" aria-label="View-Spec runes">
          {RUNES.map(({ code, key, label, tip }) => (
            <button
              key={code}
              type="button"
              className="rune"
              aria-pressed={brief === undefined && view === code}
              data-tip={tip}
              onClick={() => void dispatchLine(`View.Spec(${code})`)}
            >
              <span className="rune__key">{key}</span>
              <span className="rune__label">{label}</span>
              <span className="rune__count">
                {visible.get(code) ?? 0}/{total}
              </span>
            </button>
          ))}
          <button
            type="button"
            className="rune"
            aria-pressed={brief !== undefined}
            data-tip="View.Brief(2) · the two key sentences of each section, with addresses"
            onClick={() => void dispatchLine("View.Brief(2)")}
          >
            <span className="rune__label">Brief</span>
          </button>
        </div>

        <p className="ritual-dock__scope">
          {selectedCount === 0 ? (
            <span>Scope: whole document</span>
          ) : (
            <span className="ritual-dock__scope-active">
              Scope: selection, {selectedCount} {selectedCount === 1 ? "paragraph" : "paragraphs"}
            </span>
          )}
          {selectedCount > 0 ? (
            <button
              type="button"
              className="plain-button"
              data-tip="Clear the selection. Commands then act on the whole document. Escape does the same."
              onClick={clearSelection}
            >
              clear
            </button>
          ) : null}
        </p>
      </section>
    </div>
  );
}
