import { EDGES, NODE_MAP, SITES, SITE_MAP, edgeLengthM } from './network';
import type { PlacementChannels, RunResult, SiteFeature } from './types';

export function fmtMin(t: number | null | undefined): string {
  return t === null || t === undefined ? '—' : `${Math.round(t)} min`;
}
export function fmtG(mg: number): string {
  return `${(mg / 1000).toFixed(1)} g`;
}
export function fmtKj(v: number): string {
  if (Math.abs(v) >= 1000) return `${(v / 1000).toFixed(2)} MJ`;
  return `${v.toFixed(0)} kJ`;
}
export function fmtPct(v: number, digits = 2): string {
  return `${v.toFixed(digits)}%`;
}

/** 点到所有管段的最近距离（米）与最近管段 */
export function nearestEdge(siteX: number, siteY: number): { edgeId: string; label: string; dM: number } {
  let best = { edgeId: EDGES[0].id, label: EDGES[0].label ?? EDGES[0].id, dM: Infinity };
  for (const e of EDGES) {
    const a = NODE_MAP[e.a];
    const b = NODE_MAP[e.b];
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const len2 = vx * vx + vy * vy;
    const u = Math.max(0, Math.min(1, ((siteX - a.x) * vx + (siteY - a.y) * vy) / len2));
    const cx = a.x + u * vx;
    const cy = a.y + u * vy;
    const dM = Math.hypot(siteX - cx, siteY - cy) / 20;
    if (dM < best.dM) best = { edgeId: e.id, label: e.label ?? e.id, dM };
  }
  return best;
}

export interface SegmentRow {
  edgeId: string;
  label: string;
  lengthM: number;
  role: string;
  qNormal: number;
  qMin: number;
  qMax: number;
  reversedObserved: boolean;
  heatFrontT: number | null; // 管段液体热异常首次 ≥1°C
  dyeFrontT: number | null; // 管段染料浓度首次 ≥10 mg/L
  foodPath: boolean;
  verdict: string;
}

function frontTime(cellsSeries: number[][], threshold: number): number | null {
  for (let m = 0; m < cellsSeries.length; m++) {
    if (cellsSeries[m].some((v) => v >= threshold)) return m;
  }
  return null;
}

export function buildSegments(run: RunResult): SegmentRow[] {
  const mm = Object.fromEntries(run.flowMinMax.map((x) => [x.edgeId, x]));
  return EDGES.map((e) => {
    const qs = run.edgeQ[e.id];
    const qNormal = qs[10] ?? qs[0] ?? 0;
    const qMin = mm[e.id]?.qMin ?? Math.min(...qs);
    const qMax = mm[e.id]?.qMax ?? Math.max(...qs);
    const reversedObserved = qMin < -0.3;
    const heatFrontT = frontTime(run.edgeCellsT[e.id], 1.0);
    const dyeFrontT = frontTime(run.edgeCellsC[e.id], 10);
    let verdict: string;
    if (e.id === 'eU3M') {
      verdict = '中心短程：运输记录实测窗口内临时倒流（U3→M 翻为 M→U3）；短程入口在染料过境时关闭，M 晚到源于改道+停留，而非管长';
    } else if (e.id === 'eMD3') {
      verdict = '中心下联腿：倒流窗口内随环路整体反向，成为南环来染料进入 M 的通道；属真实运输路径';
    } else if (e.role === 'cross') {
      verdict = '环间联络段：参与环路分流与倒流再分配；热/染料锋面到达时间受环流影响';
    } else if (e.role === 'trunk') {
      verdict = '终端主干管：流量最大，是脉冲进出的主运输通道';
    } else {
      verdict = '环网链段：液体携热与染料质量均沿该管段推进，计入供粮路径';
    }
    return {
      edgeId: e.id,
      label: e.label ?? e.id,
      lengthM: edgeLengthM(e),
      role: e.role,
      qNormal,
      qMin,
      qMax,
      reversedObserved,
      heatFrontT,
      dyeFrontT,
      foodPath: true,
      verdict,
    };
  });
}

export interface SiteAdjudication {
  siteId: string;
  label: string;
  kind: 'thermo' | 'port';
  placed: boolean;
  nodeId?: string;
  soilOnly: boolean;
  feature: SiteFeature | null;
  channel: 'soil-diffusion' | 'liquid-mass' | 'reference';
  sourceLabel: string;
  sourceD: number;
  countsAsFoodPath: boolean;
  note: string;
}

export function buildSiteAdjudication(run: RunResult, channels: PlacementChannels): SiteAdjudication[] {
  return SITES.map((s) => {
    const placed = s.kind === 'thermo' ? channels.thermo.includes(s.id) : channels.port.includes(s.id);
    const feature = run.features[s.id] ?? null;
    const near = nearestEdge(s.x, s.y);
    if (s.kind === 'port') {
      const sourceNode = run.direction === 'forward' ? 'A' : 'B';
      const isSource = s.nodeId === sourceNode;
      return {
        siteId: s.id,
        label: s.label,
        kind: 'port',
        placed,
        nodeId: s.nodeId,
        soilOnly: false,
        feature,
        channel: 'liquid-mass',
        sourceLabel: s.nodeId ? `${s.nodeId} 节混合室` : '管节点',
        sourceD: 0,
        countsAsFoodPath: true,
        note: isSource
          ? '注入端参比取样口：浓度曲线即脉冲输入包络'
          : `取样口直接测节室养分质量；起检 ${fmtMin(feature?.tOnset)}、峰值 ${fmtMin(feature?.tPeak)}（${feature ? feature.peak.toFixed(0) : '—'} mg/L），是供粮路径的质量证据`,
      };
    }
    const isReference = s.id === 'tA' && run.direction === 'forward' || s.id === 'tU4' && run.direction === 'reverse';
    let note: string;
    if (s.soilOnly) {
      note = `纯土壤探头、不接入管网：${fmtMin(feature?.tOnset)} 的起温来自 ${near.label} 管壁向土壤的热扩散（约 ${near.dM.toFixed(1)} m），是“先升温≠暖水抵达节点”的扩散捷径，不计入供粮路径`;
    } else if (s.id === 'tM') {
      note = `M 节旁土温全程未越过 +1°C 起温线（峰值 ${feature?.peak.toFixed(1) ?? '—'}°C）；M 的运输时序以样-3 染料口为准，热响应不能反推液体到达`;
    } else if (isReference) {
      note = `注入侧近管探头：记录脉冲暖水经管壁加热土壤的早期响应，用作热通道参比`;
    } else {
      note = `节点旁土温探头：信号含 ${near.label} 管壁传热与土壤扩散滞后，需与同节点/邻近取样口的质量记录分开核对`;
    }
    return {
      siteId: s.id,
      label: s.label,
      kind: 'thermo',
      placed,
      nodeId: s.nodeId,
      soilOnly: !!s.soilOnly,
      feature,
      channel: 'soil-diffusion',
      sourceLabel: near.label,
      sourceD: near.dM,
      countsAsFoodPath: false, // 温度计测的是土壤热，任何土温信号都不是供粮路径证据
      note,
    };
  });
}

export function placementSummary(channels: PlacementChannels): string {
  const t = channels.thermo.map((id) => SITE_MAP[id]?.label ?? id).join('、') || '未布置';
  const p = channels.port.map((id) => SITE_MAP[id]?.label ?? id).join('、') || '未布置';
  return `温度计 ${channels.thermo.length}/4：${t}；取样口 ${channels.port.length}/4：${p}`;
}
