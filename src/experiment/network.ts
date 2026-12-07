import type { EdgeDef, NodeDef, PulseConfig, SimParams, SiteDef } from './types';

/** 地图坐标 -> 米 的比例尺（示意尺度） */
export const PX_PER_M = 20;
export const VIEW_W = 1040;
export const VIEW_H = 660;

export const PULSE: PulseConfig = {
  baseTemp: 18,
  hotTemp: 50, // 暖水标记温度（背景 18°C，异常 +32°C）
  c0: 500, // mg/L
  duration: 12, // min
  qInj: 12, // L/min（配方名义值；实际注入量由管网流量记录结算）
  massMg: 500 * 12 * 12, // 72000 mg = 72 g 配方剂量
  tMax: 240,
  dt: 0.25,
};

/** 同一菌网：MYC-07「环网-丙」，13 个管节、16 条管段、两个终端 */
export const NODES: NodeDef[] = [
  { id: 'A', name: 'A 端·脉冲注入口', x: 70, y: 330, kind: 'source', note: '西端泵井 / 正向脉冲注入' },
  { id: 'B', name: 'B 端·回流口', x: 970, y: 320, kind: 'source', note: '东端集流室 / 反向脉冲注入' },
  { id: 'U1', name: 'U1 西上节', x: 180, y: 235, kind: 'junction' },
  { id: 'U2', name: 'U2 北岔节', x: 300, y: 165, kind: 'junction' },
  { id: 'U3', name: 'U3 北顶节', x: 470, y: 130, kind: 'key', note: '北脊主干与中心短程交汇' },
  { id: 'U4', name: 'U4 东北节', x: 650, y: 150, kind: 'junction' },
  { id: 'U5', name: 'U5 东上节', x: 820, y: 225, kind: 'junction' },
  { id: 'D1', name: 'D1 西下节', x: 180, y: 425, kind: 'junction' },
  { id: 'D2', name: 'D2 南岔节', x: 300, y: 495, kind: 'junction' },
  { id: 'D3', name: 'D3 南顶节', x: 470, y: 520, kind: 'junction' },
  { id: 'D4', name: 'D4 东南节', x: 650, y: 490, kind: 'junction' },
  { id: 'D5', name: 'D5 东下节', x: 820, y: 415, kind: 'junction' },
  { id: 'M', name: 'M 中节', x: 470, y: 330, kind: 'key', note: '环路中心节；染料晚到观测点' },
];

export const NODE_MAP: Record<string, NodeDef> = Object.fromEntries(NODES.map((n) => [n.id, n]));

/** 管段；正方向按 a->b。上脊较粗（快主干），下脊较细（慢绕行），
 *  由此打破上下对称，使 U3–M–D3 中心短程存在 U3→M→D3 的基线流。 */
export const EDGES: EdgeDef[] = [
  { id: 'eAU1', a: 'A', b: 'U1', d: 0.062, role: 'trunk', label: 'A–U1' },
  { id: 'eU1U2', a: 'U1', b: 'U2', d: 0.06, role: 'chain', label: 'U1–U2' },
  { id: 'eU2U3', a: 'U2', b: 'U3', d: 0.06, role: 'chain', label: 'U2–U3 北脊' },
  { id: 'eU3U4', a: 'U3', b: 'U4', d: 0.052, role: 'chain', label: 'U3–U4' },
  { id: 'eU4U5', a: 'U4', b: 'U5', d: 0.052, role: 'chain', label: 'U4–U5' },
  { id: 'eU5B', a: 'U5', b: 'B', d: 0.062, role: 'trunk', label: 'U5–B' },
  { id: 'eAD1', a: 'A', b: 'D1', d: 0.05, role: 'trunk', label: 'A–D1' },
  { id: 'eD1D2', a: 'D1', b: 'D2', d: 0.036, role: 'chain', label: 'D1–D2' },
  { id: 'eD2D3', a: 'D2', b: 'D3', d: 0.036, role: 'chain', label: 'D2–D3 南脊' },
  { id: 'eD3D4', a: 'D3', b: 'D4', d: 0.052, role: 'chain', label: 'D3–D4' },
  { id: 'eD4D5', a: 'D4', b: 'D5', d: 0.052, role: 'chain', label: 'D4–D5' },
  { id: 'eD5B', a: 'D5', b: 'B', d: 0.055, role: 'trunk', label: 'D5–B' },
  { id: 'eU2D2', a: 'U2', b: 'D2', d: 0.03, role: 'cross', label: 'U2–D2 西环腿' },
  { id: 'eU4D4', a: 'U4', b: 'D4', d: 0.03, role: 'cross', label: 'U4–D4 东环腿' },
  { id: 'eU3M', a: 'U3', b: 'M', d: 0.05, role: 'center', label: 'U3–M 中心短程' },
  { id: 'eMD3', a: 'M', b: 'D3', d: 0.05, role: 'center', label: 'M–D3 中心短程' },
];

