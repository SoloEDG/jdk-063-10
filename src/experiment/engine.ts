import {
  EDGES, EDGE_MAP, NODES, NODE_MAP, PULSE, SITES, edgeLengthM,
} from './network';
import type {
  Direction, PulseConfig, RunResult, SimParams, SiteFeature,
} from './types';

// ---------- 数值常数 ----------
const K_CELLS = 4; // 每条管段离散 cell 数
const RHO_CP = 4.18; // kJ/(L·°C)，水的体积热容
const FLOW_CAL = 9.0e6; // 归一化水头 -> L/min 的标定系数
const CIRC_HEAD = 0.9; // 环路循环泵压头：常态维持强 U3->M 环流（方向独立于注入端）
const SENSOR_TAU = 2.0; // 温度计探头惯性 min
const SINK_VOL = 60; // 汇端集流室体积 L（B 或 A，视方向而定）
const THERMO_LOD = 1.0; // °C 起温阈值（相对背景）
const DYE_LOD = 0.02; // 相对 c0 的起检比例

// ---------- 土壤热扩散降阶模型（由液体热场驱动的探头响应） ----------
const SOIL_SIGMA = 4.0; // 管壁-探头近邻核尺度 m
const SOIL_TAU = 6.0; // 土壤自身热惯性 min
const SOIL_GAIN = 0.9; // 探头处对邻近管段水温异常的表达比例
const DIFF_DELAY0 = 4; // 管壁接触+土壤的基础滞后 min
const DIFF_DELAY_K = 0.35; // 扩散滞后系数（min / m²，τ∝d²）
const SOIL_CAP = 40; // 单个探头所代表土壤的等效热容 L·°C

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

function windowEnv(t: number, start: number, end: number, ramp = 2): number {
  if (t < start || t > end) return 0;
  return clamp(Math.min((t - start) / ramp, (end - t) / ramp, 1), 0, 1);
}
function pulseEnv(t: number, dur: number): number {
  if (t < dur) return 1;
  return clamp(1 - (t - dur) / 2, 0, 1);
}

interface FaceFluxes {
  f0: number; // 染料 a 端端面通量（沿 a->b 正方向，mg/min）
  fK: number; // 染料 b 端端面通量
  faces: number[]; // 染料内部面总通量（含弥散），长度 K-1
  f0t: number; // 热 a 端端面通量（°C·L/min）
  fKt: number; // 热 b 端端面通量
  facesT: number[]; // 热内部面总通量
}

interface EdgeInfo {
  e: (typeof EDGES)[number];
  L: number;
  area: number;
  volL: number;
  dx: number;
  cellVol: number;
  siteDists: { siteId: string; dM: number }[];
}

/**
 * 网络模拟：同一套管网，分别跑正向（A 注入）/反向（B 注入）。
 * 染料与液体热共用保守的有限体积对流-弥散格式；
 * 液体热经管壁损失进入土壤通道，土温探头曲线由近邻扩散降阶模型后处理生成，
 * 从而把“液体携热（运输）”与“土壤热扩散（捷径）”两条通道分开。
 */
