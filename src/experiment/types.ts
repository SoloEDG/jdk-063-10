// 菌网热标记实验台 —— 核心类型定义

export type Direction = 'forward' | 'reverse';
export type InstrumentKind = 'thermo' | 'port';
export type PlaceMode = InstrumentKind | 'inspect';

/** 网络管节点（菌丝节 / 终端） */
export interface NodeDef {
  id: string;
  name: string;
  x: number; // 地图坐标（SVG 单位）
  y: number;
  kind: 'source' | 'junction' | 'key';
  note?: string;
}

/** 管段（边），方向 a -> b 为有符号流量的正方向 */
export interface EdgeDef {
  id: string;
  a: string;
  b: string;
  d: number; // 管径 m（示意尺度）
  role: 'trunk' | 'chain' | 'cross' | 'center';
  label?: string;
}

/** 候选仪器位点：温度计为土壤探头位点，取样口为管节点 */
export interface SiteDef {
  id: string;
  kind: InstrumentKind;
  label: string;
  x: number;
  y: number;
  nodeId?: string; // 取样口/节点旁探头对应的管节点
  soilOnly?: boolean; // 纯土壤点，不是管网节点
  hint: string;
}

/** 临时倒流事件（施加在指定管段上的瞬态压头） */
export interface ReversalSpec {
  edgeId: string;
  start: number; // min
  end: number; // min
  force: number; // 反向压头（归一化水头单位）
}

/** 一次模拟的可解释参数（推断搜索围绕这些量） */
export interface SimParams {
  tauM: number; // 中节 M 的名义停留时间 min
  tauOther: number; // 其余节的基准停留 min
  reversal: ReversalSpec | null;
  umConductance: number; // U3-M 段导水系数倍率（静态“长管路”候选）
  soilGain: number; // 土壤导热/管壁换热耦合倍率
  wallKw: number; // 管壁-夹套换热速率 1/min
  dyeDispersion: number; // 染料纵向弥散 m^2/min
  heatDispersion: number;
  seed?: number;
}

export interface PulseConfig {
  baseTemp: number; // 背景温度 °C
  hotTemp: number; // 暖水温度 °C
  c0: number; // 注入染料浓度 mg/L
  duration: number; // 脉冲持续 min
  qInj: number; // 脉冲注入流量 L/min
  massMg: number; // 注入养分（染料）质量 mg
  tMax: number;
  dt: number;
}

export interface SiteFeature {
  siteId: string;
  kind: InstrumentKind;
  label: string;
  tOnset: number | null; // 起检/起温时刻 min
  tPeak: number | null; // 峰值时刻
  peak: number; // 峰值（°C 或 mg/L）
  valueAtEnd: number;
  max?: number;
}

export interface LedgerSeries {
  t: number[];
  injectedMass: number[];
  recoveredMass: number[];
  storedMass: number[];
  injectedHeat: number[]; // kJ
  liquidHeat: number[]; // kJ（水体内携热）
  wallHeat: number[]; // kJ 累计进入土壤/管壁
  soilHeat: number[]; // kJ 土壤+夹套储热
  ambientHeat: number[]; // kJ 散入环境
  recoveredHeat: number[]; // kJ 随出水离开汇端
}

export interface RunResult {
  direction: Direction;
  params: SimParams;
  pulse: PulseConfig;
  t: number[]; // 分钟，0..tMax（每分钟采样）
  // 仪器通道（读数）
  thermo: Record<string, number[]>; // °C（含探头惯性）
  soil: Record<string, number[]>; // 土壤原始温度 °C
  port: Record<string, number[]>; // mg/L（节点混合室）
  // 地图动画用场（分钟采样）
  edgeQ: Record<string, number[]>; // 有符号流量 L/min
  edgeCellsC: Record<string, number[][]>; // [minute][cell] mg/L
  edgeCellsT: Record<string, number[][]>; // [minute][cell] °C 异常
  nodeC: Record<string, number[]>;
  nodeT: Record<string, number[]>; // °C
  ledger: LedgerSeries;
  features: Record<string, SiteFeature>;
  reversalActive: boolean[]; // 每分钟该事件是否生效
  events: { t: number; text: string; kind: 'pulse' | 'flow' | 'sample' | 'balance' }[];
  massBalance: { injected: number; recovered: number; stored: number; residualPct: number };
  heatBalance: { injected: number; liquidStored: number; wallTransferred: number; soilStored: number; ambientLost: number; residualPct: number };
  qRef: Record<string, number>; // 各节点参考出流 L/min
  flowMinMax: { edgeId: string; qMin: number; qMax: number }[];
}

export type HypothesisFamily = 'backflow' | 'longpath' | 'residence';

export interface ReversePrediction {
  score: number;
  rmse: number;
  mOnset: number | null; // 反向脉冲下 pM 起检时刻
  mPeak: number | null; // 反向脉冲下 pM 峰值时刻
  mPeakValue: number;
  tSOnset: number | null; // 反向脉冲下 tS 起温时刻
  accepted: boolean;
}

export interface HypothesisVerdict {
  id: string;
  name: string;
  family: HypothesisFamily;
  params: SimParams;
  forwardScore: number;
  forwardRMSE: number;
  forwardArrivalErr: number;
  accepted: boolean;
  reason: string;
  reverse?: ReversePrediction;
}

export interface PlacementChannels {
  thermo: string[];
  port: string[];
}

export interface DiscriminationReport {
  rows: HypothesisVerdict[]; // 每个家族的最佳候选（含反向预测与评分）
  survivorFamily: HypothesisFamily | null;
  observedReverseM: SiteFeature | null;
  observedReverseTS: SiteFeature | null;
  jointTauRange: [number, number] | null; // 两轮联合拟合收窄后的 M 停留范围
  jointBestName: string | null;
  summary: string[];
}

export interface InferenceReport {
  forward: RunResult;
  channels: PlacementChannels;
  candidates: HypothesisVerdict[];
  accepted: HypothesisVerdict[];
  familyBest: Record<HypothesisFamily, HypothesisVerdict | null>;
  tauRange: [number, number];
  revStartRange: [number, number] | null;
  revEndRange: [number, number] | null;
  conductanceRange: [number, number];
  best: HypothesisVerdict;
  placementAdequate: boolean;
  missingKey: string[];
  jointStatement: string[];
}
