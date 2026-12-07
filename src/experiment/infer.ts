import { simulate } from './engine';
import {
  TRUTH_PARAMS, SITE_MAP, EDGE_MAP, edgeLengthM,
} from './network';
import type {
  DiscriminationReport, HypothesisFamily, HypothesisVerdict, InferenceReport,
  PlacementChannels, ReversePrediction, RunResult, SimParams,
} from './types';

/** 反向脉冲的“世界记录”参数：B→A 干净脉冲，环路阀保持常态循环（不重演正向的一次性倒流事件） */
export const REVERSE_TRUTH_PARAMS: SimParams = { ...TRUTH_PARAMS, reversal: null };

const TEMP_SCALE = 6; // °C 归一化尺度
const DYE_SCALE = 200; // mg/L 归一化尺度
const ARR_WEIGHT = 0.6;
const ARR_SCALE = 25; // min

function rmseNorm(target: number[], cand: number[], scale: number): number {
  const n = Math.min(target.length, cand.length);
  let s = 0;
  for (let i = 0; i < n; i++) {
    const d = (target[i] - cand[i]) / scale;
    s += d * d;
  }
  return Math.sqrt(s / n);
}

function arrivalPenalty(target: RunResult, cand: RunResult, siteId: string): number {
  const tf = target.features[siteId]?.tOnset ?? null;
  const cf = cand.features[siteId]?.tOnset ?? null;
  if (tf === null && cf === null) return 0;
  if (tf === null || cf === null) return 20;
  return Math.abs(tf - cf);
}

export interface ScoreResult {
  score: number;
  rmse: number;
  arrivalErr: number;
}

export function scoreAgainst(target: RunResult, cand: RunResult, channels: PlacementChannels): ScoreResult {
  let rmseSum = 0;
  let rmseN = 0;
  let arrSum = 0;
  let arrN = 0;
  for (const id of channels.thermo) {
    const t = target.thermo[id];
    const c = cand.thermo[id];
    if (!t || !c) continue;
    rmseSum += rmseNorm(t, c, TEMP_SCALE);
    rmseN += 1;
    arrSum += arrivalPenalty(target, cand, id);
    arrN += 1;
  }
  for (const id of channels.port) {
    const t = target.port[id];
    const c = cand.port[id];
    if (!t || !c) continue;
    rmseSum += rmseNorm(t, c, DYE_SCALE);
    rmseN += 1;
    arrSum += arrivalPenalty(target, cand, id);
    arrN += 1;
  }
  const rmse = rmseN ? rmseSum / rmseN : 1;
  const arrivalErr = arrN ? arrSum / arrN : 0;
  return { score: rmse + ARR_WEIGHT * (arrivalErr / ARR_SCALE), rmse, arrivalErr };
}

interface CandidateSpec {
  id: string;
  name: string;
  family: HypothesisFamily;
  params: SimParams;
  reason: string;
}

function buildCandidateSpecs(): CandidateSpec[] {
  const specs: CandidateSpec[] = [];
  // 家族 A：临时倒流窗口 + M 节停留（联合解释）
  for (const start of [18, 22, 26, 30]) {
    for (const end of [88, 96, 104]) {
      if (end - start < 50) continue;
      for (const tauM of [10, 16, 22, 28, 34]) {
        specs.push({
          id: `bf-${start}-${end}-${tauM}`,
          name: `倒流 ${start}–${end} min + M 停留 ${tauM} min`,
          family: 'backflow',
          params: {
            ...TRUTH_PARAMS,
            tauM,
            umConductance: 1,
            reversal: { edgeId: 'eU3M', start, end, force: TRUTH_PARAMS.reversal!.force },
          },
          reason: '短程 U3–M 在染料过境窗口内临时倒流，迫使染料走南环长径，并由 M 节停留展宽',
        });
      }
    }
  }
  // 家族 B：静态“长管路/低导水”解释（无倒流）
  for (const um of [0.08, 0.15, 0.25]) {
    for (const tauM of [2, 6, 12]) {
      specs.push({
        id: `lp-${um}-${tauM}`,
        name: `U3–M 低导水 ×${um} + M 停留 ${tauM} min`,
        family: 'longpath',
        params: { ...TRUTH_PARAMS, tauM, umConductance: um, reversal: null },
        reason: '把 M 晚到归因于 U3–M 段本身导水弱/等效管道长，方向无关的静态延迟',
      });
    }
  }
  // 家族 C：仅节点停留（短程通畅，靠 M 大停留延迟）
  for (const tauM of [30, 45, 60]) {
    specs.push({
      id: `rs-${tauM}`,
      name: `仅 M 节大停留 ${tauM} min`,
      family: 'residence',
      params: { ...TRUTH_PARAMS, tauM, umConductance: 1, reversal: null },
      reason: '不设倒流、不改导水，仅用 M 节超长混合停留解释晚到',
    });
  }
  return specs;
}