export function simulate(
  params: SimParams,
  direction: Direction = 'forward',
  pulse: PulseConfig = PULSE,
): RunResult {
  const tMax = pulse.tMax;
  const dt = pulse.dt;
  const SUBSTEPS = Math.round(1 / dt);

  const sourceId = direction === 'forward' ? 'A' : 'B';
  const sinkId = direction === 'forward' ? 'B' : 'A';

  // ---------- 几何/物理量 ----------
  const edgeInfo: EdgeInfo[] = EDGES.map((e) => {
    const L = edgeLengthM(e);
    const area = (Math.PI * e.d * e.d) / 4;
    const volL = area * L * 1000;
    const dx = L / K_CELLS;
    const cellVol = volL / K_CELLS;
    const siteDists = SITES.filter((s) => s.kind === 'thermo').map((s) => {
      const a = NODE_MAP[e.a];
      const b = NODE_MAP[e.b];
      const vx = b.x - a.x;
      const vy = b.y - a.y;
      const len2 = vx * vx + vy * vy;
      const u = clamp(((s.x - a.x) * vx + (s.y - a.y) * vy) / len2, 0, 1);
      const cx = a.x + u * vx;
      const cy = a.y + u * vy;
      return { siteId: s.id, dM: Math.hypot(s.x - cx, s.y - cy) / 20 };
    });
    return { e, L, area, volL, dx, cellVol, siteDists };
  });

  const thermoSites = SITES.filter((s) => s.kind === 'thermo');
  const portSites = SITES.filter((s) => s.kind === 'port');

  // ---------- 参考流场 -> 节点混合室体积（停留时间参数化） ----------
  const refQ = solveFlows(0, params, direction, pulse, true);
  const qRef: Record<string, number> = {};
  for (const n of NODES) {
    let out = 0;
    for (const e of EDGES) {
      const q = refQ[e.id] ?? 0;
      const leaves = e.a === n.id ? q > 0 : e.b === n.id ? q < 0 : false;
      if (leaves) out += Math.abs(q);
    }
    qRef[n.id] = out;
  }
  const tauOf = (id: string) => (id === 'M' ? params.tauM : params.tauOther);
  const nodeVol: Record<string, number> = {};
  for (const n of NODES) {
    if (n.id === sinkId) nodeVol[n.id] = SINK_VOL;
    else if (n.id === sourceId) nodeVol[n.id] = Math.max(6, tauOf(n.id) * Math.max(2, qRef[n.id]));
    else nodeVol[n.id] = Math.max(4, tauOf(n.id) * Math.max(1.5, qRef[n.id]));
  }

  // ---------- 状态 ----------
  const cCells: Record<string, number[]> = {};
  const tCells: Record<string, number[]> = {};
  for (const info of edgeInfo) {
    cCells[info.e.id] = new Array(K_CELLS).fill(0);
    tCells[info.e.id] = new Array(K_CELLS).fill(0);
  }
  const nodeC: Record<string, number> = {};
  const nodeT: Record<string, number> = {};
  for (const n of NODES) {
    nodeC[n.id] = 0;
    nodeT[n.id] = 0;
  }

  // ---------- 采样序列（分钟分辨率） ----------
  const tArr: number[] = [0];
  const thermoSeries: Record<string, number[]> = {};
  const soilSeries: Record<string, number[]> = {};
  const portSeries: Record<string, number[]> = {};
  for (const s of thermoSites) {
    thermoSeries[s.id] = [];
    soilSeries[s.id] = [];
  }
  for (const s of portSites) portSeries[s.id] = [0];
  const edgeQSeries: Record<string, number[]> = {};
  const edgeCCellsSeries: Record<string, number[][]> = {};
  const edgeTCellsSeries: Record<string, number[][]> = {};
  const nodeCSeries: Record<string, number[]> = {};
  const nodeTSeries: Record<string, number[]> = {};
  for (const e of EDGES) {
    edgeQSeries[e.id] = [refQ[e.id] ?? 0];
    edgeCCellsSeries[e.id] = [cCells[e.id].slice()];
    edgeTCellsSeries[e.id] = [tCells[e.id].slice()];
  }
  for (const n of NODES) {
    nodeCSeries[n.id] = [0];
    nodeTSeries[n.id] = [pulse.baseTemp];
  }

  let injectedMass = 0;
  let recoveredMass = 0;
  let injectedHeatProxy = 0;
  let recoveredHeatProxy = 0;
  let wallHeatProxy = 0;
  const ledger = {
    t: [0],
    injectedMass: [0],
    recoveredMass: [0],
    storedMass: [0],
    injectedHeat: [0],
    liquidHeat: [0],
    wallHeat: [0],
    soilHeat: [0],
    ambientHeat: [0],
    recoveredHeat: [0],
  };

  const events: RunResult['events'] = [
    {
      t: 0,
      text: `${direction === 'forward' ? 'A 端' : 'B 端'}注入 ${pulse.hotTemp}°C 暖水脉冲，染色养分浓度 ${pulse.c0} mg/L，持续 ${pulse.duration} min（热量与染料同脉冲标记）`,
      kind: 'pulse',
    },
  ];
  if (params.reversal) {
    events.push({
      t: params.reversal.start,
      text: `环路阀动作：${EDGE_MAP[params.reversal.edgeId].label} 段出现临时倒流（窗口 ${params.reversal.start}–${params.reversal.end} min）`,
      kind: 'flow',
    });
  }

  const reversalActiveSeries: boolean[] = [false];
  const dyeCrossed = new Set<string>();
  let qNow: Record<string, number> = refQ;

  const computeStoredMass = () => {
    let m = 0;
    for (const n of NODES) if (n.id !== sourceId) m += nodeC[n.id] * nodeVol[n.id];
    for (const info of edgeInfo) for (let i = 0; i < K_CELLS; i++) m += cCells[info.e.id][i] * info.cellVol;
    return m;
  };
  const computeLiquidHeat = () => {
    let h = 0;
    for (const n of NODES) if (n.id !== sourceId) h += nodeT[n.id] * nodeVol[n.id];
    for (const info of edgeInfo) for (let i = 0; i < K_CELLS; i++) h += tCells[info.e.id][i] * info.cellVol;
    return h;
  };

  const snapshot = (minute: number) => {
    tArr.push(minute);
    for (const s of portSites) {
      const nid = s.nodeId!;
      portSeries[s.id].push(s.nodeId === sourceId ? pulse.c0 * pulseEnv(minute, pulse.duration) : nodeC[nid]);
    }
    for (const e of EDGES) {
      edgeQSeries[e.id].push(qNow[e.id]);
      edgeCCellsSeries[e.id].push(cCells[e.id].slice());
      edgeTCellsSeries[e.id].push(tCells[e.id].slice());
    }
    for (const n of NODES) {
      nodeCSeries[n.id].push(nodeC[n.id]);
      nodeTSeries[n.id].push(pulse.baseTemp + nodeT[n.id]);
    }
    const storedAll = computeStoredMass();
    const sinkMass = nodeC[sinkId] * nodeVol[sinkId];
    const liquidAll = computeLiquidHeat();
    const sinkHeat = nodeT[sinkId] * nodeVol[sinkId];
    ledger.t.push(minute);
    ledger.injectedMass.push(injectedMass);
    ledger.recoveredMass.push(recoveredMass);
    ledger.storedMass.push(storedAll - sinkMass);
    ledger.injectedHeat.push(injectedHeatProxy * RHO_CP);
    ledger.recoveredHeat.push(recoveredHeatProxy * RHO_CP);
    ledger.liquidHeat.push((liquidAll - sinkHeat) * RHO_CP);
    ledger.wallHeat.push(wallHeatProxy * RHO_CP);
    ledger.soilHeat.push(0); // 土壤通道后处理回填
    ledger.ambientHeat.push(0);
    reversalActiveSeries.push(
      params.reversal ? windowEnv(minute, params.reversal.start, params.reversal.end) > 0.5 : false,
    );
    for (const s of portSites) {
      if (!dyeCrossed.has(s.id) && portSeries[s.id][portSeries[s.id].length - 1] >= pulse.c0 * DYE_LOD) {
        dyeCrossed.add(s.id);
        events.push({ t: minute, text: `${s.label} 检出染料（≥${pulse.c0 * DYE_LOD} mg/L）`, kind: 'sample' });
      }
    }
  };

  // ---------- 时间推进（输运核心） ----------
  for (let minute = 0; minute < tMax; minute++) {
    qNow = solveFlows(minute, params, direction, pulse, false);
    const srcEnv = pulseEnv(minute, pulse.duration);
    const srcC = pulse.c0 * srcEnv;
    const srcTheta = (pulse.hotTemp - pulse.baseTemp) * srcEnv;

    for (let sub = 0; sub < SUBSTEPS; sub++) {
      nodeC[sourceId] = srcC;
      nodeT[sourceId] = srcTheta;

      const fluxCache: Record<string, FaceFluxes> = {};
      for (const info of edgeInfo) {
        const e = info.e;
        const q = qNow[e.id] ?? 0;
        const c = cCells[e.id];
        const th = tCells[e.id];
        const ca = nodeC[e.a];
        const cb = nodeC[e.b];
        const ta = nodeT[e.a];
        const tb = nodeT[e.b];
        const advFace = (leftVal: number, rightVal: number, qq: number) => (qq >= 0 ? qq * leftVal : qq * rightVal);

        const f0c = advFace(ca, c[0], q);
        const fKc = advFace(c[K_CELLS - 1], cb, q);
        const facesC: number[] = [];
        for (let f = 1; f < K_CELLS; f++) {
          const adv = advFace(c[f - 1], c[f], q);
          const disp = params.dyeDispersion * info.area * 1000 * ((c[f - 1] - c[f]) / info.dx);
          facesC.push(adv + disp);
        }
        const f0t = advFace(ta, th[0], q);
        const fKt = advFace(th[K_CELLS - 1], tb, q);
        const facesT: number[] = [];
        for (let f = 1; f < K_CELLS; f++) {
          const adv = advFace(th[f - 1], th[f], q);
          const disp = params.heatDispersion * info.area * 1000 * ((th[f - 1] - th[f]) / info.dx);
          facesT.push(adv + disp);
        }
        fluxCache[e.id] = { f0: f0c, fK: fKc, faces: facesC, f0t, fKt, facesT };

        if (e.a === sourceId) {
          if (f0c > 0) injectedMass += dt * f0c;
          if (f0t > 0) injectedHeatProxy += dt * f0t;
        } else if (e.b === sourceId) {
          if (-fKc > 0) injectedMass += dt * -fKc;
          if (-fKt > 0) injectedHeatProxy += dt * -fKt;
        }

        // 管壁向土壤的热损失（液体侧汇项；累计即“管壁传热量”）
        const kw = params.wallKw;
        let wallRate = 0;
        for (let i = 0; i < K_CELLS; i++) {
          const ex = kw * th[i];
          th[i] -= dt * ex;
          wallRate += info.cellVol * ex;
        }
        wallHeatProxy += dt * wallRate;
      }

      for (const info of edgeInfo) {
        const e = info.e.id;
        const fc = fluxCache[e];
        for (let i = 0; i < K_CELLS; i++) {
          const leftC = i === 0 ? fc.f0 : fc.faces[i - 1];
          const rightC = i === K_CELLS - 1 ? fc.fK : fc.faces[i];
          cCells[e][i] = Math.max(0, cCells[e][i] + (dt * (leftC - rightC)) / info.cellVol);
          const leftT = i === 0 ? fc.f0t : fc.facesT[i - 1];
          const rightT = i === K_CELLS - 1 ? fc.fKt : fc.facesT[i];
          tCells[e][i] += (dt * (leftT - rightT)) / info.cellVol;
        }
      }

      const nodeRateC: Record<string, number> = {};
      const nodeRateT: Record<string, number> = {};
      for (const n of NODES) {
        nodeRateC[n.id] = 0;
        nodeRateT[n.id] = 0;
      }
      for (const info of edgeInfo) {
        const e = info.e.id;
        const fc = fluxCache[e];
        nodeRateC[info.e.a] += -fc.f0;
        nodeRateC[info.e.b] += fc.fK;
        nodeRateT[info.e.a] += -fc.f0t;
        nodeRateT[info.e.b] += fc.fKt;
      }
      // 汇端流通集流罐：等流量排水口
      let qSinkOut = 0;
      for (const e of EDGES) {
        const q = qNow[e.id] ?? 0;
        if (e.b === sinkId && q > 0) qSinkOut += q;
        if (e.a === sinkId && q < 0) qSinkOut += -q;
      }
      if (qSinkOut > 0) {
        nodeRateC[sinkId] -= qSinkOut * nodeC[sinkId];
        nodeRateT[sinkId] -= qSinkOut * nodeT[sinkId];
        recoveredMass += dt * qSinkOut * nodeC[sinkId];
        recoveredHeatProxy += dt * qSinkOut * nodeT[sinkId];
      }
      for (const n of NODES) {
        if (n.id === sourceId) continue;
        nodeC[n.id] = Math.max(0, nodeC[n.id] + (dt * nodeRateC[n.id]) / nodeVol[n.id]);
        nodeT[n.id] += (dt * nodeRateT[n.id]) / nodeVol[n.id];
      }
    }

    snapshot(minute + 1);
    if (params.reversal && minute === params.reversal.end) {
      events.push({ t: params.reversal.end, text: '环路阀复位，U3–M 段恢复 U3→M 正向流动', kind: 'flow' });
    }
  }

  // ---------- 土壤热扩散通道后处理 ----------
  // 由各管段逐分钟液体热异常场，经近邻核 + 扩散滞后 + 土壤惯性，生成土温探头读数。
  // 该通道是独立的“土壤热量”观测模型；液体侧热预算仍严格闭合（见 heatBalance.residualPct）。
  const soilInventorySeries: number[] = [];
  for (const s of thermoSites) {
    // 每个探头对各边的近邻权重与扩散滞后
    const weights = edgeInfo.map((info) => {
      const sd = info.siteDists.find((x) => x.siteId === s.id)!;
      const k = Math.exp(-(sd.dM * sd.dM) / (2 * SOIL_SIGMA * SOIL_SIGMA));
      const delay = DIFF_DELAY0 + DIFF_DELAY_K * sd.dM * sd.dM;
      return { eid: info.e.id, k, delay };
    });
    const kSum = weights.reduce((a, w) => a + w.k, 0) || 1;
    let phi = 0; // 土壤异常 °C
    let readTheta = 0; // 探头读数异常（含传感器惯性）
    const phiSeries: number[] = [];
    const readSeries: number[] = [];
    for (let m = 0; m <= tMax; m++) {
      let drive = 0;
      for (const w of weights) {
        const delayed = Math.max(0, m - Math.round(w.delay));
        const cellsT = edgeTCellsSeries[w.eid][delayed];
        const thetaBar = cellsT.reduce((a, v) => a + v, 0) / K_CELLS;
        drive += (w.k / kSum) * thetaBar;
      }
      drive *= SOIL_GAIN * params.soilGain;
      phi += (drive - phi) / SOIL_TAU; // 分钟级一阶低通
      readTheta += (phi - readTheta) / SENSOR_TAU;
      phiSeries.push(pulse.baseTemp + phi);
      readSeries.push(pulse.baseTemp + readTheta);
    }
    soilSeries[s.id] = phiSeries;
    thermoSeries[s.id] = readSeries;
  }
  for (let m = 0; m <= tMax; m++) {
    let inv = 0;
    for (const s of thermoSites) inv += SOIL_CAP * (soilSeries[s.id][m] - pulse.baseTemp);
    soilInventorySeries.push(inv * RHO_CP); // 仪器覆盖土壤的储热 kJ
  }
  ledger.soilHeat = soilInventorySeries;
  // ledger.ambientHeat 保持为 0：土壤通道为降阶观测模型，不参与液体侧闭合

  // ---------- 特征提取 ----------
  const features: Record<string, SiteFeature> = {};
  for (const s of thermoSites) {
    const y = thermoSeries[s.id];
    let tOnset: number | null = null;
    let tPeak = 0;
    let peak = y[0];
    for (let i = 0; i < y.length; i++) {
      if (tOnset === null && y[i] >= pulse.baseTemp + THERMO_LOD) tOnset = tArr[i];
      if (y[i] > peak) {
        peak = y[i];
        tPeak = tArr[i];
      }
    }
    features[s.id] = { siteId: s.id, kind: 'thermo', label: s.label, tOnset, tPeak, peak, valueAtEnd: y[y.length - 1] };
    if (tOnset !== null) {
      events.push({ t: tOnset, text: `${s.label} 起温（≥${pulse.baseTemp + THERMO_LOD}°C）`, kind: 'sample' });
    }
  }
  for (const s of portSites) {
    const y = portSeries[s.id];
    let tOnset: number | null = null;
    let tPeak = 0;
    let peak = y[0];
    for (let i = 0; i < y.length; i++) {
      if (tOnset === null && y[i] >= pulse.c0 * DYE_LOD) tOnset = tArr[i];
      if (y[i] > peak) {
        peak = y[i];
        tPeak = tArr[i];
      }
    }
    features[s.id] = { siteId: s.id, kind: 'port', label: s.label, tOnset, tPeak, peak, valueAtEnd: y[y.length - 1] };
  }
  events.sort((a, b) => a.t - b.t);

  // ---------- 台账闭合核对 ----------
  const storedAllEnd = computeStoredMass();
  const sinkMassEnd = nodeC[sinkId] * nodeVol[sinkId];
  const networkStoredEnd = storedAllEnd - sinkMassEnd;
  const totalStoredEnd = networkStoredEnd + sinkMassEnd;
  const massResidual = injectedMass - recoveredMass - totalStoredEnd;

  const liquidAllEnd = computeLiquidHeat();
  const sinkHeatEnd = nodeT[sinkId] * nodeVol[sinkId];
  // 水侧热预算闭合：注入 = 管网液体现存 + 集流室现存 + 排水回收 + 管壁损失
  const heatWaterResidual = injectedHeatProxy - liquidAllEnd - recoveredHeatProxy - wallHeatProxy;

  const flowMinMax = EDGES.map((e) => {
    const qs = edgeQSeries[e.id];
    return { edgeId: e.id, qMin: Math.min(...qs), qMax: Math.max(...qs) };
  });

  events.push({
    t: tMax,
    text: `记录结束：${sinkId} 端排水口累计回收染料 ${(recoveredMass / 1000).toFixed(1)} g，系统内存留 ${(totalStoredEnd / 1000).toFixed(1)} g；养分质量闭合偏差 ${((Math.abs(massResidual) / Math.max(1, injectedMass)) * 100).toFixed(3)}%`,
    kind: 'balance',
  });

  return {
    direction,
    params,
    pulse,
    t: tArr,
    thermo: thermoSeries,
    soil: soilSeries,
    port: portSeries,
    edgeQ: edgeQSeries,
    edgeCellsC: edgeCCellsSeries,
    edgeCellsT: edgeTCellsSeries,
    nodeC: nodeCSeries,
    nodeT: nodeTSeries,
    ledger: { ...ledger },
    features,
    reversalActive: reversalActiveSeries,
    events,
    massBalance: {
      injected: injectedMass,
      recovered: recoveredMass,
      stored: totalStoredEnd,
      residualPct: (Math.abs(massResidual) / Math.max(1, injectedMass)) * 100,
    },
    heatBalance: {
      injected: injectedHeatProxy * RHO_CP,
      liquidStored: (liquidAllEnd - sinkHeatEnd) * RHO_CP,
      wallTransferred: wallHeatProxy * RHO_CP,
      soilStored: soilInventorySeries[soilInventorySeries.length - 1] ?? 0,
      ambientLost: 0,
      residualPct: (Math.abs(heatWaterResidual) / Math.max(1, injectedHeatProxy)) * 100,
    },
    qRef,
    flowMinMax,
  };
}

