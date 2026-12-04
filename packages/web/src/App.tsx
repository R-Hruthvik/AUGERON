import { useEffect, useRef, type JSX } from "react";
import { CoordinateSplitPane } from "./components/CoordinateSplitPane";
import { CryptHeader } from "./components/CryptHeader";
import { HalloweenAtmosphere } from "./components/HalloweenAtmosphere";
import { NlsDocumentPane } from "./components/NlsDocumentPane";
import { ObsidianTooltip } from "./components/ObsidianTooltip";
import { RightDrawer, closeDrawerKeepingFocus } from "./components/RightDrawer";
import { RitualDock } from "./components/RitualDock";
import { ThresholdVeil } from "./components/ThresholdVeil";
import { isRepeatActivation } from "./components/clickGuard";
import { clearSelection, dispatchLine, getState, useWorkbench } from "./state/useWorkbenchStore";
import { advanceUnread, getShell, shellAction, useShell } from "./state/shellStore";

const VIEW_KEYS = new Set(["a", "h", "f", "u", "r"]);
/** Physical keys for the view letters. A non-Latin layout reports other characters, so the key position decides instead. */
const VIEW_CODES: ReadonlyMap<string, string> = new Map([
  ["KeyA", "a"],
  ["KeyH", "h"],
  ["KeyF", "f"],
  ["KeyU", "u"],
  ["KeyR", "r"],
]);

/** True when keystrokes belong to a text field, so View-Spec hotkeys must stay off. */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "INPUT" ||
    target.tagName === "SELECT" ||
    target.getAttribute("role") === "textbox"
  );
}

/**
 * The view letter a keypress asks for, or null. A Latin view letter in event.key always wins. An ASCII letter in event.key
 * is a Latin key the user typed, so CapsLock and Shift (which give "A") never reach the physical-key fallback. Only a
 * non-Latin layout, whose event.key is not ASCII, maps through the unshifted event.code.
 */
function viewLetter(event: KeyboardEvent): string | null {
  if (VIEW_KEYS.has(event.key)) return event.key;
  if (/^[A-Za-z]$/.test(event.key)) return null;
  if (event.shiftKey) return null;
  return VIEW_CODES.get(event.code) ?? null;
}

export function App(): JSX.Element {
  const splitCoord = useWorkbench((s) => s.splitCoord);
  const veilOpen = useWorkbench((s) => s.veilOpen);
  const theme = useWorkbench((s) => s.theme);
  const log = useWorkbench((s) => s.wb.log);
  const drawer = useShell((s) => s.drawer);
  const pinned = useShell((s) => s.pinned);
  const benchRef = useRef<HTMLDivElement | null>(null);
  // On screens 1024px and wider the drawer is a flex sibling of .stage__main, so it never covers the manuscript. Below
  // that it overlays the stage under a dark scrim (see .stage--drawer-open in index.css).
  const drawerOpen = drawer !== "closed";
  const stageClass = ["stage", pinned && drawerOpen ? "stage--pinned" : "", drawerOpen ? "stage--drawer-open" : ""]
    .filter((part) => part.length > 0)
    .join(" ");

  // While the veil is down the workbench is inert: no focus, no clicks, hidden from assistive tech.
  useEffect(() => {
    const bench = benchRef.current;
    if (!bench) return;
    bench.inert = veilOpen;
  }, [veilOpen]);

  // The Chronicle badge counts new System.Log lines in this one place, so it updates while the drawer is closed.
  // The baseline is the log at mount: the welcome entry is read from the start.
  const seenLog = useRef(log);
  useEffect(() => {
    const previous = seenLog.current;
    seenLog.current = log;
    if (previous === log) return;
    shellAction({ type: "setUnread", unread: advanceUnread(previous, log, getShell().unread) });
  }, [log]);

  // A focused button turns each held Enter repeat into a click. This capture listener stops those repeats before any
  // button sees them, so every command button is covered, including ones added later. Only the repeats are stopped.
  useEffect(() => {
    const onRepeatKey = (event: KeyboardEvent): void => {
      if (event.target instanceof HTMLButtonElement && isRepeatActivation(event.key, event.repeat)) event.preventDefault();
    };
    window.addEventListener("keydown", onRepeatKey, true);
    return () => window.removeEventListener("keydown", onRepeatKey, true);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      // A held key repeats, and an IME composition is still being typed. Neither should run a command.
      if (event.repeat || event.isComposing) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (getState().veilOpen) return;
      if (isTyping(event.target) || isTyping(document.activeElement)) return;
      if (event.key === "Escape") {
        // Escape shuts an open drawer first. Only with the drawer closed does it clear the selection.
        if (getShell().drawer !== "closed") {
          closeDrawerKeepingFocus();
          return;
        }
        clearSelection();
        return;
      }
      // "/" moves the cursor to the command line, as the placeholder says.
      if (event.key === "/") {
        event.preventDefault();
        document.querySelector<HTMLInputElement>(".command-line__input")?.focus();
        return;
      }
      const letter = viewLetter(event);
      if (letter !== null) {
        void dispatchLine(`View.Spec(${letter})`);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <main ref={benchRef} className="bench">
        {theme === "halloween" ? <HalloweenAtmosphere /> : null}
        <h1 className="visually-hidden">Augeron workbench</h1>
        <CryptHeader />
        <div className={stageClass}>
          <div className="stage__main">
            <div className={splitCoord ? "stage__body stage__body--split" : "stage__body"}>
              <div className="stage__manuscript">
                <NlsDocumentPane />
              </div>
              {splitCoord ? <CoordinateSplitPane key={splitCoord} coord={splitCoord} /> : null}
            </div>
            <RitualDock />
          </div>
          <RightDrawer />
        </div>
        <ObsidianTooltip />
      </main>
      {veilOpen ? <ThresholdVeil /> : null}
    </>
  );
}
