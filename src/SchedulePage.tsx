import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useMotionValue, useSpring } from 'framer-motion';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from './firebase';
import type { UsageStat } from './types';
import { WashingMachine, Wind, Info } from 'lucide-react';

// ─── Constants ────────────────────────────────────────────────────────────────

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const DAY_LABELS: Record<string, string> = {
  mon: 'Man', tue: 'Tir', wed: 'Ons', thu: 'Tor', fri: 'Fre', sat: 'Lør', sun: 'Søn',
};
const DAY_LABELS_FULL: Record<string, string> = {
  mon: 'Mandag', tue: 'Tirsdag', wed: 'Onsdag', thu: 'Torsdag', fri: 'Fredag', sat: 'Lørdag', sun: 'Søndag',
};

const OPEN_HOUR = 6;
const CLOSE_HOUR = 23;
const BEST_HOUR_MIN = 8;
const BEST_HOUR_MAX = 21;
const HOURS = Array.from({ length: CLOSE_HOUR - OPEN_HOUR }, (_, i) => OPEN_HOUR + i);

const PAD          = 5;
const HEADER_ROW_H = 33;
const CELL_H       = 36;
const DAY_LABEL_W  = 48;
const ARROW_H      = 6;
const GAP          = 4;

const SPRING = { stiffness: 300, damping: 30, mass: 1 };

// ─── Types ────────────────────────────────────────────────────────────────────

type MachineFilter = 'washer' | 'dryer';

interface SelectedCell {
  day: string;
  hour: number;
  dayIndex: number;
  hourIndex: number;
  ratio: number | null;
  count: number;
}

interface TooltipGeometry {
  left: number;
  top: number;
  arrowLeft: number;
  below: boolean;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function busyColor(ratio: number | null, count: number): string {
  if (ratio === null || count === 0) return 'bg-slate-100 dark:bg-slate-800 text-slate-300 dark:text-slate-600';
  if (ratio < 0.25) return 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-400';
  if (ratio < 0.3)  return 'bg-lime-100 dark:bg-lime-950 text-lime-700 dark:text-lime-400';
  if (ratio < 0.5)  return 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-400';
  if (ratio < 0.7)  return 'bg-orange-100 dark:bg-orange-950 text-orange-700 dark:text-orange-400';
  return 'bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-400';
}

// Color stops: light mode (vivid) and dark mode (deeper, readable on dark bg)
const BUSY_STOPS_LIGHT: [number, [number, number, number]][] = [
  [0,    [52,  211, 153]], // emerald-400
  [0.25, [163, 230, 53]],  // lime-400
  [0.3,  [251, 191, 36]],  // amber-400
  [0.5,  [251, 146, 60]],  // orange-400
  [0.7,  [239, 68,  68]],  // red-500
  [1,    [239, 68,  68]],
];
const BUSY_STOPS_DARK: [number, [number, number, number]][] = [
  [0,    [4,   120, 87]],  // emerald-600
  [0.25, [101, 163, 13]],  // lime-600
  [0.3,  [217, 119, 6]],   // amber-600
  [0.5,  [234, 88,  12]],  // orange-600
  [0.7,  [220, 38,  38]],  // red-600
  [1,    [220, 38,  38]],
];

function busyRgbFromStops(ratio: number, stops: [number, [number, number, number]][]): string {
  for (let i = 0; i < stops.length - 1; i++) {
    const [lo, colorLo] = stops[i];
    const [hi, colorHi] = stops[i + 1];
    if (ratio <= hi) {
      const t = hi === lo ? 1 : (ratio - lo) / (hi - lo);
      const r = Math.round(colorLo[0] + t * (colorHi[0] - colorLo[0]));
      const g = Math.round(colorLo[1] + t * (colorHi[1] - colorLo[1]));
      const b = Math.round(colorLo[2] + t * (colorHi[2] - colorLo[2]));
      return `rgb(${r},${g},${b})`;
    }
  }
  const last = stops[stops.length - 1][1];
  return `rgb(${last[0]},${last[1]},${last[2]})`;
}

function useDarkMode(): boolean {
  const [dark, setDark] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches
  );
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setDark(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);
  return dark;
}


