import type { JSX } from "react";
import { CommandLine } from "./CommandLine";
import { SystemLogPane } from "./SystemLogPane";
import { SystemToolPane } from "./SystemToolPane";

/**
 * The open workbench rail on the right: the command line on top, then System.Tool (Grimoire) and System.Log (Chronicle),
 * both always visible. It is a flex sibling of the document pane, so it never covers text. Below 960px it stacks under
 * the document. The header's Focus toggle collapses it for full reading width.
 */
export function WorkbenchRail(): JSX.Element {
  return (
    <aside id="workbench-rail" className="rail" aria-label="Command line, System.Tool and System.Log">
      <div className="rail__command">
        <CommandLine />
      </div>
      <section className="rail__tool" aria-label="Grimoire, System.Tool">
        <SystemToolPane />
      </section>
      <section className="rail__log" aria-label="Chronicle, System.Log">
        <SystemLogPane />
      </section>
    </aside>
  );
}