export const EDGE_MAP: Record<string, EdgeDef> = Object.fromEntries(EDGES.map((e) => [e.id, e]));

export function edgeLengthPx(e: EdgeDef): number {
  const a = NODE_MAP[e.a];
  const b = NODE_MAP[e.b];
  return Math.hypot(b.x - a.x, b.y - a.y);
}
export const edgeLengthM = (e: EdgeDef) => edgeLengthPx(e) / PX_PER_M;

/**
 * 候选仪器位点（预算：温度计 4 支、取样口 4 个）。
 * 温度计全部是土壤温度探头；其中 tS-α 是紧邻北脊管段、但不接管网的纯土壤点，
 * 用来暴露“管壁→土壤热扩散捷径”。
 */
export const SITES: SiteDef[] = [
  { id: 'tA', kind: 'thermo', label: '温-1 A 端', x: 46, y: 300, nodeId: 'A', hint: 'A 端井旁土温，脉冲参比' },
  { id: 'tS', kind: 'thermo', label: '温-2 土点 S-α', x: 400, y: 208, soilOnly: true, hint: '紧邻 U2–U3 北脊管壁（约 2.7 m），不与管网相接' },
  { id: 'tM', kind: 'thermo', label: '温-3 M 中节', x: 446, y: 360, nodeId: 'M', hint: 'M 节旁土壤温度；染料晚到节点' },
  { id: 'tU4', kind: 'thermo', label: '温-4 U4 东北节', x: 676, y: 128, nodeId: 'U4', hint: 'U4 节旁土壤温度' },
  { id: 'tU2', kind: 'thermo', label: '温-5 U2 北岔节', x: 276, y: 138, nodeId: 'U2', hint: 'U2 节旁土壤温度（备选）' },
  { id: 'tD3', kind: 'thermo', label: '温-6 D3 南顶节', x: 500, y: 548, nodeId: 'D3', hint: 'D3 节旁土壤温度（备选）' },
  { id: 'pA', kind: 'port', label: '样-1 A 端口', x: 96, y: 356, nodeId: 'A', hint: 'A 端注水井取样口（注入参比）' },
  { id: 'pU3', kind: 'port', label: '样-2 U3 北顶口', x: 498, y: 112, nodeId: 'U3', hint: 'U3 节混合室取样口（染料早到对照）' },
  { id: 'pM', kind: 'port', label: '样-3 M 中节口', x: 498, y: 352, nodeId: 'M', hint: 'M 节混合室取样口（染料晚到观测）' },
  { id: 'pB', kind: 'port', label: '样-4 B 端回流口', x: 940, y: 350, nodeId: 'B', hint: 'B 端集流室取样口（质量回收闭合）' },
  { id: 'pU4', kind: 'port', label: '样-5 U4 东北口', x: 624, y: 124, nodeId: 'U4', hint: 'U4 节取样口（备选）' },
  { id: 'pD3', kind: 'port', label: '样-6 D3 南顶口', x: 444, y: 548, nodeId: 'D3', hint: 'D3 节取样口（备选）' },
];

export const SITE_MAP: Record<string, SiteDef> = Object.fromEntries(SITES.map((s) => [s.id, s]));

export const THERMO_BUDGET = 4;
export const PORT_BUDGET = 4;

/** 推荐布点：恰好覆盖热捷径悖论、晚到节点与质量闭合 */
export const RECOMMENDED_THERMO = ['tA', 'tS', 'tM', 'tU4'];
export const RECOMMENDED_PORT = ['pA', 'pU3', 'pM', 'pB'];

/** 世界的真实参数（合成“实验记录”由它产生；推断只从观测反演） */
export const TRUTH_PARAMS: SimParams = {
  tauM: 22,
  tauOther: 7,
  reversal: { edgeId: 'eU3M', start: 22, end: 96, force: 1.6 },
  umConductance: 1,
  soilGain: 1,
  wallKw: 0.03,
  dyeDispersion: 0.35,
  heatDispersion: 0.25,
};

/** 推断时评分所用的关键通道（默认布点下全部在列） */
export const KEY_THERMO = ['tA', 'tS', 'tM', 'tU4'];
export const KEY_PORT = ['pA', 'pU3', 'pM', 'pB'];

export const COLORS = {
  thermo: ['#ef8a5a', '#f2c14e', '#e06a8a', '#7fd1c4', '#b79cf0', '#9ccb6a'],
  port: ['#5ec8e8', '#7fb4ff', '#46d6b8', '#c9a1ff', '#8fd07a', '#e8b45a'],
};
