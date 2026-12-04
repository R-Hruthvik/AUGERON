import { motion } from 'framer-motion';

export interface Arc {
  id: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export function CommandArcs({ arcs }: { arcs: Arc[] }) {
  return (
    <svg className="command-arcs" aria-hidden="true">
      <defs>
        <filter id="ember-aura" x="-100%" y="-100%" width="300%" height="300%">
          <feGaussianBlur stdDeviation="5" />
        </filter>
      </defs>
      {arcs.map((arc) => {
        const path = `M${arc.x1} ${arc.y1}C${arc.x1 - 100} ${arc.y1 - 120},${arc.x2 + 100} ${arc.y2 - 85},${arc.x2} ${arc.y2}`;
        return (
          <g key={arc.id}>
            <motion.path
              d={path}
              fill="none"
              stroke="#f97316"
              strokeWidth="6"
              filter="url(#ember-aura)"
              initial={{ pathLength: 0, opacity: 0.8 }}
              animate={{ pathLength: [0, 1, 1], opacity: [0.8, 0.7, 0] }}
              transition={{ duration: 0.95, times: [0, 0.4, 1], ease: 'easeOut' }}
            />
            <motion.path
              d={path}
              fill="none"
              stroke="#ffd4a0"
              strokeWidth="1.1"
              initial={{ pathLength: 0, opacity: 0.3 }}
              animate={{ pathLength: [0, 1, 1], opacity: [0.3, 1, 0] }}
              transition={{ duration: 0.95, times: [0, 0.4, 1], ease: 'easeOut' }}
            />
            <motion.circle
              cx={arc.x2}
              cy={arc.y2}
              fill="none"
              stroke="#f6b981"
              strokeWidth="1"
              initial={{ r: 3, opacity: 0 }}
              animate={{ r: [3, 6, 43], opacity: [0, 0.9, 0] }}
              transition={{ delay: 0.34, duration: 0.7, times: [0, 0.15, 1] }}
            />
            <motion.circle
              cx={arc.x2}
              cy={arc.y2}
              fill="#f97316"
              filter="url(#ember-aura)"
              initial={{ r: 5, opacity: 0 }}
              animate={{ r: [5, 15, 24], opacity: [0, 0.5, 0] }}
              transition={{ delay: 0.34, duration: 0.6, times: [0, 0.15, 1] }}
            />
          </g>
        );
      })}
    </svg>
  );
}
