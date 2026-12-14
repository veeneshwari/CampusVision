import React, { useState } from 'react';

export interface BarDatum {
  label: string;
  value: number;
  secondaryValue?: number;
  color?: string;
  secondaryColor?: string;
  hint?: string;
}

export interface DonutSegment {
  label: string;
  value: number;
  color: string;
}

export interface LinePoint {
  label: string;
  value: number;
}

export const VerticalBarChart: React.FC<{
  title: string;
  subtitle: string;
  data: BarDatum[];
  primaryLegend?: string;
  secondaryLegend?: string;
  unit?: string;
  thresholdValue?: number;
  thresholdLabel?: string;
}> = ({
  title,
  subtitle,
  data,
  primaryLegend,
  secondaryLegend,
  unit = '',
  thresholdValue,
  thresholdLabel,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const maxVal = Math.max(
    1,
    thresholdValue ?? 0,
    ...data.map((d) => Math.max(d.value, d.secondaryValue ?? 0))
  );
  const roundedMax = Math.ceil(maxVal * 1.15);

  const chartHeight = 180;
  const chartWidth = 480;
  const padLeft = 34;
  const padRight = 12;
  const padTop = 14;
  const padBottom = 30;
  const plotW = chartWidth - padLeft - padRight;
  const plotH = chartHeight - padTop - padBottom;

  const yTicks = Array.from(new Set([0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(roundedMax * t))));

  return (
    <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 flex flex-col justify-between">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 mb-3">
        <div>
          <h3 className="font-display text-sm font-semibold text-slate-900">{title}</h3>
          <p className="text-xs text-slate-600 mt-0.5">{subtitle}</p>
        </div>
        {(primaryLegend || secondaryLegend) && (
          <div className="flex items-center gap-3 text-[11px] text-slate-700 shrink-0">
            {primaryLegend && (
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#1E3A8A] inline-block" />
                {primaryLegend}
              </span>
            )}
            {secondaryLegend && (
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#B45309] inline-block" />
                {secondaryLegend}
              </span>
            )}
          </div>
        )}
      </div>

      {data.length === 0 ? (
        <div className="h-44 flex items-center justify-center text-xs text-slate-500">
          No records available yet.
        </div>
      ) : (
        <div className="relative">
          <svg
            viewBox={`0 0 ${chartWidth} ${chartHeight}`}
            className="w-full h-48 overflow-visible"
            role="img"
            aria-label={title}
          >
            {yTicks.map((tick, tickIdx) => {
              const y = padTop + plotH - (tick / roundedMax) * plotH;
              return (
                <g key={`${tickIdx}-${tick}`}>
                  <line
                    x1={padLeft}
                    y1={y}
                    x2={chartWidth - padRight}
                    y2={y}
                    stroke="#DBEAFE"
                    strokeDasharray="3 3"
                  />
                  <text
                    x={padLeft - 6}
                    y={y + 3}
                    textAnchor="end"
                    className="fill-slate-400 text-[9px] font-mono tabular-nums"
                  >
                    {tick}
                  </text>
                </g>
              );
            })}

            {typeof thresholdValue === 'number' && (
              <g>
                <line
                  x1={padLeft}
                  y1={padTop + plotH - (thresholdValue / roundedMax) * plotH}
                  x2={chartWidth - padRight}
                  y2={padTop + plotH - (thresholdValue / roundedMax) * plotH}
                  stroke="#B91C1C"
                  strokeWidth={1.25}
                  strokeDasharray="4 2"
                />
                {thresholdLabel && (
                  <text
                    x={chartWidth - padRight}
                    y={padTop + plotH - (thresholdValue / roundedMax) * plotH - 4}
                    textAnchor="end"
                    className="fill-red-700 text-[9px] font-medium"
                  >
                    {thresholdLabel}
                  </text>
                )}
              </g>
            )}

            {data.map((d, idx) => {
              const slotW = plotW / data.length;
              const hasSecondary = typeof d.secondaryValue === 'number';
              const barW = hasSecondary
                ? Math.min(20, Math.max(8, slotW * 0.28))
                : Math.min(34, Math.max(12, slotW * 0.48));
              const centerX = padLeft + idx * slotW + slotW / 2;

              const h1 = Math.max(2, (d.value / roundedMax) * plotH);
              const x1 = hasSecondary ? centerX - barW - 2 : centerX - barW / 2;
              const y1 = padTop + plotH - h1;

              const h2 = hasSecondary ? Math.max(2, ((d.secondaryValue || 0) / roundedMax) * plotH) : 0;
              const x2 = centerX + 2;
              const y2 = padTop + plotH - h2;

              return (
                <g
                  key={`${idx}-${d.label}`}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  className="cursor-pointer"
                >
                  <rect
                    x={x1}
                    y={y1}
                    width={barW}
                    height={h1}
                    rx={4}
                    fill={d.color || '#1E3A8A'}
                    opacity={hoveredIdx === null || hoveredIdx === idx ? 0.94 : 0.45}
                  />
                  {hasSecondary && (
                    <rect
                      x={x2}
                      y={y2}
                      width={barW}
                      height={h2}
                      rx={4}
                      fill={d.secondaryColor || '#B45309'}
                      opacity={hoveredIdx === null || hoveredIdx === idx ? 0.94 : 0.45}
                    />
                  )}
                  <text
                    x={centerX}
                    y={chartHeight - 8}
                    textAnchor="middle"
                    className="fill-slate-600 text-[9.5px] font-medium"
                  >
                    {d.label.length > 10 ? `${d.label.slice(0, 9)}…` : d.label}
                  </text>
                </g>
              );
            })}
          </svg>

          {hoveredIdx !== null && data[hoveredIdx] && (
            <div className="mt-2 px-3 py-1.5 bg-slate-900 text-white rounded-md text-[11px] flex items-center justify-between">
              <span className="font-medium">{data[hoveredIdx].label}</span>
              <span className="font-mono tabular-nums">
                {data[hoveredIdx].value}
                {unit}
                {typeof data[hoveredIdx].secondaryValue === 'number'
                  ? ` / ${data[hoveredIdx].secondaryValue}${unit}`
                  : ''}
                {data[hoveredIdx].hint ? ` · ${data[hoveredIdx].hint}` : ''}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const DonutBreakdownChart: React.FC<{
  title: string;
  subtitle: string;
  centerLabel: string;
  segments: DonutSegment[];
}> = ({ title, subtitle, centerLabel, segments }) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const total = segments.reduce((acc, s) => acc + s.value, 0);
  const radius = 52;
  const strokeWidth = 16;
  const circumference = 2 * Math.PI * radius;

  let cumulative = 0;
  const activeSeg = hoveredIdx !== null ? segments[hoveredIdx] : null;

  return (
    <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 flex flex-col justify-between">
      <div className="mb-3">
        <h3 className="font-display text-sm font-semibold text-slate-900">{title}</h3>
        <p className="text-xs text-slate-600 mt-0.5">{subtitle}</p>
      </div>

      <div className="flex flex-col sm:flex-row items-center gap-6">
        <div className="relative w-36 h-36 shrink-0 flex items-center justify-center">
          <svg viewBox="0 0 140 140" className="w-36 h-36 -rotate-90" role="img" aria-label={title}>
            <circle
              cx="70"
              cy="70"
              r={radius}
              fill="transparent"
              stroke="#DBEAFE"
              strokeWidth={strokeWidth}
            />
            {total > 0 &&
              segments.map((seg, idx) => {
                if (seg.value <= 0) return null;
                const frac = seg.value / total;
                const dashLen = frac * circumference;
                const dashOffset = -cumulative * circumference;
                cumulative += frac;
                const isDimmed = hoveredIdx !== null && hoveredIdx !== idx;
                return (
                  <circle
                    key={`${idx}-${seg.label}`}
                    cx="70"
                    cy="70"
                    r={radius}
                    fill="transparent"
                    stroke={seg.color}
                    strokeWidth={hoveredIdx === idx ? strokeWidth + 3 : strokeWidth}
                    strokeDasharray={`${dashLen} ${circumference - dashLen}`}
                    strokeDashoffset={dashOffset}
                    opacity={isDimmed ? 0.32 : 1}
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                    className="cursor-pointer transition-opacity duration-150"
                  />
                );
              })}
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-3">
            <span className="font-display text-xl font-bold text-slate-900 tabular-nums">
              {activeSeg ? activeSeg.value : total}
            </span>
            <span className="text-[10px] text-slate-600 font-medium truncate max-w-[76px]">
              {activeSeg ? activeSeg.label : centerLabel}
            </span>
          </div>
        </div>

        <div className="flex-1 w-full space-y-2">
          {segments.map((seg, idx) => {
            const pct = total > 0 ? Math.round((seg.value / total) * 100) : 0;
            const isActive = hoveredIdx === idx;
            return (
              <div
                key={`${idx}-${seg.label}`}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                className={`space-y-1 p-1 -m-1 rounded-md transition-colors cursor-pointer ${
                  isActive ? 'bg-white/80' : ''
                }`}
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-2 text-slate-700 font-medium">
                    <span className="w-2.5 h-2.5 rounded-xs shrink-0" style={{ backgroundColor: seg.color }} />
                    {seg.label}
                  </span>
                  <span className="font-mono tabular-nums text-slate-900 font-semibold">
                    {seg.value} <span className="text-slate-500 font-normal">({pct}%)</span>
                  </span>
                </div>
                <div className="h-1.5 bg-blue-100 rounded-xs overflow-hidden">
                  <div
                    className="h-full rounded-xs transition-all duration-200"
                    style={{ width: `${pct}%`, backgroundColor: seg.color }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export const TrendLineChart: React.FC<{
  title: string;
  subtitle: string;
  points: LinePoint[];
  unit?: string;
  thresholdValue?: number;
  thresholdLabel?: string;
  maxCap?: number;
}> = ({ title, subtitle, points, unit = '%', thresholdValue, thresholdLabel, maxCap = 100 }) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const width = 460;
  const height = 170;
  const padL = 34;
  const padR = 14;
  const padT = 16;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const minY = Math.max(0, Math.min(...points.map((p) => p.value), thresholdValue ?? maxCap) - (maxCap <= 12 ? 1.5 : 10));
  const maxY = Math.min(maxCap, Math.max(...points.map((p) => p.value), maxCap));
  const spanY = Math.max(0.5, maxY - minY);

  const coords = points.map((p, idx) => {
    const x = padL + (points.length <= 1 ? plotW / 2 : (idx / (points.length - 1)) * plotW);
    const y = padT + plotH - ((p.value - minY) / spanY) * plotH;
    return { ...p, x, y };
  });

  const polylinePts = coords.map((c) => `${c.x},${c.y}`).join(' ');
  const areaPts = coords.length
    ? `${coords[0].x},${padT + plotH} ${polylinePts} ${coords[coords.length - 1].x},${padT + plotH}`
    : '';
  const gradId = `trendGrad-${title.replace(/[^a-zA-Z0-9]/g, '')}`;

  return (
    <div className="bg-[#EFF6FF] border border-blue-200 rounded-xl shadow-[0_1px_3px_rgba(30,58,138,0.06)] p-5 flex flex-col justify-between">
      <div className="mb-3">
        <h3 className="font-display text-sm font-semibold text-slate-900">{title}</h3>
        <p className="text-xs text-slate-600 mt-0.5">{subtitle}</p>
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-44 overflow-visible" role="img" aria-label={title}>
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#1E3A8A" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#1E3A8A" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {[0, 0.5, 1].map((t, idx) => {
          const val = Math.round(minY + spanY * t);
          const y = padT + plotH - t * plotH;
          return (
            <g key={`${idx}-${t}`}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#DBEAFE" strokeDasharray="3 3" />
              <text x={padL - 6} y={y + 3} textAnchor="end" className="fill-slate-400 text-[9px] font-mono tabular-nums">
                {val}
                {unit}
              </text>
            </g>
          );
        })}

        {typeof thresholdValue === 'number' && (
          <g>
            <line
              x1={padL}
              y1={padT + plotH - ((thresholdValue - minY) / spanY) * plotH}
              x2={width - padR}
              y2={padT + plotH - ((thresholdValue - minY) / spanY) * plotH}
              stroke="#B91C1C"
              strokeWidth={1.25}
              strokeDasharray="4 2"
            />
            {thresholdLabel && (
              <text
                x={width - padR}
                y={padT + plotH - ((thresholdValue - minY) / spanY) * plotH - 4}
                textAnchor="end"
                className="fill-red-700 text-[9px] font-medium"
              >
                {thresholdLabel}
              </text>
            )}
          </g>
        )}

        {areaPts && <polygon points={areaPts} fill={`url(#${gradId})`} />}
        {polylinePts && (
          <polyline fill="none" stroke="#1E3A8A" strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round" points={polylinePts} />
        )}

        {coords.map((c, idx) => {
          const isHovered = hoveredIdx === idx;
          return (
            <g
              key={`${idx}-${c.label}`}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              className="cursor-pointer"
            >
              {isHovered && (
                <>
                  <line x1={c.x} y1={padT} x2={c.x} y2={padT + plotH} stroke="#CBD5E1" strokeDasharray="2 2" />
                  <circle cx={c.x} cy={c.y} r={8} fill="#1E3A8A" opacity={0.14} />
                </>
              )}
              <circle
                cx={c.x}
                cy={c.y}
                r={isHovered ? 4.5 : 3.5}
                fill="#FFFFFF"
                stroke="#1E3A8A"
                strokeWidth={2}
              />
              <text
                x={c.x}
                y={c.y - 9}
                textAnchor="middle"
                className={`text-[9px] font-mono tabular-nums ${isHovered ? 'fill-[#1E3A8A] font-bold' : 'fill-slate-700'}`}
              >
                {c.value}
                {unit}
              </text>
              <text x={c.x} y={height - 8} textAnchor="middle" className="fill-slate-500 text-[9px] font-medium">
                {c.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};