function busyLabel(ratio: number | null, count: number): string {
  if (ratio === null || count === 0) return 'Ingen data';
  
  if (ratio <= 0.15) return 'Meget roligt';  // 0-15%
  if (ratio <= 0.35) return 'Roligt';        // 15-35%
  if (ratio <= 0.60) return 'Moderat';       // 35-60%
  if (ratio <= 0.70) return 'Travlt';        // 60-70%
  
  return 'Meget travlt';                     // 70-100%
}

function pct(ratio: number | null): string {
  if (ratio === null) return '—';
  return `${Math.round(ratio * 100)}%`;
}

function buildLookup(stats: UsageStat[]): Map<string, UsageStat> {
  const map = new Map<string, UsageStat>();
  for (const s of stats) map.set(`${s.dayKey}_${String(s.hour).padStart(2, '0')}`, s);
  return map;
}

function bestHourForDay(day: string, lookup: Map<string, UsageStat>, type: MachineFilter): number | null {
  let bestHour: number | null = null;
  let bestRatio = Infinity;
  for (const h of HOURS) {
    const s = lookup.get(`${day}_${String(h).padStart(2, '0')}`);
    if (!s) continue;
    const ratio = type === 'washer' ? s.washerBusyAvg : s.dryerBusyAvg;
    const count = type === 'washer' ? s.washerCount   : s.dryerCount;
    if (count < 3) continue;
    if (h < BEST_HOUR_MIN || h >= BEST_HOUR_MAX) continue;
    if (ratio < bestRatio) { bestRatio = ratio; bestHour = h; }
  }
  return bestHour;
}

function formatHour(h: number): string {
  return `${String(h).padStart(2, '0')}:00`;
}

function computeGeometry(cell: SelectedCell, innerW: number, tipW: number, tipH: number): TooltipGeometry {
  const cellW       = (innerW - DAY_LABEL_W) / HOURS.length;
  const cellCenterX = DAY_LABEL_W + (cell.hourIndex + 0.5) * cellW;
  const cellTopY    = HEADER_ROW_H + cell.dayIndex * CELL_H;

  let left      = cellCenterX - tipW / 2;
  let arrowLeft = tipW / 2;

  const clamped  = Math.max(PAD, Math.min(left, innerW - tipW - PAD));
  arrowLeft      = Math.max(8, Math.min(arrowLeft + (left - clamped), tipW - 8));
  left           = clamped;

  let top   = cellTopY - tipH - ARROW_H - GAP;
  let below = false;
  if (top < PAD) { top = cellTopY + CELL_H + GAP; below = true; }

  return { left, top, arrowLeft, below };
}

function LegendDot({ className, label }: { className: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
      <span className={`w-3 h-3 rounded-sm ${className}`} />
      {label}
    </span>
  );
}

// ─── Animated Tooltip ─────────────────────────────────────────────────────────
// Kept as a separate component so Framer Motion hooks are scoped cleanly.

interface TooltipProps {
  cell: SelectedCell;
  innerRef: React.RefObject<HTMLDivElement>;
  darkMode: boolean;
}

// Estimate whether the tooltip will flip to below the cell without DOM
// measurements. A top-row cell (dayIndex 0) will almost always flip because
// `cellTopY - tipH` goes negative; every other row has enough space above.
function guessBelow(cell: SelectedCell): boolean {
  // Use a conservative estimated tip height so we don't need DOM access.
  const estimatedTipH = 36;
  const cellTopY = HEADER_ROW_H + cell.dayIndex * CELL_H;
  return cellTopY - estimatedTipH - ARROW_H - GAP < PAD;
}

