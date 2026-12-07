import { FlaskConical, Gauge, MapPin, Pause, Play, RotateCcw, Thermometer, Droplets, Trash2, Wand2, ScrollText } from 'lucide-react';
import { SITES, THERMO_BUDGET, PORT_BUDGET, PULSE } from '../network';
import { siteColor } from '../palette';
import type { ExperimentApi } from '../useExperiment';
import type { PlaceMode } from '../types';

function PanelTitle({ icon, title, extra }: { icon: React.ReactNode; title: string; extra?: React.ReactNode }) {
  return (
    <div className="panel-title">
      <h2>{icon}{title}</h2>
      {extra}
    </div>
  );
}

export function ControlPanel({ api }: { api: ExperimentApi }) {
  const { activeRun, round, reverseStatus } = api;
  return (
    <section className="panel">
      <PanelTitle icon={<FlaskConical size={16} />} title="脉冲实验控制" extra={<span className="badge">{activeRun.direction === 'forward' ? '正向 A→B' : '反向 B→A'}</span>} />
      <div className="panel-body">
        <div className="pulse-spec">
          <div><span>暖水标记</span><b>{PULSE.hotTemp}°C（背景 {PULSE.baseTemp}°C）</b></div>
          <div><span>染色养分</span><b>{PULSE.c0} mg/L · {PULSE.duration} min</b></div>
          <div><span>记录窗口</span><b>{PULSE.tMax} min · 分钟采样</b></div>
        </div>
        <div className="pulse-buttons">
          <button className={round === 'forward' ? 'primary' : ''} onClick={() => api.showRound('forward')}>
            <Thermometer size={15} /> 正向脉冲记录
          </button>
          <button className={round === 'reverse' ? 'primary reverse' : 'reverse-btn'} onClick={api.runReverse} disabled={reverseStatus === 'running'}>
            {reverseStatus === 'running' ? <RotateCcw size={15} className="spin" /> : <FlaskConical size={15} />}
            {reverseStatus === 'running' ? '反向脉冲执行中…' : reverseStatus === 'done' ? '重跑 / 查看反向脉冲' : '安排反向脉冲 B→A'}
          </button>
        </div>
        <p className="panel-hint">反向脉冲互换注入端、保持同一布点与 240 min 记录；环路阀按常态循环运行，用以判别正向中“倒流+停留”与“静态长路径”。</p>

        <div className="playback">
          <button className="icon-btn" onClick={api.togglePlay} aria-label={api.playing ? '暂停' : '播放'}>
            {api.playing ? <Pause size={17} /> : <Play size={17} />}
          </button>
          <input type="range" min={0} max={PULSE.tMax} step={1} value={Math.round(api.t)}
            onChange={(e) => api.scrub(Number(e.target.value))} aria-label="时间轴" />
          <span className="time-readout mono">{Math.round(api.t)}<small>/{PULSE.tMax} min</small></span>
        </div>
        <div className="speed-row">
          <Gauge size={14} />
          {([[6, '慢速 0.5×'], [12, '常速 1×'], [30, '快速 2.5×']] as [number, string][]).map(([v, label]) => (
            <button key={v} className={api.speed === v ? 'chip-active' : ''} onClick={() => api.setSpeed(v)}>{label}</button>
          ))}
        </div>
      </div>
    </section>
  );
}

function BudgetDots({ used, total, color }: { used: number; total: number; color: string }) {
  return (
    <span className="budget-dots">
      {Array.from({ length: total }, (_, i) => (
        <i key={i} style={{ background: i < used ? color : 'transparent', borderColor: color }} />
      ))}
      <b className="mono">{used}/{total}</b>
    </span>
  );
}

