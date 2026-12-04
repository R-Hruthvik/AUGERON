import type { JSX } from "react";
import { flattenNodes, type FlagType } from "@augeron/core";
import { closeSplit, setSelection, useWorkbench } from "../state/useWorkbenchStore";
import { focusCoordRow, scrollToCoord } from "./scrollToCoord";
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
 * "Jump to" control that scrolls the sheet to the paragraph and selects it. The body keeps the paragraph's text and
 * its redline callouts. The pane fills its stage cell and scrolls on its own.
 */
export function CoordinateSplitPane({ coord }: { coord: string }): JSX.Element {
  const tree = useWorkbench((s) => s.wb.history.present);
  const node = flattenNodes(tree).find((candidate) => candidate.coordinate === coord) ?? null;

  const jump = (): void => {
    if (!node) return;
    scrollToCoord(coord);
    setSelection([node.id], "");
    focusCoordRow(coord);
  };

  return (
    <div className="split-pane" data-split-coord={coord}>
      <header className="split-pane__head">
        <span>
          Following <span className="coord-ref coord-ref--static split-pane__target">{coord}</span>
        </span>
        <span className="split-pane__actions">
          {node ? (
            <button type="button" className="plain-button" data-tip={`Scroll the sheet to ${coord} and select it`} onClick={jump}>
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
