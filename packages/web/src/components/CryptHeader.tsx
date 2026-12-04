import { useMemo, type JSX } from "react";
import { scoreDocument } from "@augeron/core";
import { dispatchLine, useWorkbench } from "../state/useWorkbenchStore";
import { shellAction, unreadCount, useShell } from "../state/shellStore";
import { ViewChip } from "./ViewChip";
import { LanternRidge } from "./LanternRidge";
import { conflictPairCount, flagsById } from "./lanternModel";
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
 * The slim top bar of the workbench, one row at 60px. Left: the Augeron sigil, the document title, and the specimen
 * switcher. Centre: the Lantern Ridge. Right: the health pill, the Grimoire and Chronicle drawer toggles, Audio, and
 * the theme chips. Each control is a text command, so the header has no icon toolbar.
 */
export function CryptHeader(): JSX.Element {
  const tree = useWorkbench((s) => s.wb.history.present);
  const audioOn = useWorkbench((s) => s.audioOn);
  const theme = useWorkbench((s) => s.theme);
  const logLength = useWorkbench((s) => s.wb.log.length);
  const drawer = useShell((s) => s.drawer);
  const seenLogLength = useShell((s) => s.seenLogLength);
  const unread = unreadCount(logLength, seenLogLength, drawer);

  const score = useMemo(() => scoreDocument(tree, flagsById(tree)).score, [tree]);
  const conflicts = useMemo(() => conflictPairCount(tree), [tree]);
  const conflictWord = conflicts === 1 ? "CONFLICT" : "CONFLICTS";

  return (
    <header className="crypt-header" aria-label="Crypt header">
      <div className="crypt-header__start">
        <button
          type="button"
          className="crypt-header__sigil"
          data-tip="System.Veil · return to the entry page"
          onClick={() => void dispatchLine("System.Veil")}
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
              onClick={() => void dispatchLine(command)}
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
        <span
          className={conflicts > 0 ? "crypt-header__health crypt-header__health--conflict" : "crypt-header__health"}
          data-tip="The score is 0 to 100 from the last Spec.Audit. Each conflict pair is counted once."
        >
          SCORE {score} · {conflicts} {conflictWord}
        </span>
        <button
          type="button"
          className="crypt-header__tool"
          aria-expanded={drawer === "grimoire"}
          aria-controls="right-drawer"
          data-drawer-tab="grimoire"
          data-tip="Grimoire · System.Tool, the command pad"
          onClick={() => shellAction({ type: "toggleDrawer", tab: "grimoire" })}
        >
          Grimoire
        </button>
        <button
          type="button"
          className="crypt-header__tool"
          aria-expanded={drawer === "chronicle"}
          aria-controls="right-drawer"
          data-drawer-tab="chronicle"
          data-tip="Chronicle · System.Log, one line per run"
          onClick={() => shellAction({ type: "toggleDrawer", tab: "chronicle" })}
        >
          Chronicle
          {unread > 0 ? (
            <span className="crypt-header__badge" aria-label={`${unread} unread`}>
              {unread}
            </span>
          ) : null}
        </button>
        <button
          type="button"
          className="crypt-header__tool"
          aria-pressed={audioOn}
          data-tip={audioOn ? "Audio.Off · silence the cues" : "Audio.On · soft procedural cues"}
          onClick={() => void dispatchLine(audioOn ? "Audio.Off" : "Audio.On")}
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
