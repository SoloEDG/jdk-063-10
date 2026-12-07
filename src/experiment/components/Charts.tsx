import { useEffect, useMemo, useRef, useState } from 'react';
import { SITE_MAP } from '../network';
import { siteColor } from '../palette';
import type { PlacementChannels, RunResult } from '../types';

export interface ChartSeries {
  id: string;
  label: string;
  color: string;
  values: number[];
  dash?: boolean;
}
export interface ChartBand {
  from: number;
  to: number;
  color: string;
  label?: string;
}

function useContainerWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(720);
  useEffect(() => {
    if (!ref.current) return;
    const el = ref.current;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) setWidth(Math.max(280, w));
    });
    ro.observe(el);
    setWidth(el.clientWidth || 720);
    return () => ro.disconnect();
  }, []);
  return { ref, width };
}

interface LineChartProps {
  t: number[];
  series: ChartSeries[];
  height?: number;
  yDomain: [number, number];
  unit: string;
  thresholdY?: number;
  thresholdLabel?: string;
  cursor?: number;
  bands?: ChartBand[];
  formatY?: (v: number) => string;
  zeroLine?: boolean;
}

export function LineChart({ t, series, height = 250, yDomain, unit, thresholdY, thresholdLabel, cursor, bands = [], formatY }: LineChartProps) {
  const { ref, width } = useContainerWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const M = { l: 48, r: 16, t: 14, b: 28 };
  const W = width;
  const H = height;
  const iw = W - M.l - M.r;
  const ih = H - M.t - M.b;
  const [y0, y1] = yDomain;
  const xOf = (m: number) => M.l + (m / (t[t.length - 1] || 1)) * iw;
  const yOf = (v: number) => M.t + ih - ((v - y0) / (y1 - y0 || 1)) * ih;
  const fmt = formatY ?? ((v: number) => v.toFixed(0));

  const paths = useMemo(() => series.map((s) => {
    let d = '';
    for (let i = 0; i < s.values.length; i++) {
      const x = xOf(t[i] ?? i);
      const y = yOf(s.values[i]);
      d += `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    }
    return { ...s, d };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [series, W, H, y0, y1, t]);

  const yTicks = Array.from({ length: 5 }, (_, i) => y0 + ((y1 - y0) * i) / 4);
  const xTicks = [0, 30, 60, 90, 120, 150, 180, 210, 240].filter((m) => m <= t[t.length - 1]);
  const cursorX = cursor !== undefined ? xOf(Math.max(0, Math.min(t[t.length - 1], cursor))) : null;
  const hoverIdx = hover;
  const tipX = hoverIdx !== null ? xOf(t[hoverIdx]) : 0;
  const tipLines = hoverIdx !== null ? series.map((s) => ({ ...s, v: s.values[hoverIdx] })) : [];
  const tipW = 132;
  const tipH = 22 + tipLines.length * 15;
  const tipLeft = Math.min(W - tipW - 6, Math.max(M.l, tipX + 12));
  const tipTop = M.t + 4;

  function onMove(e: React.MouseEvent<SVGRectElement>) {
    const rect = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
    const mx = ((e.clientX - rect.left) / rect.width) * W;
    const ratio = (mx - M.l) / iw;
    const idx = Math.round(ratio * (t.length - 1));
    setHover(Math.max(0, Math.min(t.length - 1, idx)));
  }

  return (
    <div ref={ref} className="chart-wrap">
      <svg width={W} height={H} className="chart-svg">
        {bands.map((b, i) => (
          <rect key={i} x={xOf(b.from)} y={M.t} width={Math.max(0, xOf(b.to) - xOf(b.from))} height={ih}
            fill={b.color} opacity={0.16} />
        ))}
        {yTicks.map((v, i) => (
          <g key={i}>
            <line x1={M.l} x2={W - M.r} y1={yOf(v)} y2={yOf(v)} stroke="#46523f" strokeWidth="1" strokeDasharray="3 4" />
            <text x={M.l - 7} y={yOf(v) + 3.5} textAnchor="end" className="axis-text">{fmt(v)}</text>
          </g>
        ))}
        {xTicks.map((m) => (
          <text key={m} x={xOf(m)} y={H - 9} textAnchor="middle" className="axis-text">{m}</text>
        ))}
        {y0 < 0 && y1 > 0 && (
          <line x1={M.l} x2={W - M.r} y1={yOf(0)} y2={yOf(0)} stroke="#8a9378" strokeWidth="1.2" />
        )}
        {thresholdY !== undefined && (
          <g>
            <line x1={M.l} x2={W - M.r} y1={yOf(thresholdY)} y2={yOf(thresholdY)} stroke="#e8d892" strokeWidth="1.2" strokeDasharray="6 4" opacity="0.8" />
            {thresholdLabel && <text x={W - M.r} y={yOf(thresholdY) - 4} textAnchor="end" className="threshold-text">{thresholdLabel}</text>}
          </g>
        )}
        {paths.map((s) => (
          <path key={s.id} d={s.d} fill="none" stroke={s.color} strokeWidth="2.1"
            strokeDasharray={s.dash ? '5 4' : undefined} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {cursorX !== null && (
          <line x1={cursorX} x2={cursorX} y1={M.t} y2={M.t + ih} stroke="#f5e3a4" strokeWidth="1.4" opacity="0.9" />
        )}
        {hoverIdx !== null && (
          <g>
            <line x1={tipX} x2={tipX} y1={M.t} y2={M.t + ih} stroke="#e3e4cd" strokeWidth="1" opacity="0.5" />
            {tipLines.map((s) => (
              <circle key={s.id} cx={tipX} cy={yOf(s.v)} r={3.4} fill={s.color} stroke="#1d261c" strokeWidth="1" />
            ))}
            <g>
              <rect x={tipLeft} y={tipTop} width={tipW} height={tipH} rx={6} fill="#1d261c" opacity="0.92" stroke="#4e5a47" />
              <text x={tipLeft + 8} y={tipTop + 15} className="tip-title">t = {t[hoverIdx]} min · {unit}</text>
              {tipLines.map((s, i) => (
                <text key={s.id} x={tipLeft + 8} y={tipTop + 30 + i * 15} className="tip-line" fill={s.color}>
                  {s.label.length > 12 ? s.label.slice(0, 12) + '…' : s.label}　{fmt(s.v)}
                </text>
              ))}
            </g>
          </g>
        )}
        <rect x={M.l} y={M.t} width={iw} height={ih} fill="transparent"
          onMouseMove={onMove} onMouseLeave={() => setHover(null)} />
      </svg>
    </div>
  );
}

type ChartTab = 'temp' | 'dye' | 'flow';

export function ObservationCharts({ run, channels, t }: { run: RunResult; channels: PlacementChannels; t: number }) {
  const [tab, setTab] = useState<ChartTab>('temp');
  const tArr = run.t;
  const rev = run.params.reversal;
  const bands: ChartBand[] = rev ? [{ from: rev.start, to: rev.end, color: '#ff5f8f', label: '倒流窗口' }] : [];

  const tempSeries: ChartSeries[] = channels.thermo.map((id) => ({
    id, label: SITE_MAP[id]?.label ?? id, color: siteColor(id), values: run.thermo[id] ?? [],
  }));
  const dyeSeries: ChartSeries[] = channels.port.map((id) => ({
    id, label: SITE_MAP[id]?.label ?? id, color: siteColor(id), values: run.port[id] ?? [],
  }));
  const flowSeries: ChartSeries[] = [
    { id: 'eU3M', label: 'U3–M 中心短程 Q', color: '#ff6f9c', values: run.edgeQ['eU3M'] ?? [] },
    { id: 'eMD3', label: 'M–D3 下联腿 Q', color: '#e06a8a', values: run.edgeQ['eMD3'] ?? [], dash: true },
    { id: 'eU2U3', label: 'U2–U3 北脊 Q', color: '#c7d5a5', values: run.edgeQ['eU2U3'] ?? [] },
    { id: 'eD2D3', label: 'D2–D3 南脊 Q', color: '#8fb06a', values: run.edgeQ['eD2D3'] ?? [] },
  ];

  const tempMax = Math.max(22, ...tempSeries.flatMap((s) => s.values));
  const dyeMax = Math.max(120, ...dyeSeries.flatMap((s) => s.values));
  const qVals = flowSeries.flatMap((s) => s.values);
  const qAbs = Math.max(1, ...qVals.map((v) => Math.abs(v)));

  return (
    <div>
      <div className="chart-tabs" role="tablist">
        {([['temp', '土温曲线（°C）'], ['dye', '染料浓度（mg/L）'], ['flow', '管段流量记录（L/min）']] as [ChartTab, string][]).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>
      {tab === 'temp' && (
        <>
          <LineChart t={tArr} series={tempSeries} unit="°C" yDomain={[17.5, Math.ceil(tempMax + 0.8)]}
            thresholdY={19} thresholdLabel="起温线 +1°C" cursor={t}
            formatY={(v) => v.toFixed(0)} />
          <FeatureTable run={run} ids={channels.thermo} kind="thermo" />
        </>
      )}
      {tab === 'dye' && (
        <>
          <LineChart t={tArr} series={dyeSeries} unit="mg/L" yDomain={[0, Math.ceil(dyeMax / 50) * 50 + 25]}
            thresholdY={10} thresholdLabel="检出限 10 mg/L" cursor={t}
            formatY={(v) => v.toFixed(0)} />
          <FeatureTable run={run} ids={channels.port} kind="port" />
        </>
      )}
      {tab === 'flow' && (
        <>
          <LineChart t={tArr} series={flowSeries} unit="L/min"
            yDomain={[-Math.ceil(qAbs * 1.15 * 2) / 2, Math.ceil(qAbs * 1.15 * 2) / 2]}
            bands={bands} zeroLine cursor={t} formatY={(v) => v.toFixed(1)} />
          <p className="chart-hint">粉色阴影为运输记录中的临时倒流窗口；U3–M 曲线越过零线变负即“水在环路里暂时倒流”。</p>
        </>
      )}
    </div>
  );
}

export function FeatureTable({ run, ids, kind }: { run: RunResult; ids: string[]; kind: 'thermo' | 'port' }) {
  return (
    <table className="feature-table">
      <thead>
        <tr>
          <th>{kind === 'thermo' ? '温度计' : '取样口'}</th>
          <th>{kind === 'thermo' ? '起温时刻' : '起检时刻'}</th>
          <th>峰值时刻</th>
          <th>峰值</th>
          <th>末值</th>
        </tr>
      </thead>
      <tbody>
        {ids.map((id) => {
          const f = run.features[id];
          if (!f) return null;
          return (
            <tr key={id}>
              <td><span className="dot" style={{ background: siteColor(id) }} />{f.label}</td>
              <td className="mono">{f.tOnset === null ? '未越过阈值' : `${f.tOnset} min`}</td>
              <td className="mono">{f.tPeak ?? '—'} min</td>
              <td className="mono">{f.peak.toFixed(kind === 'thermo' ? 1 : 0)}{kind === 'thermo' ? '°C' : ''}</td>
              <td className="mono">{f.valueAtEnd.toFixed(kind === 'thermo' ? 1 : 0)}</td>
            </tr>
          );
        })}
        {ids.length === 0 && <tr><td colSpan={5} className="empty-cell">当前未布置{kind === 'thermo' ? '温度计' : '取样口'}。</td></tr>}
      </tbody>
    </table>
  );
}