function HeatmapTooltip({ cell, innerRef, darkMode }: TooltipProps) {
  const stops = darkMode ? BUSY_STOPS_DARK : BUSY_STOPS_LIGHT;
  const busyRgb = (r: number) => busyRgbFromStops(r, stops);
  const tooltipBg = darkMode ? '#1e3a4a' : '#1e3a5f';
  const arrowColor = darkMode ? '#1e3a4a' : '#1e3a5f';
  const tooltipRef = useRef<HTMLDivElement>(null);

  // Springy motion values for position and arrow
  const mvLeft      = useMotionValue(0);
  const mvTop       = useMotionValue(0);
  const mvArrowLeft = useMotionValue(0);

  const springLeft      = useSpring(mvLeft,      SPRING);
  const springTop       = useSpring(mvTop,       SPRING);
  const springArrowLeft = useSpring(mvArrowLeft, SPRING);

  // Track previous `below` to detect flips
  const prevBelow = useRef<boolean | null>(null);
  // Initialize `below` from cell geometry so the arrow is in the DOM on the
  // very first render with the correct orientation — avoiding the two-render
  // cycle that caused the spring to animate arrowLeft from 0.
  const [below, setBelow] = useState(() => guessBelow(cell));
  const [flipKey, setFlipKey] = useState(0); // bumped on flip to retrigger fade

  useLayoutEffect(() => {
    if (!tooltipRef.current || !innerRef.current) return;
    const innerW = innerRef.current.offsetWidth;
    const tipW   = tooltipRef.current.offsetWidth;
    const tipH   = tooltipRef.current.offsetHeight;

    const geo = computeGeometry(cell, innerW, tipW, tipH);

    const isNewCell   = prevBelow.current === null;
    const isFlip      = !isNewCell && geo.below !== prevBelow.current;
    prevBelow.current = geo.below;

    if (isFlip) {
      setBelow(geo.below);
      setFlipKey((k) => k + 1);
    } else {
      setBelow(geo.below);
    }

    if (isNewCell) {
      // First layout after mount: jump to exact position so the spring never
      // animates from the (0,0) default — this is what caused the displaced
      // arrow on flipped (top-row) tooltips.
      mvLeft.jump(geo.left);
      mvTop.jump(geo.top);
      mvArrowLeft.jump(geo.arrowLeft);
    } else {
      mvLeft.set(geo.left);
      mvTop.set(geo.top);
      mvArrowLeft.set(geo.arrowLeft);
    }
  }); // run after every render so geometry stays fresh

  const arrow = (
    <div style={{ position: 'relative', height: ARROW_H, pointerEvents: 'none', ...(below ? { marginBottom: -1 } : {}) }}>
      <motion.div
        style={{
          position: 'absolute',
          top: 0,
          left: springArrowLeft,
          x: -5,
          width: 0,
          height: 0,
          borderLeft:  '5px solid transparent',
          borderRight: '5px solid transparent',
          ...(below
            ? { borderBottom: `${ARROW_H}px solid ${arrowColor}` }
            : { borderTop:    `${ARROW_H}px solid ${arrowColor}` }),
        }}
      />
    </div>
  );

  return (
    <motion.div
      ref={tooltipRef}
      style={{
        position: 'absolute',
        left: springLeft,
        top: springTop,
        zIndex: 30,
        pointerEvents: 'none',
        transformOrigin: below ? 'center top' : 'center bottom',
      }}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={flipKey}
          initial={{ opacity: 0, scale: 0.92 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.92 }}
          transition={{ duration: 0.14, ease: 'easeInOut' }}
          style={{ display: 'flex', flexDirection: 'column' }}
        >
          {below && arrow}

          <div className="rounded-lg shadow-lg px-3 py-1.5 whitespace-nowrap text-xs flex items-center gap-2 text-white" style={{ backgroundColor: tooltipBg }}>
            <span
              className="w-2 h-2 rounded-full flex-shrink-0"
              style={cell.ratio !== null && cell.count > 0 ? { backgroundColor: busyRgb(cell.ratio) } : undefined}
            />
            <span className="font-semibold">{DAY_LABELS[cell.day]} {formatHour(cell.hour)}</span>
            <span className="opacity-50">·</span>
            <span>{busyLabel(cell.ratio, cell.count)}</span>
            {cell.count > 0 && (
              <>
                <span className="opacity-50">·</span>
                <span className="opacity-75">{pct(cell.ratio)}</span>
              </>
            )}
          </div>

          {!below && arrow}
        </motion.div>
      </AnimatePresence>
    </motion.div>
  );
}

// ─── Main ─────────────────────────────────────────────────────────────────────