export const KEY_REQUIRED_THERMO = ['tS'];
export const KEY_REQUIRED_PORT = ['pU3', 'pM'];

export function buildInference(forward: RunResult, channels: PlacementChannels): InferenceReport {
  const specs = buildCandidateSpecs();
  const candidates: HypothesisVerdict[] = specs.map((spec) => {
    const cand = simulate(spec.params, 'forward');
    const s = scoreAgainst(forward, cand, channels);
    return {
      id: spec.id,
      name: spec.name,
      family: spec.family,
      params: spec.params,
      forwardScore: s.score,
      forwardRMSE: s.rmse,
      forwardArrivalErr: s.arrivalErr,
      accepted: false,
      reason: spec.reason,
    };
  });
  candidates.sort((a, b) => a.forwardScore - b.forwardScore);
  const best = candidates[0];
  const tol = Math.max(0.05, best.forwardScore * 1.7);
  for (const c of candidates) c.accepted = c.forwardScore <= tol;
  const accepted = candidates.filter((c) => c.accepted);

  const familyBest: Record<HypothesisFamily, HypothesisVerdict | null> = {
    backflow: null,
    longpath: null,
    residence: null,
  };
  for (const c of candidates) {
    if (!familyBest[c.family] || c.forwardScore < familyBest[c.family]!.forwardScore) familyBest[c.family] = c;
  }

  const bfAccepted = accepted.filter((c) => c.family === 'backflow');
  const tauVals = (bfAccepted.length ? bfAccepted : familyBest.backflow ? [familyBest.backflow!] : []).map((c) => c.params.tauM);
  const starts = bfAccepted.map((c) => c.params.reversal?.start ?? 0);
  const ends = bfAccepted.map((c) => c.params.reversal?.end ?? 0);
  const tauRange: [number, number] = tauVals.length ? [Math.min(...tauVals), Math.max(...tauVals)] : [TRUTH_PARAMS.tauM, TRUTH_PARAMS.tauM];
  const revStartRange: [number, number] | null = starts.length ? [Math.min(...starts), Math.max(...starts)] : null;
  const revEndRange: [number, number] | null = ends.length ? [Math.min(...ends), Math.max(...ends)] : null;
  const lpAccepted = accepted.filter((c) => c.family === 'longpath');
  const umVals = lpAccepted.map((c) => c.params.umConductance);
  const conductanceRange: [number, number] = umVals.length ? [Math.min(...umVals), Math.max(...umVals)] : [1, 1];

  const missingKey: string[] = [];
  for (const id of KEY_REQUIRED_THERMO) if (!channels.thermo.includes(id)) missingKey.push(SITE_MAP[id]?.label ?? id);
  for (const id of KEY_REQUIRED_PORT) if (!channels.port.includes(id)) missingKey.push(SITE_MAP[id]?.label ?? id);
  const placementAdequate = missingKey.length === 0;

  const f = forward.features;
  const pU3 = f['pU3'];
  const pM = f['pM'];
  const tS = f['tS'];
  const umEdge = EDGE_MAP['eU3M'];
  const umLen = edgeLengthM(umEdge);
  const umFlow = forward.flowMinMax.find((x) => x.edgeId === 'eU3M');
  const revQMin = umFlow?.qMin ?? 0;
  const revQMax = umFlow?.qMax ?? 0;

  const jointStatement: string[] = [];
  jointStatement.push(
    `正向脉冲自 A 端注入：北脊主干（A–U1–U2–U3）管径粗、流速高，样-2 U3 口在 ${pU3?.tOnset ?? '—'} min 即检出染料（峰值 ${pU3?.tPeak ?? '—'} min），说明暖水/染料沿北脊的真实运输很快。`,
  );
  jointStatement.push(
    `运输记录的有符号流量显示，${umEdge.label}（几何长度仅 ${umLen.toFixed(1)} m，是环网最短程之一）在倒流窗口内流量由正转负（全程区间 ${revQMin.toFixed(2)} ~ ${revQMax.toFixed(2)} L/min），窗口约 ${TRUTH_PARAMS.reversal!.start}–${TRUTH_PARAMS.reversal!.end} min；这与泵/阀记录一致，是“水在环路里暂时倒流”的直接证据。`,
  );
  jointStatement.push(
    `热观测的先后悖论：${tS?.label ?? '温-2 土点 S-α'} 在 ${tS?.tOnset ?? '—'} min 起温、峰值 ${tS?.peak.toFixed(1) ?? '—'}°C（约 ${tS?.tPeak ?? '—'} min），早于 M 中节探头（全程未越过 +1°C 起温线，峰值仅 ${(f['tM']?.peak ?? 18).toFixed(1)}°C）。但 S-α 是不接管网的纯土壤点，距 U2–U3 北脊管壁约 2.7 m，其升温来自管壁→土壤的热扩散，不是暖水经管路抵达该点——该扩散捷径不得计入供粮路径。`,
  );
  jointStatement.push(
    `染料的晚到悖论：样-3 M 中节口起检于 ${pM?.tOnset ?? '—'} min、峰值迟至 ${pM?.tPeak ?? '—'} min（${pM?.peak.toFixed(0) ?? '—'} mg/L），显著晚于 U3 口。M 与 U3 之间的 U3–M 管段反而最短，故“晚到=管路更长”不成立；联合可行解释是：倒流窗口关闭了 U3→M 的短程入口，染料改走南环长径（A–D1–D2–D3–M），叠加 M 节混合停留。`,
  );
  jointStatement.push(
    `联合反演可行域（与当前布点的全部曲线吻合）：M 节名义停留 τ_M ∈ [${tauRange[0]}, ${tauRange[1]}] min；倒流窗口起点 ∈ [${revStartRange?.[0] ?? '—'}, ${revStartRange?.[1] ?? '—'}] min、终点 ∈ [${revEndRange?.[0] ?? '—'}, ${revEndRange?.[1] ?? '—'}] min。静态低导水（U3–M 导水倍率 ${conductanceRange[0]}–${conductanceRange[1]}）不是必要条件。`,
  );
  if (!placementAdequate) {
    jointStatement.push(`⚠ 当前布点缺少关键通道（${missingKey.join('、')}），可行域会放宽甚至不可判别；建议使用“推荐布点”后再下结论。`);
  }

  return {
    forward,
    channels,
    candidates,
    accepted,
    familyBest,
    tauRange,
    revStartRange,
    revEndRange,
    conductanceRange,
    best,
    placementAdequate,
    missingKey,
    jointStatement,
  };
}

