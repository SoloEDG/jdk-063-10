import { useMemo } from 'react';
import {
  BookOpenCheck, CheckCircle2, AlertTriangle, ArrowLeftRight, TrendingUp, Layers,
  Microscope, ShieldCheck, XCircle, Loader2,
} from 'lucide-react';
import { LineChart } from './Charts';
import { buildSegments, buildSiteAdjudication, fmtG, fmtKj, fmtMin, fmtPct } from '../analysis';
import { siteColor } from '../palette';
import type { ExperimentApi } from '../useExperiment';
import type { HypothesisFamily } from '../types';

function SectionHead({ id, icon, title, sub }: { id: string; icon: React.ReactNode; title: string; sub: string }) {
  return (
    <div className="analysis-head" id={id}>
      <div className="analysis-head-icon">{icon}</div>
      <div>
        <h2>{title}</h2>
        <p>{sub}</p>
      </div>
    </div>
  );
}

function BalanceCard({ title, tone, rows, footer }: {
  title: string; tone: string; rows: [string, string, boolean?][]; footer?: React.ReactNode;
}) {
  return (
    <div className={`balance-card tone-${tone}`}>
      <h3>{title}</h3>
      <dl>
        {rows.map(([k, v, strong]) => (
          <div key={k} className={strong ? 'balance-row strong' : 'balance-row'}>
            <dt>{k}</dt><dd className="mono">{v}</dd>
          </div>
        ))}
      </dl>
      {footer}
    </div>
  );
}