/**
 * 线性管网流量求解：内部节点 Kirchhoff 方程 + 两端固定水头。
 * 返回各边有符号流量 L/min（沿 EDGES 定义方向）。
 */
export function solveFlows(
  t: number,
  params: SimParams,
  direction: Direction,
  pulse: PulseConfig,
  reference: boolean,
): Record<string, number> {
  const forward = direction === 'forward';
  const head: Record<string, number> = {
    A: forward ? 1 : 0,
    B: forward ? 0 : 1,
  };
  const bump = reference ? 0 : 0.15 * pulseEnv(t, pulse.duration);
  if (forward) head.A += bump;
  else head.B += bump;

  const internal = NODES.filter((n) => n.id !== 'A' && n.id !== 'B').map((n) => n.id);
  const idx: Record<string, number> = Object.fromEntries(internal.map((id, i) => [id, i]));
  const n = internal.length;
  const A: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
  const b: number[] = new Array(n).fill(0);

  for (const e of EDGES) {
    const L = edgeLengthM(e);
    let k = Math.pow(e.d, 4) / L;
    if (e.id === 'eU3M') k *= params.umConductance;
    // U3–M 段带环路循环泵：常态为正压头（U3->M）；正向脉冲的临时倒流事件
    // 在窗口内把泵压切换为强负（M->U3），形成可被运输记录读到的暂时倒流。
    let pump = e.id === 'eU3M' ? CIRC_HEAD : 0;
    if (params.reversal && e.id === params.reversal.edgeId && !reference) {
      const env = windowEnv(t, params.reversal.start, params.reversal.end);
      pump = CIRC_HEAD - (CIRC_HEAD + params.reversal.force) * env;
    }
    const addEdgeToRow = (rowNode: string, sign: number) => {
      const i = idx[rowNode];
      const terms: [string, number][] = [
        [e.a, k],
        [e.b, -k],
      ];
      for (const [nodeId, coef] of terms) {
        const val = sign * coef;
        if (nodeId === rowNode) A[i][i] += val;
        else if (nodeId === 'A' || nodeId === 'B') b[i] -= val * head[nodeId];
        else A[i][idx[nodeId]] += val;
      }
      b[i] -= sign * k * pump;
    };
    if (idx[e.a] !== undefined) addEdgeToRow(e.a, +1);
    if (idx[e.b] !== undefined) addEdgeToRow(e.b, -1);
  }

  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
    [A[col], A[piv]] = [A[piv], A[col]];
    [b[col], b[piv]] = [b[piv], b[col]];
    const pv = A[col][col] || 1e-12;
    for (let c = col; c < n; c++) A[col][c] /= pv;
    b[col] /= pv;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = A[r][col];
      if (Math.abs(factor) < 1e-15) continue;
      for (let c = col; c < n; c++) A[r][c] -= factor * A[col][c];
      b[r] -= factor * b[col];
    }
  }
  for (const id of internal) head[id] = b[idx[id]];

  const q: Record<string, number> = {};
  for (const e of EDGES) {
    const L = edgeLengthM(e);
    let k = Math.pow(e.d, 4) / L;
    if (e.id === 'eU3M') k *= params.umConductance;
    let pump = e.id === 'eU3M' ? CIRC_HEAD : 0;
    if (params.reversal && e.id === params.reversal.edgeId && !reference) {
      const env = windowEnv(t, params.reversal.start, params.reversal.end);
      pump = CIRC_HEAD - (CIRC_HEAD + params.reversal.force) * env;
    }
    q[e.id] = k * (head[e.a] - head[e.b] + pump) * FLOW_CAL;
  }
  return q;
}
