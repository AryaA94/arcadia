export interface TracePoint {
  points: number; // 0-100
  verified: boolean;
}

interface Layout {
  verified: string;
  unverified: string;
  dots: { x: number; y: number; verified: boolean }[];
}

/** Lay points out left to right, oldest first. Each kind is its own line, so the two never get mistaken. */
export function traceLayout(series: TracePoint[], w: number, h: number, pad = 10): Layout {
  const n = series.length;
  const x = (i: number) => (n <= 1 ? w / 2 : pad + (i * (w - 2 * pad)) / (n - 1));
  const y = (p: number) => pad + (1 - Math.max(0, Math.min(100, p)) / 100) * (h - 2 * pad);
  const dots = series.map((s, i) => ({ x: x(i), y: y(s.points), verified: s.verified }));
  const line = (v: boolean) => dots.filter((d) => d.verified === v).map((d, i) => `${i ? "L" : "M"}${d.x.toFixed(1)} ${d.y.toFixed(1)}`).join(" ");
  return { verified: line(true), unverified: line(false), dots };
}

/** The player's recent scores drawn as an oscilloscope trace: solid green for verified, dashed amber for unverified. */
export function ScopeTrace({ series, height = 140, label = "Recent scores" }: { series: TracePoint[]; height?: number; label?: string }) {
  const w = 400;
  const { verified, unverified, dots } = traceLayout(series, w, height);
  return (
    <svg viewBox={`0 0 ${w} ${height}`} role="img" aria-label={label} className="block w-full">
      {[0, 25, 50, 75, 100].map((p) => {
        const gy = 10 + (1 - p / 100) * (height - 20);
        return <line key={p} x1="0" x2={w} y1={gy} y2={gy} stroke="var(--color-line)" strokeWidth="1" vectorEffect="non-scaling-stroke" />;
      })}
      {series.length === 0 && (
        <line x1="0" x2={w} y1={height - 10} y2={height - 10} stroke="var(--color-line-strong)" strokeWidth="1.5" strokeDasharray="2 6" vectorEffect="non-scaling-stroke" />
      )}
      {unverified && <path d={unverified} fill="none" stroke="var(--color-amber)" strokeWidth="1.5" strokeDasharray="5 5" vectorEffect="non-scaling-stroke" opacity="0.9" />}
      {verified && (
        <>
          <path d={verified} fill="none" stroke="var(--color-ok)" strokeWidth="5" opacity="0.18" vectorEffect="non-scaling-stroke" />
          <path d={verified} fill="none" stroke="var(--color-ok)" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </>
      )}
      {dots.map((d, i) => (
        <circle key={i} cx={d.x} cy={d.y} r="3" fill={d.verified ? "var(--color-ok)" : "var(--color-bg)"} stroke={d.verified ? "var(--color-ok)" : "var(--color-amber)"} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
  );
}
