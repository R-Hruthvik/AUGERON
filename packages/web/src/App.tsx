import { AnimatePresence, MotionConfig } from 'framer-motion';
import { useEffect, type JSX } from 'react';
import { playCue } from './audio/soundscape';
import { Atmosphere } from './components/Atmosphere';
import { EntryGate } from './components/EntryGate';
import { Workspace } from './components/Workspace';
import { isRepeatActivation } from './components/clickGuard';
import {
  clearSelection,
  closeVeil,
  dispatchLine,
  getState,
  openVeil,
  useWorkbench,
} from './state/useWorkbenchStore';

const VIEW_KEYS = new Set(['a', 'h', 'f', 'u', 'r']);
/** Physical keys for the view letters. A non-Latin layout reports other characters, so the key position decides instead. */
const VIEW_CODES: ReadonlyMap<string, string> = new Map([
  ['KeyA', 'a'],
  ['KeyH', 'h'],
  ['KeyF', 'f'],
  ['KeyU', 'u'],
  ['KeyR', 'r'],
]);

/** True when keystrokes belong to a text field, so View-Spec hotkeys must stay off. */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'INPUT' ||
    target.tagName === 'SELECT' ||
    target.getAttribute('role') === 'textbox'
  );
}

/**
 * The view letter a keypress asks for, or null. A Latin view letter in event.key always wins. An ASCII letter in
 * event.key is a Latin key the user typed, so CapsLock and Shift never reach the physical-key fallback.
 */
function viewLetter(event: KeyboardEvent): string | null {
  if (VIEW_KEYS.has(event.key)) return event.key;
  if (/^[A-Za-z]$/.test(event.key)) return null;
  if (event.shiftKey) return null;
  return VIEW_CODES.get(event.code) ?? null;
}

export function App(): JSX.Element {
  const veilOpen = useWorkbench((s) => s.veilOpen);
  const audioOn = useWorkbench((s) => s.audioOn);
  const theme = useWorkbench((s) => s.theme);
  // halloween and dark share UMBRA's moonlit look. Only light switches to UMBRA's daylight look.
  const light = theme === 'light';

  useEffect(() => {
    document.documentElement.style.colorScheme = light ? 'light' : 'dark';
  }, [light]);

  // A focused button turns each held Enter repeat into a click. This capture listener stops those repeats.
  useEffect(() => {
    const onRepeatKey = (event: KeyboardEvent): void => {
      if (event.target instanceof HTMLButtonElement && isRepeatActivation(event.key, event.repeat)) {
        event.preventDefault();
      }
    };
    window.addEventListener('keydown', onRepeatKey, true);
    return () => window.removeEventListener('keydown', onRepeatKey, true);
  }, []);

  // Single-key shortcuts work anywhere outside a text field. The gate has no document, so they wait for the workbench.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.repeat || event.isComposing) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (getState().veilOpen) {
        if ((event.key === 'Enter' || event.key === 'Escape') && !isTyping(event.target) && !(event.target instanceof HTMLButtonElement)) {
          closeVeil();
        }
        return;
      }
      if (isTyping(event.target) || isTyping(document.activeElement)) return;
      if (event.key === 'Escape') {
        clearSelection();
        return;
      }
      const letter = viewLetter(event);
      if (letter !== null) void dispatchLine(`View.Spec(${letter})`);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const toggleSound = (): void => void dispatchLine(audioOn ? 'Audio.Off' : 'Audio.On');
  const toggleTheme = (): void => void dispatchLine(light ? 'View.Theme(halloween)' : 'View.Theme(light)');

  return (
    <MotionConfig reducedMotion="user">
      <div
        className={`umbra-app ${veilOpen ? '' : 'umbra-app--workspace'}`}
        data-theme={light ? 'light' : 'dark'}
        data-mood={theme === 'halloween' ? 'halloween' : undefined}
      >
        <Atmosphere inWorkspace={!veilOpen} light={light} />
        <AnimatePresence mode="wait">
          {veilOpen ? (
            <EntryGate
              key="gate"
              onOpen={() => {
                closeVeil();
                playCue('chime');
              }}
              onSample={(command) => {
                void dispatchLine(command);
                closeVeil();
                playCue('chime');
              }}
              soundEnabled={audioOn}
              onSoundToggle={toggleSound}
              light={light}
              onThemeToggle={toggleTheme}
            />
          ) : (
            <Workspace key="workspace" onExit={openVeil} light={light} />
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