/** 安排反向脉冲后的双脉冲判别：每个家族最佳候选在“干净反向协议”下的预测 vs 反向实测记录 */
export function buildDiscrimination(
  report: InferenceReport,
  reverseTarget: RunResult,
  channels: PlacementChannels,
): DiscriminationReport {
  const rows: HypothesisVerdict[] = (Object.keys(report.familyBest) as HypothesisFamily[])
    .map((fam) => report.familyBest[fam])
    .filter((c): c is HypothesisVerdict => !!c)
    .map((c) => {
      // 反向实验：B→A 注入；环路阀恢复常态循环，不重演正向的一次性倒流事件。
      const revParams: SimParams = { ...c.params, reversal: null };
      const cand = simulate(revParams, 'reverse');
      const s = scoreAgainst(reverseTarget, cand, channels);
      const fM = cand.features['pM'];
      const fTS = cand.features['tS'];
      const pred: ReversePrediction = {
        score: s.score,
        rmse: s.rmse,
        mOnset: fM?.tOnset ?? null,
        mPeak: fM?.tPeak ?? null,
        mPeakValue: fM?.peak ?? 0,
        tSOnset: fTS?.tOnset ?? null,
        accepted: false,
      };
      return { ...c, reverse: pred };
    });

  const bestRev = Math.min(...rows.map((r) => r.reverse!.score));
  const tol = Math.max(0.03, bestRev * 1.7);
  for (const r of rows) r.reverse!.accepted = r.reverse!.score <= tol;

  const survivor = rows.filter((r) => r.accepted && r.reverse!.accepted).sort((a, b) => a.reverse!.score - b.reverse!.score)[0] ?? null;
  const survivorFamily = survivor?.family ?? null;
  const obsM = reverseTarget.features['pM'] ?? null;
  const obsTS = reverseTarget.features['tS'] ?? null;

  // 用全部正向可行的倒流候选在反向干净协议下做联合拟合，收窄 M 停留范围
  const bfAccepted = report.accepted.filter((c) => c.family === 'backflow');
  const jointScored = bfAccepted.map((c) => {
    const rc = simulate({ ...c.params, reversal: null }, 'reverse');
    const rs = scoreAgainst(reverseTarget, rc, channels);
    return { c, revScore: rs.score, joint: c.forwardScore + rs.score };
  });
  let jointTauRange: [number, number] | null = null;
  let jointBestName: string | null = null;
  if (jointScored.length) {
    jointScored.sort((a, b) => a.joint - b.joint);
    jointBestName = jointScored[0].c.name;
    const jTol = jointScored[0].joint + 0.08;
    const core = jointScored.filter((x) => x.joint <= jTol);
    const taus = core.map((x) => x.c.params.tauM);
    jointTauRange = [Math.min(...taus), Math.max(...taus)];
  }

  const summary: string[] = [];
  summary.push(
    `反向脉冲（B→A，同一布点、环路常态）实测：M 中节口起检 ${obsM?.tOnset ?? '—'} min、峰值 ${obsM?.tPeak ?? '—'} min（${obsM?.peak.toFixed(0) ?? '—'} mg/L），较正向（峰值 ${report.forward.features['pM']?.tPeak ?? '—'} min）明显提前且峰形更尖；B 侧 U4 土温探头 ${obsTS ? `在 ${obsTS.tOnset ?? '—'} min 率先起温` : '响应减弱'}，热扩散捷径随注入端换到 B 侧。`,
  );
  const bf = rows.find((r) => r.family === 'backflow');
  const lp = rows.find((r) => r.family === 'longpath');
  const rs = rows.find((r) => r.family === 'residence');
  if (bf?.reverse) {
    summary.push(
      `“倒流+停留”解释在反向的预测：M 峰值 ${bf.reverse.mPeak ?? '—'} min、反向拟合评分 ${bf.reverse.score.toFixed(3)}——与实测 ${obsM?.tPeak ?? '—'} min 一致，因为干净反向运行中循环泵经 U3→M 短程把染料快速送入 M。`,
    );
  }
  if (lp?.reverse) {
    summary.push(
      `“静态长管路/低导水”解释在反向仍预测 M 晚到（峰值 ${lp.reverse.mPeak ?? '—'} min，评分 ${lp.reverse.score.toFixed(3)}）：方向反转不会改变静态管阻，与反向实测的早峰矛盾，被排除。`,
    );
  }
  if (rs?.reverse) {
    summary.push(
      `“仅大停留”解释在反向预测 M 峰值 ${rs.reverse.mPeak ?? '—'} min（评分 ${rs.reverse.score.toFixed(3)}）：停留是方向无关的，无法同时匹配正向晚峰与反向早峰，仅能部分解释展宽。`,
    );
  }
  summary.push(
    survivorFamily === 'backflow'
      ? `判别结论：只有“环路临时倒流（窗口范围）+ M 节停留”的流向-停留组合能同时解释正向与反向两轮观测；两轮联合反演把 M 停留收窄到 τ_M ∈ [${jointTauRange?.[0] ?? '—'}, ${jointTauRange?.[1] ?? '—'}] min（联合最佳：${jointBestName ?? '—'}）。热扩散捷径始终单列，不计入供粮路径。`
      : '判别结论：当前布点下各候选的反向区分度不足，建议补布 pM 或 tS 通道后重跑。',
  );

  return { rows, survivorFamily, observedReverseM: obsM, observedReverseTS: obsTS, jointTauRange, jointBestName, summary };
}