export default function SchedulePage() {
  const [stats,   setStats]   = useState<UsageStat[]>([]);
  const [loading, setLoading] = useState(true);
  const [type,    setType]    = useState<MachineFilter>('washer');
  const [selected, setSelected] = useState<SelectedCell | null>(null);
  const darkMode = useDarkMode();

  const innerRef   = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);

  // Outside-click to dismiss
  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (
        tooltipRef.current && !tooltipRef.current.contains(e.target as Node) &&
        !(e.target as Element).closest('[data-heatmap-cell]')
      ) setSelected(null);
    }
    if (selected) document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [selected]);

  useEffect(() => {
    return onSnapshot(
      collection(db, 'usage_stats'),
      (snap) => {
        setStats(snap.docs.map((d) => ({ docId: d.id, ...d.data() } as UsageStat)));
        setLoading(false);
      },
      (err) => { console.error('Stats error:', err); setLoading(false); }
    );
  }, []);

  const lookup     = buildLookup(stats);
  const hasAnyData = stats.length > 0;

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 dark:text-slate-100">

      {/* Type toggle */}
      <div className="flex items-center gap-2 mb-6">
        {([
          { key: 'washer' as const, label: 'Vaskemaskiner', icon: <WashingMachine size={13} strokeWidth={2} /> },
          { key: 'dryer'  as const, label: 'Tørretumblere', icon: <Wind size={13} strokeWidth={2} /> },
        ]).map((t) => (
          <button
            key={t.key}
            onClick={() => setType(t.key)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
              type === t.key
                ? 'bg-[#1e3a5f] dark:bg-sky-700 text-white shadow-sm'
                : 'bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 hover:text-slate-700 dark:hover:text-slate-300'
            }`}
          >
            {t.icon}{t.label}
          </button>
        ))}
      </div>

      {loading && (
        <div className="flex items-center justify-center py-24 text-slate-400 dark:text-slate-500 text-sm gap-2">
          <div className="w-4 h-4 border-2 border-slate-200 dark:border-slate-700 border-t-slate-400 dark:border-t-slate-500 rounded-full animate-spin" />
          Henter statistik…
        </div>
      )}

      {!loading && !hasAnyData && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-10 flex flex-col items-center gap-3 text-center">
          <Info size={28} className="text-slate-300 dark:text-slate-600" strokeWidth={1.5} />
          <p className="text-slate-500 dark:text-slate-400 text-sm max-w-xs">
            Der er endnu ikke nok data til at vise et skema. Data indsamles automatisk hvert minut og skemaet opdateres løbende.
          </p>
        </div>
      )}

      {!loading && hasAnyData && (
        <>
          {/* Heatmap */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 mb-6 overflow-x-auto overflow-y-visible">
            <div ref={innerRef} style={{ minWidth: '600px', position: 'relative' }}>

              {/* Header */}
              <div className="flex border-b border-slate-100 dark:border-slate-700/50">
                <div className="w-12 flex-shrink-0" />
                {HOURS.map((h) => (
                  <div key={h} className="flex-1 text-center text-[10px] text-slate-400 dark:text-slate-500 py-2 font-medium border-r border-slate-100 dark:border-slate-700/50 last:border-r-0">
                    {h % 2 === 0 ? formatHour(h) : ''}
                  </div>
                ))}
              </div>

              {/* Day rows */}
              {DAYS.map((day, di) => {
                const best = bestHourForDay(day, lookup, type);
                return (
                  <div key={day} className={`flex items-stretch ${di < DAYS.length - 1 ? 'border-b border-slate-100 dark:border-slate-700/50' : ''}`}>
                    <div className="w-12 flex-shrink-0 flex items-center justify-center">
                      <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">{DAY_LABELS[day]}</span>
                    </div>
                    {HOURS.map((h, hi) => {
                      const key   = `${day}_${String(h).padStart(2, '0')}`;
                      const s     = lookup.get(key);
                      const ratio = s ? (type === 'washer' ? s.washerBusyAvg : s.dryerBusyAvg) : null;
                      const count = s ? (type === 'washer' ? s.washerCount   : s.dryerCount)   : 0;
                      const isBest     = best === h;
                      const isSelected = selected?.day === day && selected?.hour === h;
                      return (
                        <div
                          key={h}
                          data-heatmap-cell
                          onClick={() =>
                            setSelected((prev) =>
                              prev?.day === day && prev?.hour === h
                                ? null
                                : { day, hour: h, dayIndex: di, hourIndex: hi, ratio, count }
                            )
                          }
                          className={`flex-1 h-9 border-r border-white/40 dark:border-slate-800/60 last:border-r-0 relative flex items-center justify-center cursor-pointer transition-opacity hover:opacity-75 ${count === 0 || ratio === null ? 'bg-slate-100 dark:bg-slate-800' : ''}`}
                          style={count > 0 && ratio !== null ? { backgroundColor: busyRgbFromStops(ratio, darkMode ? BUSY_STOPS_DARK : BUSY_STOPS_LIGHT) } : undefined}
                        >
                          {isBest && count >= 3 && (
                            <span className="absolute inset-0.5 rounded border-2 border-[#1e3a5f]/40 dark:border-sky-400/50 pointer-events-none" />
                          )}
                          {isSelected && (
                            <span className="absolute inset-0 rounded ring-2 ring-inset ring-[#1e3a5f] dark:ring-sky-400 pointer-events-none" />
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })}

              {/* Tooltip */}
              <div ref={tooltipRef}>
                <AnimatePresence>
                  {selected && (
                    <motion.div
                      key="tooltip-shell"
                      initial={{ opacity: 0, scale: 0.92 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.92 }}
                      transition={{ duration: 0.16, ease: [0.4, 0, 0.2, 1] }}
                      style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 30 }}
                    >
                      <HeatmapTooltip cell={selected} innerRef={innerRef} darkMode={darkMode} />
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

            </div>
          </div>

          {/* Legend */}
          <div className="flex flex-wrap items-center gap-3 mb-8 px-1">
            <LegendDot className="bg-emerald-400" label="Meget roligt" />
            <LegendDot className="bg-lime-400"    label="Roligt" />
            <LegendDot className="bg-amber-400"   label="Moderat" />
            <LegendDot className="bg-orange-400"  label="Travlt" />
            <LegendDot className="bg-red-500"     label="Meget travlt" />
            <LegendDot className="bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-600" label="Ingen data" />
            <span className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 ml-auto">
              <span className="w-3 h-3 rounded-sm border-2 border-[#1e3a5f]/40 dark:border-sky-400/50 bg-transparent" />
              Bedste tidspunkt
            </span>
          </div>

          {/* Best times cards */}
          <h2 className="text-sm font-semibold text-slate-600 dark:text-slate-300 mb-3">Bedste tidspunkter per dag</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-8">
            {DAYS.map((day) => {
              const best  = bestHourForDay(day, lookup, type);
              const key   = best !== null ? `${day}_${String(best).padStart(2, '0')}` : null;
              const s     = key ? lookup.get(key) : null;
              const ratio = s ? (type === 'washer' ? s.washerBusyAvg : s.dryerBusyAvg) : null;
              const count = s ? (type === 'washer' ? s.washerCount   : s.dryerCount)   : 0;
              return (
                <div key={day} className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 p-4 flex flex-col gap-1">
                  <span className="text-xs font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wide">{DAY_LABELS_FULL[day]}</span>
                  {best !== null ? (
                    <>
                      <span className="text-xl font-bold text-[#1e3a5f] dark:text-sky-300">{formatHour(best)}</span>
                      <span className={`text-xs font-medium ${busyColor(ratio, count).split(' ').filter(c => c.startsWith('text-')).join(' ')}`}>
                        {busyLabel(ratio, count)}
                      </span>
                    </>
                  ) : (
                    <span className="text-sm text-slate-300 dark:text-slate-600 font-medium">Ingen data</span>
                  )}
                </div>
              );
            })}
          </div>

          <p className="text-xs text-slate-400 dark:text-slate-500 text-center">
            Baseret på {stats.length} tidslots med data. Opdateres automatisk hvert minut. Åbningstider 06:00–23:00.
          </p>
        </>
      )}
    </div>
  );
}
