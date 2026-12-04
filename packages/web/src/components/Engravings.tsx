function CornerWeb() {
  return (
    <g fill="none" stroke="currentColor" strokeWidth="0.65">
      {Array.from({ length: 9 }, (_, i) => {
        const angle = ((i / 8) * Math.PI) / 2;
        return <path key={i} d={`M0 0L${Math.cos(angle) * 360} ${Math.sin(angle) * 360}`} />;
      })}
      {[44, 83, 127, 176, 233, 301].map((r) => (
        <path
          key={r}
          d={Array.from({ length: 9 }, (_, i) => {
            const a = ((i / 8) * Math.PI) / 2;
            const prev = (((i - 0.5) / 8) * Math.PI) / 2;
            return i === 0
              ? `M${r} 0`
              : `Q${Math.cos(prev) * r * 0.89} ${Math.sin(prev) * r * 0.89} ${Math.cos(a) * r} ${Math.sin(a) * r}`;
          }).join(' ')}
        />
      ))}
      <path d="M126 175v41" />
      <ellipse cx="126" cy="220" rx="3" ry="5" />
      <path d="M123 217l-6 -4m6 7l-8 2m14 -5l6 -4m-6 7l8 2" />
    </g>
  );
}

function Briar() {
  return (
    <g fill="none" stroke="currentColor" strokeWidth="0.8">
      <path d="M0 340C80 316 27 241 97 219S127 152 172 121S216 83 228 0M0 349C81 329 44 254 106 228S146 159 181 126S232 69 238 0" />
      <path d="M62 291l-6 -29 19 13m24 -56l-24 -14 28 1m32 -42l-3 -32 16 21m23 -32l-10 -22 22 8m33 -42l-2 -25 14 9M62 309l29 4 -14 -20m37 -69l30 9 -12 -24m37 -53l28 3 -16 -17" />
      <path d="M83 254C42 239 18 269 39 275c20 8 30 -7 44 -21ZM142 177C111 166 103 141 119 144c16 1 14 18 23 33ZM196 107C219 115 242 97 230 92c-16 -8 -22 12 -34 15ZM33 327C33 297 8 293 8 307c1 13 15 12 25 20Z" />
      <path d="M49 263l-15 4m88 -114l14 17m89 -72l-23 7" />
    </g>
  );
}

export function Engravings() {
  return (
    <svg className="engraving-svg" aria-hidden="true" width="100%" height="100%">
      <svg x="0" y="0" width="360" height="360" viewBox="0 0 360 360">
        <CornerWeb />
      </svg>
      <svg x="77%" y="-12" width="320" height="400" viewBox="0 0 300 400">
        <g transform="translate(290,0) scale(-1,1)">
          <Briar />
        </g>
      </svg>
      <svg x="-20" y="62%" width="300" height="390" viewBox="0 0 300 390">
        <Briar />
      </svg>
      <svg x="81%" y="72%" width="210" height="210" viewBox="0 0 210 210">
        <g fill="none" stroke="currentColor" strokeWidth="0.6" transform="translate(105 105)">
          <circle r="78" />
          <circle r="72" />
          <circle r="58" />
          <path d="M0 -59L51 30H-51ZM0 59L51 -30H-51ZM0 -90V90M-90 0H90" />
          {Array.from({ length: 12 }, (_, i) => (
            <path key={i} d="M-2 -63L0 -68L2 -63M0 -68V-72" transform={`rotate(${i * 30})`} />
          ))}
          <circle r="12" />
          <path d="M-6 0h12M0 -6v12" />
        </g>
      </svg>
    </svg>
  );
}

export function CompassRose({ className = '' }: { className?: string }) {
  return (
    <svg
      className={className}
      width="28"
      height="28"
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="20" cy="20" r="13" stroke="currentColor" strokeWidth="0.7" />
      <circle cx="20" cy="20" r="9" stroke="currentColor" strokeWidth="0.45" />
      <path
        d="M20 1L23 17L39 20L23 23L20 39L17 23L1 20L17 17Z"
        stroke="currentColor"
        strokeWidth="0.6"
      />
      <path d="M20 2V38M2 20H38M10 10L30 30M30 10L10 30" stroke="currentColor" strokeWidth="0.5" />
      <circle cx="20" cy="20" r="2" fill="currentColor" />
    </svg>
  );
}