export function LedgerPanel({ api }: { api: ExperimentApi }) {
  const run = api.forward;
  const segRows = useMemo(() => buildSegments(run), [run]);
  const siteRows = useMemo(() => buildSiteAdjudication(run, api.channels), [run, api.channels]);
  const mb = run.massBalance;
  const hb = run.heatBalance;

  const massSeries = [
    { id: 'm-in', label: '累计注入', color: '#e8b45a', values: run.ledger.injectedMass.map((v) => v / 1000) },
    { id: 'm-rec', label: 'B 端累计回收', color: '#46d6b8', values: run.ledger.recoveredMass.map((v) => v / 1000) },
    { id: 'm-sto', label: '管网内存留', color: '#7fb4ff', values: run.ledger.storedMass.map((v) => v / 1000) },
  ];
  const heatSeries = [
    { id: 'h-in', label: '注入携热', color: '#ef8a5a', values: run.ledger.injectedHeat },
    { id: 'h-liq', label: '管网液体现存热', color: '#f2c14e', values: run.ledger.liquidHeat },
    { id: 'h-wall', label: '管壁传入土壤累计', color: '#e06a8a', values: run.ledger.wallHeat },
    { id: 'h-soil', label: '探头区土壤储热', color: '#7fd1c4', values: run.ledger.soilHeat },
  ];
  const massMax = Math.max(...massSeries[0].values) * 1.05;
  const heatMax = Math.max(...heatSeries[0].values, ...heatSeries[2].values, ...heatSeries[3].values) * 1.08;

  return (
    <section className="panel analysis-panel">
      <SectionHead id="ledger" icon={<BookOpenCheck size={22} />}
        title="三账核对：土壤热量 · 液体携热 · 养分质量"
        sub="地图拓扑、运输流量记录与仪器读数分别记账；热扩散只进土壤账，不进入供粮路径。" />
      <div className="panel-body">
        <div className="balance-grid">
          <BalanceCard title="① 养分质量账（染料）" tone="dye"
            rows={[
              ['脉冲注入质量', fmtG(mb.injected), true],
              ['B 端排水口回收', fmtG(mb.recovered)],
              ['系统内存留', fmtG(mb.stored)],
              ['质量闭合偏差', fmtPct(mb.residualPct, 3)],
            ]}
            footer={<div className="balance-bar">
              <i style={{ width: `${(mb.recovered / mb.injected) * 100}%`, background: '#46d6b8' }} />
              <i style={{ width: `${(mb.stored / mb.injected) * 100}%`, background: '#7fb4ff' }} />
            </div>} />
          <BalanceCard title="② 液体携热账（水相）" tone="heat"
            rows={[
              ['暖水注入热量', fmtKj(hb.injected), true],
              ['管网液体现存', fmtKj(hb.liquidStored)],
              ['随出水回收', fmtKj(run.ledger.recoveredHeat[run.ledger.recoveredHeat.length - 1] ?? 0)],
              ['管壁→土壤累计', fmtKj(hb.wallTransferred)],
              ['水侧热预算偏差', fmtPct(hb.residualPct, 2)],
            ]}
            footer={<p className="balance-note">液体热与染料共用对流-弥散输运；管壁损失是土壤热通道的能量来源。</p>} />
          <BalanceCard title="③ 土壤热量账（探头）" tone="soil"
            rows={[
              ['仪器覆盖土壤峰值储热', fmtKj(Math.max(...run.ledger.soilHeat))],
              ['S-α 探头峰值', `${run.features['tS']?.peak.toFixed(1)}°C @ ${fmtMin(run.features['tS']?.tPeak)}`],
              ['M 旁探头峰值', `${run.features['tM']?.peak.toFixed(1)}°C（未过起温线）`],
              ['温度计预算', '4 支（有限布点）'],
            ]}
            footer={<p className="balance-note">多数土壤热在未布探头的土体中扩散，不能用探头温度反推管内暖水到达。</p>} />
        </div>

        <div className="ledger-charts">
          <div className="ledger-chart-card">
            <h4>养分质量累计（g）</h4>
            <LineChart t={run.t} series={massSeries} height={190} yDomain={[0, massMax]} unit="g" formatY={(v) => v.toFixed(0)} />
          </div>
          <div className="ledger-chart-card">
            <h4>热量账目（kJ）</h4>
            <LineChart t={run.t} series={heatSeries} height={190} yDomain={[0, heatMax]} unit="kJ" formatY={(v) => v >= 1000 ? (v / 1000).toFixed(1) + 'M' : v.toFixed(0)} />
          </div>
        </div>

        <h3 className="table-heading"><Layers size={16} /> 地图管段 × 运输记录逐段核对（正向轮）</h3>
        <div className="table-scroll">
          <table className="segment-table">
            <thead>
              <tr><th>管段（地图）</th><th>长度</th><th>常态 Q<br />(L/min)</th><th>倒流记录</th><th>液体热锋</th><th>染料锋</th><th>核对判定</th></tr>
            </thead>
            <tbody>
              {segRows.map((r) => (
                <tr key={r.edgeId} className={r.reversedObserved ? 'row-reversal' : r.edgeId === 'eU3M' || r.edgeId === 'eMD3' ? 'row-center' : ''}>
                  <td><b>{r.label}</b><span className="role-tag">{r.role}</span></td>
                  <td className="mono">{r.lengthM.toFixed(1)} m</td>
                  <td className="mono">{r.qNormal.toFixed(2)}</td>
                  <td className={r.reversedObserved ? 'rev-cell' : 'mono muted'}>
                    {r.reversedObserved ? <><ArrowLeftRight size={13} /> {r.qMin.toFixed(2)} L/min</> : '—'}
                  </td>
                  <td className="mono">{fmtMin(r.heatFrontT)}</td>
                  <td className="mono">{fmtMin(r.dyeFrontT)}</td>
                  <td className="verdict-cell">{r.verdict}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h3 className="table-heading"><Microscope size={16} /> 仪器位点通道判定（布点随预算；未布点仍列出候选）</h3>
        <div className="table-scroll">
          <table className="site-table">
            <thead>
              <tr><th>位点</th><th>布点</th><th>观测通道</th><th>起温/起检</th><th>峰值</th><th>通道归属与核对说明</th></tr>
            </thead>
            <tbody>
              {siteRows.map((s) => (
                <tr key={s.siteId} className={s.soilOnly ? 'row-shortcut' : ''}>
                  <td><span className="dot" style={{ background: siteColor(s.siteId) }} />{s.label}{s.soilOnly && <em className="soil-flag">非管网</em>}</td>
                  <td>{s.placed ? <span className="tag-ok">已布置</span> : <span className="tag-off">未布点</span>}</td>
                  <td>{s.kind === 'thermo' ? '土壤热扩散' : '液体养分质量'}</td>
                  <td className="mono">{fmtMin(s.feature?.tOnset)}</td>
                  <td className="mono">{s.feature ? `${s.feature.peak.toFixed(s.kind === 'thermo' ? 1 : 0)}${s.kind === 'thermo' ? '°C' : ' mg/L'}` : '—'}</td>
                  <td className="verdict-cell">{s.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="rule-note"><ShieldCheck size={15} /> 规则：只有“液体携热锋 + 染料质量锋”共同经过的管段才计入真实供粮路径；S-α 这类纯土壤点的升温只进入土壤热量账，不新增任何供粮路径。</p>
      </div>
    </section>
  );
}

const FAMILY_META: Record<HypothesisFamily, { name: string; icon: React.ReactNode; desc: string }> = {
  backflow: { name: '倒流 + 停留（联合机制）', icon: <ArrowLeftRight size={15} />, desc: '临时倒流窗口关闭短程入口，染料绕南环长径，M 节停留展宽' },
  longpath: { name: '静态长管路 / 低导水', icon: <TrendingUp size={15} />, desc: 'U3–M 本身导水弱、等效路径长，方向无关的静态延迟' },
  residence: { name: '仅节点大停留', icon: <Layers size={15} />, desc: '短程通畅，仅靠 M 节超长混合停留造成晚到' },
};

export function InferencePanel({ api }: { api: ExperimentApi }) {
  const report = api.report;
  return (
    <section className="panel analysis-panel">
      <SectionHead id="inference" icon={<Microscope size={22} />}
        title="联合反演：可同时解释两种观测的流向与停留范围"
        sub="对 72 组“流向窗口 × 停留时间 × 静态导水”候选做全曲线评分（仅使用当前布点通道），取与正向记录吻合的可行域。" />
      <div className="panel-body">
        {!report ? (
          <div className="loading-box"><Loader2 className="spin" size={20} /> 正在运行候选反演（72 次网络模拟 + 曲线评分）…</div>
        ) : (
          <>
            <div className={`verdict-banner ${report.placementAdequate ? 'ok' : 'warn'}`}>
              {report.placementAdequate ? <CheckCircle2 size={20} /> : <AlertTriangle size={20} />}
              <div>
                <b>最佳解释：{report.best.name}</b>
                <span>正向全曲线评分 {report.best.forwardScore.toFixed(4)}（RMSE {report.best.forwardRMSE.toFixed(3)}，平均到达时刻误差 {report.best.forwardArrivalErr.toFixed(1)} min）；{report.accepted.length} 组候选落在容差可行域内，全部属于“倒流+停留”家族。</span>
              </div>
            </div>
            {!report.placementAdequate && (
              <div className="warning-box">缺少关键通道：{report.missingKey.join('、')}。当前反演可行域偏宽且反向判别可能失效，请在右侧使用“推荐布点”。</div>
            )}

            <div className="range-grid">
              <div className="range-card">
                <h4>M 中节停留范围 τ_M</h4>
                <div className="range-value mono">{report.tauRange[0]}–{report.tauRange[1]} <small>min</small></div>
                <p>节室混合停留的名义时间；M 越大，染料峰越晚、越宽。</p>
              </div>
              <div className="range-card">
                <h4>U3–M 倒流窗口（起点）</h4>
                <div className="range-value mono">{report.revStartRange?.[0] ?? '—'}–{report.revStartRange?.[1] ?? '—'} <small>min</small></div>
                <p>相对脉冲注入时刻；窗口需覆盖 U3 染料过境段。</p>
              </div>
              <div className="range-card">
                <h4>倒流窗口（终点）</h4>
                <div className="range-value mono">{report.revEndRange?.[0] ?? '—'}–{report.revEndRange?.[1] ?? '—'} <small>min</small></div>
                <p>阀复位后 U3→M 短程恢复，但主染料团已改道。</p>
              </div>
              <div className="range-card">
                <h4>静态低导水必要性</h4>
                <div className="range-value mono">{report.conductanceRange[0] === 1 && report.conductanceRange[1] === 1 ? '无需降导水' : `×${report.conductanceRange[0]}–${report.conductanceRange[1]}`}</div>
                <p>正向可行解不需要把 U3–M 设为低导水管；几何最短段保持正常导水。</p>
              </div>
            </div>

            <h3 className="table-heading">候选解释家族对比（正向轮）</h3>
            <div className="family-grid">
              {(Object.keys(report.familyBest) as HypothesisFamily[]).map((fam) => {
                const c = report.familyBest[fam];
                const meta = FAMILY_META[fam];
                if (!c) return null;
                return (
                  <div key={fam} className={`family-card ${c.accepted ? 'family-ok' : 'family-no'}`}>
                    <div className="family-head">{meta.icon}<b>{meta.name}</b>
                      {c.accepted ? <span className="tag-ok"><CheckCircle2 size={13} /> 正向吻合</span> : <span className="tag-off"><XCircle size={13} /> 正向排除</span>}
                    </div>
                    <p className="family-desc">{meta.desc}</p>
                    <div className="family-params mono">{c.name}</div>
                    <div className="family-score">评分 <b className="mono">{c.forwardScore.toFixed(3)}</b> · RMSE {c.forwardRMSE.toFixed(3)} · 到达误差 {c.forwardArrivalErr.toFixed(0)}′</div>
                    <p className="family-reason">{c.reason}</p>
                  </div>
                );
              })}
            </div>

            <div className="statement-list">
              {report.jointStatement.map((s, i) => <p key={i} className={s.startsWith('⚠') ? 'statement-warn' : 'statement'}><span className="statement-num">{i + 1}</span>{s}</p>)}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

export function ReversePanel({ api }: { api: ExperimentApi }) {
  const { reverse, reverseStatus, disc } = api;
  const forward = api.forward;
  const compareSeries = useMemo(() => {
    if (!reverse) return [];
    return [
      { id: 'fwd-pM', label: '正向 A→B · pM', color: '#e06a8a', values: forward.port['pM'] ?? [] },
      { id: 'rev-pM', label: '反向 B→A · pM', color: '#46d6b8', values: reverse.port['pM'] ?? [] },
    ];
  }, [reverse, forward]);
  const cmpMax = compareSeries.length ? Math.max(...compareSeries.flatMap((s) => s.values)) * 1.1 : 100;

  return (
    <section className="panel analysis-panel reverse-panel">
      <SectionHead id="reverse" icon={<ArrowLeftRight size={22} />}
        title="反向脉冲判别：让仍相同的解释分出胜负"
        sub="在同一布点上把注入端换到 B（B→A），环路恢复常态循环；用两轮记录共同筛选流向与停留解释。" />
      <div className="panel-body">
        {reverseStatus === 'idle' && (
          <div className="reverse-arrange">
            <p>正向数据后仍有两类解释都能拟合：<b>① 倒流窗口 + M 停留</b> 与 <b>② 静态长路径/低导水</b>。二者对正向曲线等价，但对反向脉冲的预测不同：</p>
            <ul>
              <li>若晚到来自<b>一次性倒流事件</b>，干净反向运行中 U3→M 循环短程畅通，M 的染料峰应<b>明显提前</b>；</li>
              <li>若晚到来自<b>静态管阻/管长</b>，方向反转不改变阻力，M 在反向仍应<b>晚到</b>。</li>
            </ul>
            <button className="primary big" onClick={api.runReverse}><ArrowLeftRight size={17} /> 布置并运行反向脉冲（B→A）</button>
          </div>
        )}
        {reverseStatus === 'running' && (
          <div className="loading-box"><Loader2 className="spin" size={20} /> 反向脉冲注入与 240 min 记录模拟中…</div>
        )}
        {reverse && reverseStatus === 'done' && (
          <>
            <div className="reverse-compare">
              <div className="ledger-chart-card">
                <h4>关键判别通道：样-3 M 中节染料曲线（正向 vs 反向）</h4>
                <LineChart t={forward.t} series={compareSeries} height={210} yDomain={[0, cmpMax]} unit="mg/L"
                  thresholdY={10} thresholdLabel="检出限" cursor={api.t} formatY={(v) => v.toFixed(0)} />
                <div className="reverse-actions">
                  <button onClick={() => api.showRound('forward')}>查看正向地图/曲线</button>
                  <button className="primary" onClick={() => api.showRound('reverse')}>查看反向地图/曲线</button>
                </div>
              </div>
              <div className="reverse-obs">
                <h4>反向实测特征</h4>
                <dl>
                  <div><dt>pM 起检</dt><dd className="mono">{fmtMin(disc?.observedReverseM?.tOnset)}</dd></div>
                  <div><dt>pM 峰值</dt><dd className="mono">{fmtMin(disc?.observedReverseM?.tPeak)}（{disc?.observedReverseM?.peak.toFixed(0)} mg/L）</dd></div>
                  <div><dt>tS-α 起温</dt><dd className="mono">{fmtMin(disc?.observedReverseTS?.tOnset)}</dd></div>
                  <div><dt>B 侧 tU4 峰值</dt><dd className="mono">{reverse.features['tU4']?.peak.toFixed(1)}°C @ {fmtMin(reverse.features['tU4']?.tPeak)}</dd></div>
                </dl>
                <p className="panel-hint">反向轮中最早的土温响应出现在 B 侧 tU4（邻近 B→U5→U4 北脊），热扩散捷径随注入端换位——再次印证热信号的空间捷径性质。</p>
              </div>
            </div>

            {!disc ? (
              <div className="loading-box"><Loader2 className="spin" size={18} /> 正在评分各候选的反向预测…</div>
            ) : (
              <>
                <div className="table-scroll">
                  <table className="disc-table">
                    <thead>
                      <tr><th>候选解释</th><th>正向吻合</th><th>反向预测 pM 峰值</th><th>反向评分</th><th>反向判定</th></tr>
                    </thead>
                    <tbody>
                      {disc.rows.map((r) => (
                        <tr key={r.id} className={r.family === disc.survivorFamily ? 'row-survivor' : ''}>
                          <td><b>{FAMILY_META[r.family].name}</b><span className="mono candidate-id">{r.name}</span></td>
                          <td>{r.accepted ? <span className="tag-ok">吻合（{r.forwardScore.toFixed(3)}）</span> : <span className="tag-off">排除（{r.forwardScore.toFixed(3)}）</span>}</td>
                          <td className="mono">{r.reverse?.mPeak !== null && r.reverse?.mPeak !== undefined ? `${r.reverse.mPeak} min` : '未检出'}<small>（起检 {r.reverse?.mOnset ?? '—'}′）</small></td>
                          <td className="mono">{r.reverse?.score.toFixed(3)}</td>
                          <td>{r.reverse?.accepted && r.accepted
                            ? <span className="tag-ok"><CheckCircle2 size={13} /> 两轮均通过</span>
                            : <span className="tag-off"><XCircle size={13} /> 被反向区分</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="statement-list">
                  {disc.summary.map((s, i) => <p key={i} className="statement"><span className="statement-num">{i + 1}</span>{s}</p>)}
                </div>
                <div className="final-conclusion">
                  <ShieldCheck size={22} />
                  <div>
                    <b>最终实验结论</b>
                    <p>同一菌网的两轮脉冲共同支持：正向 A→B 期间，U3–M 中心短程在约 {api.report?.revStartRange?.[0]}–{api.report?.revEndRange?.[1]} min 发生临时倒流，M 中节停留 τ_M 经两轮联合约束为 <b>{disc.jointTauRange?.[0]}–{disc.jointTauRange?.[1]} min</b>。M 的染料晚到是“倒流改道 + 节部停留”，不是管路更长；S-α 等土壤探头的早升温是管壁→土壤扩散捷径，已在土壤热量账中单列，<b>不计入真实供粮路径</b>。</p>
                  </div>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}
