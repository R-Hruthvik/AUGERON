import { useRef, type JSX, type KeyboardEvent } from "react";
import { getShell, shellAction, useShell, type DrawerTab } from "../state/shellStore";
import { nextToggle } from "./clickGuard";
import { SystemLogPane } from "./SystemLogPane";
import { SystemToolPane } from "./SystemToolPane";

const PANEL_ID = "drawer-panel";
const TABS: readonly { tab: DrawerTab; label: string; note: string }[] = [
  { tab: "grimoire", label: "Grimoire", note: "System.Tool" },
  { tab: "chronicle", label: "Chronicle", note: "System.Log" },
];

const tabId = (tab: DrawerTab): string => `drawer-tab-${tab}`;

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
 * Runs a header drawer toggle. It opens the drawer on that tab, switches to it, or closes it when it is already open.
 * When the toggle leaves the tab open, focus moves to the tab, so a keyboard reader lands in the drawer. The move is not a
 * focus trap: Tab still leaves the drawer.
 */
export function toggleDrawerFromHeader(tab: DrawerTab): void {
  shellAction({ type: "toggleDrawer", tab });
  if (getShell().drawer !== tab) return;
  requestAnimationFrame(() => document.getElementById(tabId(tab))?.focus({ preventScroll: true }));
}

/**
 * The slide-over drawer on the right of the stage. It is closed on first load. It has no backdrop, no aria-modal, and
 * no focus trap, so the manuscript stays usable while it is open. Two ribbon tabs switch between Grimoire (System.Tool)
 * and Chronicle (System.Log). The tabs use a roving tabindex, and ArrowLeft and ArrowRight move between them.
 *
 * The drawer closes only on its close button, on Escape, or on the header toggle that opened it. Focus moving elsewhere
 * does not close it. Pinned, it reserves its width on screens 1100px and wider, and it stays open until one of those.
 */
export function RightDrawer(): JSX.Element {
  const drawer = useShell((s) => s.drawer);
  const pinned = useShell((s) => s.pinned);
  const unread = useShell((s) => s.unread);

  // The panel that shows while the drawer is closed is the one it last showed, so the close animation keeps its content.
  const lastTab = useRef<DrawerTab>("grimoire");
  if (drawer !== "closed") lastTab.current = drawer;
  const shown: DrawerTab = drawer === "closed" ? lastTab.current : drawer;
  const open = drawer !== "closed";

  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const index = TABS.findIndex((item) => item.tab === shown);
    const step = event.key === "ArrowRight" ? 1 : -1;
    const next = TABS[(index + step + TABS.length) % TABS.length];
    if (next === undefined) return;
    shellAction({ type: "openDrawer", tab: next.tab });
    document.getElementById(tabId(next.tab))?.focus();
  };

  return (
    <aside
      id="right-drawer"
      role="complementary"
      aria-label="Grimoire and Chronicle"
      className={open ? "right-drawer right-drawer--open" : "right-drawer"}
    >
      <div className="right-drawer__head">
        <div role="tablist" aria-label="Drawer panels" className="right-drawer__tabs" onKeyDown={onTabKeyDown}>
          {TABS.map(({ tab, label, note }) => {
            const selected = shown === tab;
            const badge = tab === "chronicle" && unread > 0;
            return (
              <button
                key={tab}
                id={tabId(tab)}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={PANEL_ID}
                tabIndex={selected ? 0 : -1}
                aria-label={badge ? `${label}, ${unread} unread` : undefined}
                className={selected ? "right-drawer__tab right-drawer__tab--active" : "right-drawer__tab"}
                data-tip={`${label} · ${note}`}
                onClick={() => shellAction({ type: "openDrawer", tab })}
              >
                {label}
                {badge ? (
                  <span className="crypt-header__badge" aria-hidden="true">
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
            data-tip={
              pinned
                ? "Unpin the drawer. The manuscript uses the full width again."
                : "Pin the drawer. On screens 1100px and wider the manuscript keeps clear of it."
            }
            onClick={(event) => shellAction({ type: "setPinned", pinned: nextToggle(pinned, event.detail) })}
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
      <div id={PANEL_ID} role="tabpanel" aria-labelledby={tabId(shown)} className="right-drawer__panel">
        {shown === "grimoire" ? <SystemToolPane /> : <SystemLogPane />}
      </div>
    </aside>
  );
}
