import React from 'react';

import { useI18n } from '@/lib/i18n';
import { parseDay, type Formats } from './usageStatsFormat';
import { activityAxisScale } from './usageStatsModel';

type Line = {
  label: string;
  values: (number | null)[];
  format: Intl.NumberFormat;
  axis: Intl.NumberFormat;
  integer?: boolean;
};

const colors = ['var(--chart-1)', 'var(--chart-2)'];
const position = (index: number, length: number) => length === 1 ? 50 : index * 100 / (length - 1);

function Curve({ values, top, color }: { values: Line['values']; top: number; color: string }) {
  const y = values.map((value) => value === null ? null : 100 - value / top * 100);
  const slope = y.map((value, index) => {
    const prev = y[index - 1];
    const next = y[index + 1];
    if (value == null || prev == null || next == null) return 0;
    const a = value - prev;
    const b = next - value;
    return a * b > 0 ? 2 * a * b / (a + b) : 0;
  });
  const dx = 100 / Math.max(1, y.length - 1) / 3;
  let start = 0;
  let path = '';
  const runs: React.ReactNode[] = [];
  y.forEach((value, i) => {
    if (value === null) return;
    const x = position(i, y.length);
    const prev = y[i - 1];
    if (prev == null) {
      start = x;
      path = `M${x} ${value}`;
    } else {
      path += ` C${x - 2 * dx} ${prev + slope[i - 1] / 3} ${x - dx} ${value - slope[i] / 3} ${x} ${value}`;
    }
    if (y[i + 1] != null) return;
    runs.push(start === x ? (
      <path key={x} d={`M${x} ${value}h0.001`} stroke={color} strokeWidth="6" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    ) : (
      <g key={x}>
        <path d={`${path} V100 H${start}Z`} fill={color} fillOpacity="0.12" />
        <path d={path} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </g>
    ));
  });
  return <svg aria-hidden="true" className="absolute inset-0 size-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none">{runs}</svg>;
}

