import { useMemo } from 'react';
import { EDGES, NODES, NODE_MAP, SITES, PX_PER_M, VIEW_W, VIEW_H } from '../network';
import { edgePoint, siteColor, siteShort } from '../palette';
import type { PlacementChannels, PlaceMode, RunResult } from '../types';

interface Props {
  run: RunResult;
  t: number;
  channels: PlacementChannels;
  mode: PlaceMode;
  playing: boolean;
  selectedSite: string | null;
  onSiteClick: (id: string) => void;
}

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function NetworkMap({ run, t, channels, mode, playing, selectedSite, onSiteClick }: Props) {
  const idx = Math.max(0, Math.min(run.t.length - 1, Math.round(t)));
  const placedThermo = new Set(channels.thermo);
  const placedPort = new Set(channels.port);
  const sourceId = run.direction === 'forward' ? 'A' : 'B';

  const texture = useMemo(() => {
    const rnd = mulberry32(20261207);
    return Array.from({ length: 150 }, () => ({
      x: rnd() * VIEW_W,
      y: rnd() * VIEW_H,
      r: 0.5 + rnd() * 1.8,
      o: 0.03 + rnd() * 0.06,
    }));
  }, []);

  const edgeWidth = (d: number) => 4 + d * 82;

  return (
    <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} className="network-svg" role="img"
      aria-label="MYC-07 菌网地图：管段、节点、温度计与取样口布置、热锋与染料场">
      <defs>
        <radialGradient id="soilGrad" cx="42%" cy="40%" r="75%">
          <stop offset="0%" stopColor="#37462f" />
          <stop offset="60%" stopColor="#2c3828" />
          <stop offset="100%" stopColor="#222c23" />
        </radialGradient>
        <radialGradient id="heatHalo" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#f08a3c" stopOpacity="0.55" />
          <stop offset="100%" stopColor="#f08a3c" stopOpacity="0" />
        </radialGradient>
        <filter id="softGlow" x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation="3.2" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* 土壤底图 */}
      <rect x="0" y="0" width={VIEW_W} height={VIEW_H} fill="url(#soilGrad)" />
      {texture.map((d, i) => (
        <circle key={i} cx={d.x} cy={d.y} r={d.r} fill="#d8e3ad" opacity={d.o} />
      ))}
      <ellipse cx="250" cy="330" rx="210" ry="150" fill="#3d4d33" opacity="0.22" />
      <ellipse cx="760" cy="330" rx="220" ry="160" fill="#33422c" opacity="0.25" />

      {/* 土温探头热晕（当前时刻） */}
      {SITES.filter((s) => s.kind === 'thermo' && placedThermo.has(s.id)).map((s) => {
        const temp = run.thermo[s.id]?.[idx] ?? 18;
        const anom = Math.max(0, temp - run.pulse.baseTemp);
        const r = 16 + Math.min(46, anom * 7);
        return <circle key={`halo-${s.id}`} cx={s.x} cy={s.y} r={r} fill="url(#heatHalo)" opacity={Math.min(0.85, anom / 5)} />;
      })}

      {/* 管段底座 + 热/染料场 + 流向 */}
      {EDGES.map((e) => {
        const a = NODE_MAP[e.a];
        const b = NODE_MAP[e.b];
        const w = edgeWidth(e.d);
        const q = run.edgeQ[e.id]?.[idx] ?? 0;
        const cellT = run.edgeCellsT[e.id]?.[idx] ?? [0, 0, 0, 0];
        const cellC = run.edgeCellsC[e.id]?.[idx] ?? [0, 0, 0, 0];
        const meanT = cellT.reduce((x, v) => x + v, 0) / cellT.length;
        const heatH = Math.max(0, Math.min(1, meanT / 11));
        const meanC = cellC.reduce((x, v) => x + v, 0) / cellC.length;
        const dyeH = Math.max(0, Math.min(1, meanC / 150));
        const reversing = e.id === 'eU3M' && q < -0.2;
        return (
          <g key={e.id}>
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#1c241b" strokeWidth={w + 5} strokeLinecap="round" opacity="0.55" />
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#63563f" strokeWidth={w} strokeLinecap="round" />
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#8a7a58" strokeWidth={w * 0.42} strokeLinecap="round" opacity="0.5" />
            {/* 液体携热锋面 */}
            {heatH > 0.04 && (
              <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#ff8a3d"
                strokeWidth={w + 2.5} strokeLinecap="round"
                opacity={0.18 + 0.6 * heatH} filter={heatH > 0.35 ? 'url(#softGlow)' : undefined} />
            )}
            {/* 染料质量场 */}
            {dyeH > 0.03 && (
              <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#f0b441"
                strokeWidth={w * 0.55} strokeLinecap="round" opacity={0.22 + 0.62 * dyeH} />
            )}
            {/* 细胞级染料颗粒 */}
            {cellC.map((c, i) => {
              if (c < 6) return null;
              const p = edgePoint(a.x, a.y, b.x, b.y, (i + 0.5) / cellC.length);
              return <circle key={`dc-${i}`} cx={p.x} cy={p.y} r={2 + Math.min(5, c / 26)} fill="#ffd27a" opacity={Math.min(0.95, c / 130)} />;
            })}
            {/* 细胞级热光点 */}
            {cellT.map((th, i) => {
              if (th < 1.2) return null;
              const p = edgePoint(a.x, a.y, b.x, b.y, (i + 0.5) / cellT.length);
              return <circle key={`ht-${i}`} cx={p.x} cy={p.y} r={w * 0.62} fill="#ff7a3c" opacity={Math.min(0.5, th / 16)} />;
            })}
            {/* 流动虚线（方向由有符号流量决定） */}
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#f4f7dd" strokeWidth="1.7"
              strokeDasharray="1 13" strokeLinecap="round" className="flow-dash"
              style={{
                animationDirection: q < 0 ? 'reverse' : 'normal',
                animationPlayState: playing ? 'running' : 'paused',
                animationDuration: `${Math.max(0.45, 1.7 - Math.abs(q) * 0.22)}s`,
                opacity: 0.5,
              }} />
            {/* 流向箭头 */}
            {[0.32, 0.68].map((u) => {
              const p = edgePoint(a.x, a.y, b.x, b.y, u);
              const ang = ((p.angle + (q < 0 ? 180 : 0)) * Math.PI) / 180;
              const tx = p.x + 8 * Math.cos(ang);
              const ty = p.y + 8 * Math.sin(ang);
              const bx = p.x - 6 * Math.cos(ang);
              const by = p.y - 6 * Math.sin(ang);
              const px = -Math.sin(ang) * 4.2;
              const py = Math.cos(ang) * 4.2;
              return (
                <polygon key={u} points={`${tx},${ty} ${bx + px},${by + py} ${bx - px},${by - py}`}
                  fill={reversing ? '#ff6f9c' : '#dfe8b8'} opacity={0.9} />
              );
            })}
            {/* 倒流高亮 */}
            {reversing && (
              <g>
                <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#ff5f8f" strokeWidth={w + 8}
                  strokeLinecap="round" opacity="0.28" strokeDasharray="10 8" className="rev-dash" />
                <g transform={`translate(${(a.x + b.x) / 2},${(a.y + b.y) / 2 - 24})`}>
                  <rect x="-46" y="-13" width="92" height="22" rx="11" fill="#3a2230" stroke="#ff6f9c" strokeWidth="1.2" />
                  <text x="0" y="2" textAnchor="middle" className="map-chip" fill="#ff9ebb">临时倒流</text>
                </g>
              </g>
            )}
          </g>
        );
      })}

      {/* 管节点 */}
      {NODES.map((n) => {
        const isSource = n.id === 'A' || n.id === 'B';
        const isKey = n.kind === 'key';
        const activeSource = n.id === sourceId;
        const r = isSource ? 13 : isKey ? 9.5 : 6;
        return (
          <g key={`node-${n.id}`}>
            {activeSource && (
              <circle cx={n.x} cy={n.y} r={r + 6} fill="none" stroke="#f2c14e" strokeWidth="2" className="source-ring" />
            )}
            {isKey && <circle cx={n.x} cy={n.y} r={r + 4} fill="none" stroke="#f5e3a4" strokeWidth="1.4" opacity="0.8" />}
            <circle cx={n.x} cy={n.y} r={r}
              fill={isSource ? '#33422f' : isKey ? '#e7dcb5' : '#d8e3ad'}
              stroke={isSource ? '#cdd9a8' : '#2a342b'} strokeWidth={isSource ? 2 : 1.4} />
            <text x={n.x} y={n.y + (isSource ? 4 : 3.6)} textAnchor="middle"
              className="node-id" fill={isSource ? '#eef2d8' : '#26301f'}>
              {n.id}
            </text>
            {(n.id === 'A' || n.id === 'B') && (
              <text x={n.x} y={n.y + (n.id === 'A' ? 34 : -22)} textAnchor="middle" className="map-label">
                {n.id === 'A' ? 'A 端 · 注入/回流' : 'B 端 · 回流/注入'}
              </text>
            )}
            {n.id === 'U3' && <text x={n.x} y={n.y - 20} textAnchor="middle" className="map-label">U3 北顶节 · 染料早到</text>}
            {n.id === 'M' && <text x={n.x + 40} y={n.y + 4} textAnchor="start" className="map-label-key">M 中节 · 染料晚到</text>}
          </g>
        );
      })}

      {/* 候选/已布置仪器位点 */}
      {SITES.map((s) => {
        const placed = s.kind === 'thermo' ? placedThermo.has(s.id) : placedPort.has(s.id);
        const color = siteColor(s.id);
        const isSel = selectedSite === s.id;
        const modeMatch = mode === s.kind;
        const value = s.kind === 'thermo' ? run.thermo[s.id]?.[idx] : run.port[s.id]?.[idx];
        return (
          <g key={`site-${s.id}`} className={`site-marker ${placed ? 'is-placed' : 'is-slot'} ${modeMatch ? 'mode-match' : ''}`}
            onClick={(e) => { e.stopPropagation(); onSiteClick(s.id); }}
            role="button" tabIndex={0}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSiteClick(s.id); } }}
            aria-label={`${s.label}${placed ? '（已布置）' : '（未布置候选）'}`}>
            <title>{`${s.label}：${s.hint}${placed && value !== undefined ? `｜当前读数 ${s.kind === 'thermo' ? value.toFixed(1) + '°C' : value.toFixed(0) + ' mg/L'}` : ''}`}</title>
            {isSel && <circle cx={s.x} cy={s.y} r={17} fill="none" stroke="#f5e3a4" strokeWidth="1.6" strokeDasharray="4 3" className="sel-ring" />}
            {!placed && (
              <g>
                <circle cx={s.x} cy={s.y} r={11} fill="#20291f" fillOpacity="0.72"
                  stroke={color} strokeWidth={modeMatch ? 2 : 1.2} strokeDasharray="3 3" />
                <text x={s.x} y={s.y + 4} textAnchor="middle" className="slot-plus" fill={color}>+</text>
              </g>
            )}
            {placed && s.kind === 'thermo' && (
              <g>
                <rect x={s.x - 2.6} y={s.y - 11} width={5.2} height={15} rx={2.6} fill="#f3e9d2" stroke={color} strokeWidth="1.4" />
                <circle cx={s.x} cy={s.y + 5.5} r={5.2} fill={color} stroke="#f3e9d2" strokeWidth="1.4" />
              </g>
            )}
            {placed && s.kind === 'port' && (
              <g>
                <path d={`M ${s.x} ${s.y - 10} C ${s.x + 6} ${s.y - 2} ${s.x + 7} ${s.y + 2} ${s.x + 7} ${s.y + 5}
                  A 7 7 0 1 1 ${s.x - 7} ${s.y + 5} C ${s.x - 7} ${s.y + 2} ${s.x - 6} ${s.y - 2} ${s.x} ${s.y - 10} Z`}
                  fill={color} stroke="#eaf6ff" strokeWidth="1.2" />
              </g>
            )}
            {placed && (
              <g>
                <rect x={s.x - 30} y={s.y + 14} width={60} height={17} rx={8.5} fill="#1d261c" fillOpacity="0.82" stroke={color} strokeOpacity="0.55" />
                <text x={s.x} y={s.y + 26} textAnchor="middle" className="marker-readout" fill={color}>
                  {siteShort(s.id)} {s.kind === 'thermo' ? `${(value ?? 18).toFixed(1)}°` : `${Math.round(value ?? 0)}`}
                </text>
              </g>
            )}
            {!placed && modeMatch && (
              <text x={s.x} y={s.y - 16} textAnchor="middle" className="slot-hint" fill={color}>点击部署</text>
            )}
            {s.soilOnly && placed && (
              <text x={s.x + 14} y={s.y - 12} textAnchor="start" className="soil-only-tag">纯土壤点·非管网</text>
            )}
          </g>
        );
      })}

      {/* 比例尺 */}
      <g transform="translate(30,632)">
        <line x1="0" y1="0" x2={5 * PX_PER_M} y2="0" stroke="#cdd9a8" strokeWidth="2" />
        <line x1="0" y1="-4" x2="0" y2="4" stroke="#cdd9a8" strokeWidth="2" />
        <line x1={5 * PX_PER_M} y1="-4" x2={5 * PX_PER_M} y2="4" stroke="#cdd9a8" strokeWidth="2" />
        <text x={2.5 * PX_PER_M} y={-7} textAnchor="middle" className="scale-text">5 m</text>
      </g>
    </svg>
  );
}
