import { ArrowRight, ArrowUpRight, KeyRound, Moon, Sun, Volume2, VolumeX } from 'lucide-react';
import { motion, useReducedMotion } from 'framer-motion';

/** The three specimen manuscripts. Each runs its Doc.Load line and closes the gate. */
const SAMPLES = [
  { id: 'rfc', command: 'Doc.Load(rfc)', title: 'Distributed Edge Cache RFC' },
  { id: 'brief', command: 'Doc.Load(brief)', title: 'AI Safety & Evaluation Brief' },
  { id: 'prd', command: 'Doc.Load(prd)', title: 'Billing Migration PRD' },
] as const;

interface EntryGateProps {
  onOpen: () => void;
  onSample: (command: string) => void;
  soundEnabled: boolean;
  onSoundToggle: () => void;
  light: boolean;
  onThemeToggle: () => void;
}

export function EntryGate({
  onOpen,
  onSample,
  soundEnabled,
  onSoundToggle,
  light,
  onThemeToggle,
}: EntryGateProps) {
  const reducedMotion = useReducedMotion();
  return (
    <motion.main
      className="entry-gate"
      initial={reducedMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, filter: 'blur(14px)', scale: 1.035 }}
      transition={{ duration: reducedMotion ? 0.01 : 0.75 }}
      aria-label="Augeron workbench entrance"
    >
      <div className="gate-corner-mark">
        <img
          className="gate-seal"
          src="/brand/augeron-seal-256.webp"
          width={60}
          height={60}
          alt="Augeron seal: a raven on a brass armillary sphere inside a thorn ring"
        />
        <span>EST. IN THE DARK</span>
      </div>
      <div className="gate-settings">
        <button
          className={`sound-control ${soundEnabled ? 'is-on' : ''}`}
          onClick={onSoundToggle}
          aria-label={soundEnabled ? 'Mute ambient sound' : 'Enable ambient sound'}
          aria-pressed={soundEnabled}
        >
          {soundEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
          <span>Sound {soundEnabled ? 'on' : 'off'}</span>
        </button>
        <span className="settings-divider" />
        <button
          className="icon-button"
          onClick={onThemeToggle}
          aria-label={light ? 'Switch to moonlit theme' : 'Switch to daylight theme'}
          title={light ? 'Return to moonlight' : 'Let in the daylight'}
        >
          {light ? <Moon size={15} /> : <Sun size={15} />}
        </button>
      </div>

      <div className="gate-composition">
        <motion.div
          className="gate-eyebrow"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3, duration: 1 }}
        >
          <span /> AN ARCHIVE OF THE UNFINISHED <span />
        </motion.div>
        <motion.div
          className="illustration-stage"
          initial={{ opacity: 0, y: 15 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 1.8, delay: 0.1 }}
        >
          <div className="illustration-moonlight" />
          <svg className="celestial-dial" viewBox="0 0 460 460" fill="none" aria-hidden="true">
            <circle cx="230" cy="245" r="171" stroke="currentColor" strokeWidth="0.55" />
            <circle
              cx="230"
              cy="245"
              r="180"
              stroke="currentColor"
              strokeWidth="0.5"
              strokeDasharray="1 13"
            />
            <ellipse
              cx="230"
              cy="245"
              rx="210"
              ry="88"
              transform="rotate(-29 230 245)"
              stroke="currentColor"
              strokeWidth="0.5"
            />
            <path
              d="M230 48V65M230 425v17M33 245h17M410 245h17"
              stroke="currentColor"
              strokeWidth="0.65"
            />
            <circle cx="79" cy="164" r="3" fill="currentColor" />
            <circle cx="377" cy="337" r="2.5" fill="currentColor" />
            <path d="M82 327h12m-6 -6v12M367 126h9m-4.5 -4.5v9" stroke="currentColor" />
          </svg>
          <img
            className="raven-woodcut"
            src="/art/raven-woodcut.svg"
            alt="An intricate woodcut raven perched on an astronomical orrery"
            {...{ fetchpriority: 'high' }}
          />
        </motion.div>

        <motion.div
          className="gate-wordmark-wrap"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.45, duration: 1.2 }}
        >
          <h1 className="gate-wordmark" data-text="AUGERON" aria-label="AUGERON">
            AUGERON
          </h1>
          <p className="gate-subtitle">After Engelbart&apos;s 1968 NLS and Wirth&apos;s 1987 Oberon.</p>
        </motion.div>
        <motion.button
          className="open-archive-button"
          onClick={onOpen}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.75, duration: 0.8 }}
        >
          <KeyRound size={15} strokeWidth={1.5} />
          <span>Open workbench</span>
          <ArrowRight size={16} strokeWidth={1.5} />
        </motion.button>

        <motion.div
          className="sample-manuscripts"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 1.05, duration: 1 }}
        >
          <div className="sample-label">
            <span />
            OR UNSEAL A MANUSCRIPT
            <span />
          </div>
          <div className="sample-document-list">
            {SAMPLES.map((sample, index) => (
              <button
                key={sample.id}
                onClick={() => onSample(sample.command)}
                className="sample-document"
              >
                <span className="sample-number">0{index + 1}</span>
                <span>{sample.title}</span>
                <ArrowUpRight size={14} strokeWidth={1.4} />
              </button>
            ))}
          </div>
        </motion.div>
      </div>
      <div className="gate-frame" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
    </motion.main>
  );
}
