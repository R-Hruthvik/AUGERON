import { useEffect, useRef, type FocusEvent, type JSX } from "react";
import { useWorkbench } from "../state/useWorkbenchStore";
import { getShell, shellAction, unreadCount, useShell, type DrawerTab } from "../state/shellStore";
import { SystemLogPane } from "./SystemLogPane";
import { SystemToolPane } from "./SystemToolPane";

const PANEL_ID = "drawer-panel";
const TABS: readonly { tab: DrawerTab; label: string; note: string }[] = [
  { tab: "grimoire", label: "Grimoire", note: "System.Tool" },
  { tab: "chronicle", label: "Chronicle", note: "System.Log" },
];

/**
 * Closes the open drawer. When focus is inside the drawer, it moves to that tab's header toggle first, because the
 * closed drawer is hidden and would otherwise drop focus to the top of the page. Escape and the close button both use it.
 */
export function closeDrawerKeepingFocus(): void {
  const { drawer } = getShell();
  if (drawer === "closed") return;
  const aside = document.getElementById("right-drawer");
  if (aside?.contains(document.activeElement)) {
    document.querySelector<HTMLElement>(`.crypt-header__tool[data-drawer-tab="${drawer}"]`)?.focus();
  }
  shellAction({ type: "closeDrawer" });
}

/**
 * The slide-over drawer on the right of the stage. It is closed on first load, and it has no backdrop, no
 * aria-modal, and no focus trap, so the manuscript stays usable while it is open. Two ribbon tabs switch between
 * Grimoire (System.Tool) and Chronicle (System.Log). The open tab fills the drawer height.
 *
 * Escape and the close button shut it. When it is not pinned, moving focus from inside it to another element outside
 * it and the header also shuts it. Pinned, it stays open through focus changes.
 */
export function RightDrawer(): JSX.Element {
  const drawer = useShell((s) => s.drawer);
  const pinned = useShell((s) => s.pinned);
  const seenLogLength = useShell((s) => s.seenLogLength);
  const logLength = useWorkbench((s) => s.wb.log.length);
  const unread = unreadCount(logLength, seenLogLength, drawer);
  const drawerRef = useRef<HTMLElement | null>(null);

  // The panel that shows while the drawer is closed is the one it last showed, so the close animation keeps its content.
  const lastTab = useRef<DrawerTab>("grimoire");
  if (drawer !== "closed") lastTab.current = drawer;
  const shown: DrawerTab = drawer === "closed" ? lastTab.current : drawer;
  const open = drawer !== "closed";

  // Opening Chronicle marks every line as seen, so the badge clears.
  useEffect(() => {
    if (drawer === "chronicle") shellAction({ type: "markChronicleSeen", logLength });
  }, [drawer, logLength]);

  const onFocusOut = (event: FocusEvent<HTMLElement>): void => {
    if (pinned || !open) return;
    const next = event.relatedTarget;
    // Focus that goes nowhere (a click on plain text) keeps the drawer open. Focus that lands on another control closes it.
    if (!(next instanceof Element)) return;
    if (drawerRef.current?.contains(next)) return;
    if (next.closest(".crypt-header")) return;
    shellAction({ type: "closeDrawer" });
  };

  return (
    <aside
      ref={drawerRef}
      id="right-drawer"
      role="complementary"
      aria-label="Grimoire and Chronicle"
      className={open ? "right-drawer right-drawer--open" : "right-drawer"}
      onBlur={onFocusOut}
    >
      <div className="right-drawer__head">
        <div role="tablist" aria-label="Drawer panels" className="right-drawer__tabs">
          {TABS.map(({ tab, label, note }) => {
            const selected = shown === tab;
            return (
              <button
                key={tab}
                id={`drawer-tab-${tab}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={PANEL_ID}
                className={selected ? "right-drawer__tab right-drawer__tab--active" : "right-drawer__tab"}
                data-tip={`${label} · ${note}`}
                onClick={() => shellAction({ type: "openDrawer", tab })}
              >
                {label}
                {tab === "chronicle" && unread > 0 ? (
                  <span className="crypt-header__badge" aria-label={`${unread} unread`}>
                    {unread}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        <div className="right-drawer__tools">
          <button
            type="button"
            className="right-drawer__pin"
            aria-pressed={pinned}
            data-tip={pinned ? "Unpin the drawer. It closes when focus leaves it." : "Pin the drawer. It stays open and keeps the manuscript clear."}
            onClick={() => shellAction({ type: "setPinned", pinned: !pinned })}
          >
            Pin
          </button>
          <button
            type="button"
            className="right-drawer__close"
            aria-label="Close drawer"
            data-tip="Close the drawer (Escape)"
            onClick={() => closeDrawerKeepingFocus()}
          >
            ×
          </button>
        </div>
      </div>
      <div
        id={PANEL_ID}
        role="tabpanel"
        aria-labelledby={`drawer-tab-${shown}`}
        className="right-drawer__panel"
      >
        {shown === "grimoire" ? <SystemToolPane /> : <SystemLogPane />}
      </div>
    </aside>
  );
}