export function UsageTrend({ title, bars, formats, lines, details, failed }: {
  title: string;
  bars: readonly { start: string; end: string }[];
  formats: Formats;
  lines: [Line] | [Line, Line];
  details?: (index: number) => React.ReactNode;
  failed?: (index: number) => boolean;
}) {
  const { direction } = useI18n();
  const [cursor, setCursor] = React.useState<number | null>(null);
  if (!bars.length) return null;
  const last = bars.length - 1;
  const active = cursor !== null && cursor <= last ? cursor : null;
  const x = position(active ?? 0, bars.length);
  const tooltipStyle: React.CSSProperties & Record<'--trend-start' | '--trend-end', string> = {
    '--trend-start': x < 50 ? `${x + 2}%` : 'auto',
    '--trend-end': x < 50 ? 'auto' : `${102 - x}%`,
  };
  const scales = lines.map((line) => activityAxisScale(line.values.reduce<number>((max, v) => Math.max(max, v ?? 0), 0), !!line.integer));
  const date = (i: number) => {
    const { start, end } = bars[i];
    return formats.day.formatRange(parseDay(start), parseDay(end));
  };
  const pointAt = (e: React.PointerEvent<HTMLDivElement>) => {
    const bounds = e.currentTarget.getBoundingClientRect();
    setCursor(Math.min(last, Math.max(0, Math.round((e.clientX - bounds.left) / bounds.width * last))));
  };
  return (
    <div dir="ltr" className="typography-micro tabular-nums text-muted-foreground">
      <div className="relative my-4 h-44 sm:h-60" style={{ marginInlineStart: '4.5em', marginInlineEnd: lines.length > 1 ? '5.5em' : '1em' }}>
        {lines.map((line, n) => (
          <React.Fragment key={line.label}>
            {line.values.some((v) => v !== null) && scales[n].ticks.map((tick) => (
              <div key={tick} aria-hidden="true" className="absolute inset-x-0" style={{ bottom: `${100 * tick / scales[n].top}%` }}>
                {n === 0 && <div className="h-px bg-edge-muted" />}
                <span className={n === 0 ? 'absolute end-full top-0 me-2 -translate-y-1/2' : 'absolute start-full top-0 ms-2 -translate-y-1/2'}>{line.axis.format(tick)}</span>
              </div>
            ))}
            <Curve values={line.values} top={scales[n].top} color={colors[n]} />
          </React.Fragment>
        ))}
        {lines[0].values.map((v, i) => v === null && (
          <span key={bars[i].start} className="absolute bottom-0 h-4 border-s border-dashed" style={{ insetInlineStart: `${position(i, bars.length)}%`, borderColor: failed?.(i) ? 'var(--status-error)' : 'var(--interactive-border)' }} />
        ))}
        <div role="group" aria-label={title} tabIndex={0} className="absolute inset-0 touch-pan-y outline-none"
          onPointerMove={pointAt} onPointerDown={pointAt}
          onPointerLeave={(event) => { if (event.pointerType !== 'touch') setCursor(null); }}
          onPointerCancel={() => setCursor(null)}
          onFocus={() => setCursor((i) => i ?? last)} onBlur={() => setCursor(null)}
          onKeyDown={(event) => {
            const current = active ?? last;
            const next = event.key === 'ArrowLeft' ? Math.max(0, current - 1)
              : event.key === 'ArrowRight' ? Math.min(last, current + 1)
                : event.key === 'Home' ? 0 : event.key === 'End' ? last : null;
            if (next === null) return;
            event.preventDefault();
            setCursor(next);
          }}>
          {active !== null && <>
            <div className="pointer-events-none absolute inset-y-0 w-px bg-edge-strong" style={{ insetInlineStart: `${x}%` }}>
              {lines.map((line, n) => {
                const value = line.values[active];
                return value !== null && <span key={line.label} className="absolute size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-background" style={{ background: colors[n], bottom: `${100 * value / scales[n].top}%` }} />;
              })}
            </div>
            <div className="oc-glass-popover oc-glass-floating pointer-events-none absolute z-10 w-max max-w-full rounded-xl px-3 py-2 text-foreground @max-[34rem]:bottom-full @max-[34rem]:start-1/2 @max-[34rem]:mb-2 @max-[34rem]:-translate-x-1/2 @min-[34rem]:top-1 @min-[34rem]:start-[var(--trend-start)] @min-[34rem]:end-[var(--trend-end)]" aria-live="polite"
              style={tooltipStyle}>
              <div dir={direction} className="flex flex-col gap-1" style={{ maxWidth: 'min(14rem, 35vw)' }}>
                <strong>{date(active)}</strong>
                {lines.map((line, n) => {
                  const value = line.values[active];
                  return value !== null && <div key={line.label} className="flex flex-wrap items-center gap-x-2">
                    <span className="size-2 rounded-full" style={{ background: colors[n] }} />{line.label}
                    <span className="ms-auto ps-2">{line.format.format(value)}</span>
                  </div>;
                })}
                {details?.(active)}
              </div>
            </div>
          </>}
        </div>
      </div>
      <div className="flex justify-between gap-1" style={{ marginInline: '2em' }}>
        <span>{formats.day.format(parseDay(bars[0].start))}</span>
        {last > 3 && <span className="hidden sm:inline">{formats.day.format(parseDay(bars[Math.round(last / 2)].start))}</span>}
        {(last || bars[0].end !== bars[0].start) ? <span>{formats.day.format(parseDay(bars[last].end))}</span> : null}
      </div>
      {lines.length > 1 && <div dir={direction} className="mt-4 flex justify-center gap-5 text-foreground">
        {lines.map((line, n) => <span key={line.label} className="flex items-center gap-2"><i className="size-2 rounded-sm" style={{ background: colors[n] }} />{line.label}</span>)}
      </div>}
    </div>
  );
}
