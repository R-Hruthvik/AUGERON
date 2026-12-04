import { useMemo, type JSX } from "react";
import { scoreDocument } from "@augeron/core";
import { useWorkbench } from "../state/useWorkbenchStore";
import { useShell } from "../state/shellStore";
import { ViewChip } from "./ViewChip";
import { LanternRidge } from "./LanternRidge";
import { conflictParagraphCount, flagsById } from "./lanternModel";
import { isRepeatClick } from "./clickGuard";
import { toggleDrawerFromHeader } from "./RightDrawer";
import { runOnClick } from "./runClick";
import type { ThemeName } from "../theme";

const THEME_CHOICES: readonly { name: ThemeName; tip: string }[] = [
  { name: "halloween", tip: "View.Theme(halloween) · crypt scriptorium, the default" },
  { name: "light", tip: "View.Theme(light) · drafting film" },
  { name: "dark", tip: "View.Theme(dark) · night sheet" },
];

/** The specimens the header loads. Each button runs its command on a plain click. */
const SPECIMENS: readonly { label: string; command: string }[] = [
  { label: "rfc", command: "Doc.Load(rfc)" },
  { label: "brief", command: "Doc.Load(brief)" },
  { label: "prd", command: "Doc.Load(prd)" },
  { label: "Open", command: "Doc.Open" },
  { label: "Edit.Source", command: "Edit.Source" },
];

/**
 * The slim top bar of the workbench. Left: the Augeron sigil, the document title, and the specimen switcher. Centre: the
 * Lantern Ridge. Right: the health pill, the Grimoire and Chronicle drawer toggles, Audio, and the theme chips. Each
 * control is a text command, so the header has no icon toolbar.
 */
export function CryptHeader(): JSX.Element {
  const tree = useWorkbench((s) => s.wb.history.present);
  const audioOn = useWorkbench((s) => s.audioOn);
  const theme = useWorkbench((s) => s.theme);
  const auditActive = useWorkbench((s) => s.auditActive);
  const drawer = useShell((s) => s.drawer);
  const unread = useShell((s) => s.unread);

  // Before Spec.Audit runs, the flags on the tree are only the parse flags, so the pill shows a placeholder, not a score.
  const audit = useMemo(
    () =>
      auditActive
        ? { score: scoreDocument(tree, flagsById(tree)).score, conflicts: conflictParagraphCount(tree) }
        : null,
    [auditActive, tree],
  );
  const conflictWord = audit?.conflicts === 1 ? "CONFLICT" : "CONFLICTS";
  const chronicleLabel = unread > 0 ? `Chronicle, ${unread} unread` : undefined;

  return (
    <header className="crypt-header" aria-label="Crypt header">
      <div className="crypt-header__start">
        <button
          type="button"
          className="crypt-header__sigil"
          data-tip="System.Veil · return to the entry page"
          onClick={runOnClick("System.Veil")}
        >
          Augeron
        </button>
        <span className="crypt-header__title" title={tree.title}>
          {tree.title}
        </span>
        <nav className="crypt-header__specimens" aria-label="Specimens">
          {SPECIMENS.map(({ label, command }) => (
            <button
              key={command}
              type="button"
              className="crypt-header__specimen"
              data-tip={`${command} · plain click loads it`}
              onClick={runOnClick(command)}
            >
              {label}
            </button>
          ))}
        </nav>
      </div>

      <div className="crypt-header__ridge">
        <LanternRidge />
      </div>

      <div className="crypt-header__end">
        {audit !== null ? (
          <span
            className={audit.conflicts > 0 ? "crypt-header__health crypt-header__health--conflict" : "crypt-header__health"}
            data-tip="Score from Spec.Audit. Conflicts: paragraphs with a contradiction flag."
          >
            SCORE {audit.score} · {audit.conflicts} {conflictWord}
          </span>
        ) : (
          <span
            className="crypt-header__health crypt-header__health--unaudited"
            data-tip="Run Spec.Audit to score this document and count its conflicts."
          >
            SCORE — <span className="crypt-header__health-label">unaudited</span>
          </span>
        )}
        <button
          type="button"
          className="crypt-header__tool"
          aria-expanded={drawer === "grimoire"}
          aria-controls="right-drawer"
          data-drawer-tab="grimoire"
          data-tip="Grimoire · System.Tool, the command pad"
          onClick={(event) => {
            if (!isRepeatClick(event.detail)) toggleDrawerFromHeader("grimoire");
          }}
        >
          Grimoire
        </button>
        <button
          type="button"
          className="crypt-header__tool"
          aria-expanded={drawer === "chronicle"}
          aria-controls="right-drawer"
          aria-label={chronicleLabel}
          data-drawer-tab="chronicle"
          data-tip="Chronicle · System.Log, one line per run"
          onClick={(event) => {
            if (!isRepeatClick(event.detail)) toggleDrawerFromHeader("chronicle");
          }}
        >
          Chronicle
          {unread > 0 ? (
            <span className="crypt-header__badge" aria-hidden="true">
              {unread}
            </span>
          ) : null}
        </button>
        <button
          type="button"
          className="crypt-header__tool"
          aria-pressed={audioOn}
          data-tip={audioOn ? "Audio.Off · silence the cues" : "Audio.On · soft procedural cues"}
          onClick={runOnClick(audioOn ? "Audio.Off" : "Audio.On")}
        >
          Audio
        </button>
        <span className="crypt-header__themes" role="group" aria-label="Theme">
          {THEME_CHOICES.map(({ name, tip }) => (
            <ViewChip key={name} label={name} command={`View.Theme(${name})`} active={theme === name} tip={tip} />
          ))}
        </span>
      </div>
    </header>
  );
}