export function InstrumentPanel({ api }: { api: ExperimentApi }) {
  const { thermoIds, portIds, mode, selectedSite, activeRun } = api;
  const sel = SITES.find((s) => s.id === selectedSite) ?? null;
  const selFeature = selectedSite ? activeRun.features[selectedSite] : null;
  const modes: [PlaceMode, string, React.ReactNode][] = [
    ['inspect', '查看/选中', <MapPin size={13} />],
    ['thermo', '布置温度计', <Thermometer size={13} />],
    ['port', '布置取样口', <Droplets size={13} />],
  ];
  return (
    <section className="panel">
      <PanelTitle icon={<MapPin size={16} />} title="有限仪器布点"
        extra={<span className="budget-wrap">
          <BudgetDots used={thermoIds.length} total={THERMO_BUDGET} color="#ef8a5a" />
          <BudgetDots used={portIds.length} total={PORT_BUDGET} color="#5ec8e8" />
        </span>} />
      <div className="panel-body">
        <div className="mode-tools">
          {modes.map(([m, label, icon]) => (
            <button key={m} className={mode === m ? 'tool-active' : ''} aria-pressed={mode === m}
              onClick={() => api.setMode(m)}>{icon}{label}</button>
          ))}
        </div>
        <div className="site-lists">
          {([['thermo', thermoIds, '温度计（土壤探头）'], ['port', portIds, '取样口（管节混合室）']] as const).map(([kind, ids, title]) => (
            <div key={kind} className="site-group">
              <h3>{title}</h3>
              {SITES.filter((s) => s.kind === kind).map((s) => {
                const placed = ids.includes(s.id);
                const color = siteColor(s.id);
                return (
                  <div key={s.id} className={`site-row ${selectedSite === s.id ? 'selected' : ''}`}>
                    <button className="site-pick" onClick={() => api.setSelectedSite(s.id)} title={s.hint}>
                      <span className="dot" style={{ background: color }} />
                      <span className="site-name">{s.label}</span>
                      {s.soilOnly && <em className="soil-flag">土壤点</em>}
                    </button>
                    <button className={`deploy-btn ${placed ? 'deployed' : ''}`}
                      onClick={() => api.toggleInstrument(s.id)}
                      aria-label={`${placed ? '撤回' : '部署'} ${s.label}`}>
                      {placed ? '已部署 · 撤回' : '＋ 部署'}
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div className="placement-actions">
          <button onClick={api.applyRecommended}><Wand2 size={14} /> 推荐布点</button>
          <button onClick={api.clearPlacement}><Trash2 size={14} /> 清空</button>
        </div>
        {sel && (
          <div className="selected-detail">
            <div className="selected-head">
              <span className="dot" style={{ background: siteColor(sel.id) }} />
              <b>{sel.label}</b>
              <span className="badge">{sel.kind === 'thermo' ? '温度计' : '取样口'}</span>
            </div>
            <p>{sel.hint}</p>
            {((sel.kind === 'thermo' && thermoIds.includes(sel.id)) || (sel.kind === 'port' && portIds.includes(sel.id))) && selFeature ? (
              <div className="selected-metrics mono">
                <span>起{(sel.kind === 'thermo' ? '温' : '检')} {selFeature.tOnset === null ? '—' : `${selFeature.tOnset}′`}</span>
                <span>峰值 {selFeature.tPeak ?? '—'}′</span>
                <span>{selFeature.peak.toFixed(sel.kind === 'thermo' ? 1 : 0)}{sel.kind === 'thermo' ? '°C' : ' mg/L'}</span>
              </div>
            ) : (
              <p className="unplaced-note">该候选位点尚未部署，不产生观测通道；用上方“＋ 部署”纳入布点后，曲线与反演才会使用它。</p>
            )}
          </div>
        )}
        <p className="notice-box">{api.notice}</p>
      </div>
    </section>
  );
}

const KIND_TAG: Record<string, string> = { pulse: '脉冲', flow: '流向', sample: '检出', balance: '核对', action: '操作' };

export function LogPanel({ api }: { api: ExperimentApi }) {
  const events = [...api.activeRun.events].sort((a, b) => a.t - b.t);
  return (
    <section className="panel">
      <PanelTitle icon={<ScrollText size={16} />} title="实验记录" extra={<span className="muted-small">{api.activeRun.direction === 'forward' ? '正向轮' : '反向轮'}</span>} />
      <div className="panel-body log-body">
        <ol className="event-list">
          {events.map((e, i) => (
            <li key={`${e.t}-${i}`} className={`event event-${e.kind}`}>
              <time className="mono">{String(e.t).padStart(3, '0')}′</time>
              <span className="event-tag">{KIND_TAG[e.kind] ?? '记录'}</span>
              <span className="event-text">{e.text}</span>
            </li>
          ))}
        </ol>
        <details className="action-log">
          <summary>布点与操作日志（{api.actionLog.length}）</summary>
          <ul>
            {api.actionLog.map((l) => <li key={l.id}>{l.text}</li>)}
          </ul>
        </details>
      </div>
    </section>
  );
}
