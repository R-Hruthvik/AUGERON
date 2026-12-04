import { useMemo, type JSX, type MouseEvent } from "react";
import { flattenNodes, type FlagType } from "@augeron/core";
import { closeSplit, useWorkbench } from "../state/useWorkbenchStore";
import { isRepeatClick } from "./clickGuard";
import { sheetVisibleIds } from "./lanternModel";
import { focusCoordRow } from "./scrollToCoord";
import { noteRevealFailure, revealNode } from "./revealNode";
import { MarkdownBlock } from "./MarkdownBlock";
import { OberonTextRenderer } from "./OberonTextRenderer";
import { RedlineCallout } from "./RedlineCallout";

const FLAG_LABELS: Record<FlagType, string> = {
  UNVERIFIED_CLAIM: "UNVERIFIED",
  CONTRADICTION: "CONTRADICTION",
  AMBIGUOUS_TERM: "AMBIGUOUS",
  REQUIREMENT_SMELL: "SMELL",
  BROKEN_REF: "BROKEN REF",
};

/**
 * The Dual-Manuscript mirror: the paragraph at one § address, pinned beside the main sheet. Its header holds a
 * "Jump to" control that brings the sheet to the paragraph and selects it. When the view or Brief mode hides the
 * paragraph, Jump runs View.Spec(a) first, the same as a lantern. The body keeps the paragraph's text and its redline
 * callouts. The pane fills its stage cell and scrolls on its own.
 */
export function CoordinateSplitPane({ coord }: { coord: string }): JSX.Element {
  const tree = useWorkbench((s) => s.wb.history.present);
  const view = useWorkbench((s) => s.wb.activeViewSpec);
  const level = useWorkbench((s) => s.wb.activeLevel);
  const brief = useWorkbench((s) => s.wb.activeBrief);
  const node = flattenNodes(tree).find((candidate) => candidate.coordinate === coord) ?? null;
  const visible = useMemo(() => sheetVisibleIds(tree, view, level, brief), [tree, view, level, brief]);
  const onSheet = node !== null && visible.has(node.id);

  const jump = (event: MouseEvent<HTMLButtonElement>): void => {
    if (!node || isRepeatClick(event.detail)) return;
    void revealNode({ id: node.id, coordinate: coord, onSheet }).then(
      (found) => {
        if (found) focusCoordRow(coord);
        else noteRevealFailure(coord);
      },
      () => noteRevealFailure(coord),
    );
  };

  return (
    <div className="split-pane" data-split-coord={coord}>
      <header className="split-pane__head">
        <span>
          Following <span className="coord-ref coord-ref--static split-pane__target">{coord}</span>
        </span>
        <span className="split-pane__actions">
          {node ? (
            <button type="button" className="plain-button" data-tip={`Bring the sheet to ${coord} and select it`} onClick={jump}>
              Jump to {coord}
            </button>
          ) : null}
          <button type="button" className="plain-button" onClick={closeSplit}>
            close
          </button>
        </span>
      </header>
      {node ? (
        <div className="split-pane__body">
          <div className="node__text">
            <MarkdownBlock text={node.rawText} idPrefix={`split-${node.id}`} plainClickRuns={false} sourceCoord={coord} />
          </div>
          {node.flags.map((flag, index) => (
            <RedlineCallout key={`${flag.type}-${index}`} label={FLAG_LABELS[flag.type]} sourceCoord={coord}>
              <OberonTextRenderer
                text={flag.relatedCoordinate ? `${flag.message} [${flag.type} <-> ${flag.relatedCoordinate}]` : flag.message}
                idPrefix={`split-flag-${node.id}-${index}`}
                plainClickRuns={false}
                sourceCoord={coord}
              />
            </RedlineCallout>
          ))}
        </div>
      ) : (
        <p className="split-pane__body">{coord} is not in this document.</p>
      )}
    </div>
  );
}
