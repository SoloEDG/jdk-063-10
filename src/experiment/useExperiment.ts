import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { simulate } from './engine';
import { buildInference, buildDiscrimination, REVERSE_TRUTH_PARAMS } from './infer';
import {
  RECOMMENDED_PORT, RECOMMENDED_THERMO, SITE_MAP, THERMO_BUDGET, PORT_BUDGET, TRUTH_PARAMS,
} from './network';
import type {
  DiscriminationReport, InferenceReport, PlacementChannels, PlaceMode, RunResult,
} from './types';

export interface ActionLog {
  id: number;
  t: number;
  text: string;
  kind: 'action' | 'pulse' | 'flow' | 'sample' | 'balance';
}

export type Round = 'forward' | 'reverse';

export function useExperiment() {
  // 同一菌网的正向热标记实验记录（世界真值参数生成，所有通道完整计算，布点只决定观测哪些通道）
  const forward = useMemo<RunResult>(() => simulate(TRUTH_PARAMS, 'forward'), []);
  const [reverse, setReverse] = useState<RunResult | null>(null);
  const [reverseStatus, setReverseStatus] = useState<'idle' | 'running' | 'done'>('idle');
  const [round, setRound] = useState<Round>('forward');

  const [thermoIds, setThermoIds] = useState<string[]>([...RECOMMENDED_THERMO]);
  const [portIds, setPortIds] = useState<string[]>([...RECOMMENDED_PORT]);
  const [mode, setMode] = useState<PlaceMode>('inspect');
  const [selectedSite, setSelectedSite] = useState<string | null>('tS');

  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(true); // 载入后自动播放正向记录，可暂停/拖动
  const [speed, setSpeed] = useState(12); // 模拟分钟 / 真实秒（1×≈20 s 跑完 240 min）
  const [notice, setNotice] = useState('推荐布点已就位：4 支温度计 + 4 个取样口，可直接运行播放或调整布点。');
  const [actionLog, setActionLog] = useState<ActionLog[]>([
    { id: 0, t: 0, text: '实验台就绪：MYC-07 环网-丙，同一菌网等待正向脉冲记录核对。', kind: 'action' },
  ]);
  const logId = useRef(1);

  const channels: PlacementChannels = useMemo(
    () => ({ thermo: thermoIds, port: portIds }),
    [thermoIds, portIds],
  );

  const [report, setReport] = useState<InferenceReport | null>(null);
  useEffect(() => {
    let alive = true;
    const id = window.setTimeout(() => {
      const r = buildInference(forward, channels);
      if (alive) setReport(r);
    }, 80);
    return () => {
      alive = false;
      window.clearTimeout(id);
    };
  }, [forward, channels]);

  const [disc, setDisc] = useState<DiscriminationReport | null>(null);
  useEffect(() => {
    if (!report || !reverse) {
      setDisc(null);
      return;
    }
    let alive = true;
    const id = window.setTimeout(() => {
      const d = buildDiscrimination(report, reverse, channels);
      if (alive) setDisc(d);
    }, 80);
    return () => {
      alive = false;
      window.clearTimeout(id);
    };
  }, [report, reverse, channels]);

  // 播放时钟：100ms  tick 推进 speed*0.1 个模拟分钟
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setT((prev) => {
        const next = prev + speed * 0.1;
        if (next >= forward.pulse.tMax) {
          setPlaying(false);
          return forward.pulse.tMax;
        }
        return next;
      });
    }, 100);
    return () => window.clearInterval(id);
  }, [playing, speed, forward.pulse.tMax]);

  const activeRun: RunResult = round === 'reverse' && reverse ? reverse : forward;

  const pushLog = useCallback((text: string, kind: ActionLog['kind'] = 'action') => {
    setActionLog((prev) => [{ id: logId.current++, t: 0, text, kind }, ...prev].slice(0, 60));
  }, []);

  const toggleInstrument = useCallback((siteId: string) => {
    const site = SITE_MAP[siteId];
    if (!site) return;
    setSelectedSite(siteId);
    if (site.kind === 'thermo') {
      setThermoIds((prev) => {
        if (prev.includes(siteId)) {
          pushLog(`撤回温度计 ${site.label}`);
          setNotice(`已撤回 ${site.label}（预算 ${prev.length - 1}/${THERMO_BUDGET}）。`);
          return prev.filter((id) => id !== siteId);
        }
        if (prev.length >= THERMO_BUDGET) {
          setNotice(`温度计预算已满（${THERMO_BUDGET} 支）：请先撤回一支再布置。`);
          pushLog('温度计布置被预算拒绝', 'action');
          return prev;
        }
        pushLog(`布置温度计 ${site.label}（${site.hint}）`);
        setNotice(`已布置 ${site.label}：${site.hint}。`);
        return [...prev, siteId];
      });
    } else {
      setPortIds((prev) => {
        if (prev.includes(siteId)) {
          pushLog(`撤回取样口 ${site.label}`);
          setNotice(`已撤回 ${site.label}（预算 ${prev.length - 1}/${PORT_BUDGET}）。`);
          return prev.filter((id) => id !== siteId);
        }
        if (prev.length >= PORT_BUDGET) {
          setNotice(`取样口预算已满（${PORT_BUDGET} 个）：请先撤回一个再布置。`);
          pushLog('取样口布置被预算拒绝', 'action');
          return prev;
        }
        pushLog(`布置取样口 ${site.label}（${site.hint}）`);
        setNotice(`已布置 ${site.label}：${site.hint}。`);
        return [...prev, siteId];
      });
    }
  }, [pushLog]);

  const applyRecommended = useCallback(() => {
    setThermoIds([...RECOMMENDED_THERMO]);
    setPortIds([...RECOMMENDED_PORT]);
    setMode('inspect');
    setNotice('已恢复推荐布点：温-1 A 参比、温-2 S-α 热捷径、温-3 M、温-4 U4；样-1 A、样-2 U3、样-3 M、样-4 B。');
    pushLog('应用推荐布点（4 温度计 + 4 取样口）', 'action');
  }, [pushLog]);

  const clearPlacement = useCallback(() => {
    setThermoIds([]);
    setPortIds([]);
    setNotice('已清空全部仪器：地图上的候选位点仍可点击重新布置。');
    pushLog('清空仪器布点', 'action');
  }, [pushLog]);

  const runReverse = useCallback(() => {
    if (reverseStatus === 'running') return;
    setReverseStatus('running');
    setRound('reverse');
    setT(0);
    setPlaying(false);
    setNotice('正在安排反向脉冲：注入端切到 B（B→A），保持同一布点，环路阀恢复常态循环…');
    pushLog('安排反向脉冲实验（B→A，同布点，干净环路协议）', 'pulse');
    window.setTimeout(() => {
      const r = simulate(REVERSE_TRUTH_PARAMS, 'reverse');
      setReverse(r);
      setReverseStatus('done');
      setPlaying(true);
      setNotice('反向脉冲记录完成：对比正向曲线与判别表，检验“倒流+停留”与“静态长路径”谁能同时解释两轮。');
      pushLog(`反向脉冲完成：pM 峰值 ${r.features['pM']?.tPeak ?? '—'} min；B 侧 tU4 率先起温。`, 'balance');
    }, 450);
  }, [reverseStatus, pushLog]);

  const showRound = useCallback((r: Round) => {
    if (r === 'reverse' && !reverse) return;
    setRound(r);
    setT(0);
    setPlaying(true);
  }, [reverse]);

  const togglePlay = useCallback(() => {
    setPlaying((p) => {
      if (!p && t >= forward.pulse.tMax) setT(0);
      return !p;
    });
  }, [t, forward.pulse.tMax]);

  const scrub = useCallback((v: number) => {
    setT(v);
    setPlaying(false);
  }, []);

  return {
    forward, reverse, reverseStatus, round, activeRun,
    thermoIds, portIds, channels, mode, setMode, selectedSite, setSelectedSite,
    t, setT, playing, speed, setSpeed, scrub, togglePlay,
    notice, actionLog, pushLog,
    toggleInstrument, applyRecommended, clearPlacement,
    runReverse, showRound,
    report, disc,
  };
}

export type ExperimentApi = ReturnType<typeof useExperiment>;
