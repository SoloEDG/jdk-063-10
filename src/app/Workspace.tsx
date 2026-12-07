import { Activity, ArrowDownUp, FlaskConical, Leaf, Map as MapIcon, ScanSearch } from 'lucide-react';
import { useExperiment } from '../experiment/useExperiment';
import { SITE_MAP } from '../experiment/network';
import { NetworkMap } from '../experiment/components/NetworkMap';
import { ObservationCharts } from '../experiment/components/Charts';
import { ControlPanel, InstrumentPanel, LogPanel } from '../experiment/components/SidePanels';
import { LedgerPanel, InferencePanel, ReversePanel } from '../experiment/components/AnalysisPanels';

export function Workspace() {
  const api = useExperiment();
  const isReverse = api.round === 'reverse';

  const handleMapSiteClick = (id: string) => {
    const site = SITE_MAP[id];
    if (!site) return;
    if ((api.mode === 'thermo' && site.kind === 'thermo') || (api.mode === 'port' && site.kind === 'port')) {
      api.toggleInstrument(id);
    } else {
      api.setSelectedSite(id);
    }
  };
  return (
    <main className="workbench">
      <header className="wb-masthead">
        <div className="wordmark">
          <span className="wordmark-icon"><Leaf size={26} /></span>
          <div>
            <h1>菌径 · 热标记实验台</h1>
            <p>同一菌网 MYC-07「环网-丙」｜暖水脉冲 × 染色养分回流｜把土壤热扩散与真实运输分开</p>
          </div>
        </div>
        <div className="masthead-chips">
          <span className="chip"><FlaskConical size={13} /> 热+染料同脉冲标记</span>
          <span className="chip"><ScanSearch size={13} /> 温度计 {api.thermoIds.length}/4 · 取样口 {api.portIds.length}/4</span>
          <span className={`chip chip-round ${isReverse ? 'rev' : ''}`}>{isReverse ? '反向轮 B→A' : '正向轮 A→B'}</span>
        </div>
      </header>

      <nav className="anchor-nav">
        <a href="#ledger"><span>①</span> 三账核对</a>
        <a href="#inference"><span>②</span> 流向与停留反演</a>
        <a href="#reverse"><span>③</span> 反向脉冲判别</a>
        <em>原则：先升温 ≠ 暖水抵达；染料晚到 ≠ 管路更长；热扩散捷径不计入供粮路径。</em>
      </nav>

      <div className="wb-layout">
        <div className="earth-column">
          <section className="panel map-panel">
            <div className="panel-title">
              <h2><MapIcon size={16} /> 菌网地图与实时场</h2>
              <div className="round-switch">
                <button className={!isReverse ? 'active' : ''} onClick={() => api.showRound('forward')}>正向 A→B</button>
                <button className={isReverse ? 'active rev' : ''} disabled={!api.reverse} onClick={() => api.showRound('reverse')}>
                  反向 B→A{!api.reverse ? '（待运行）' : ''}
                </button>
              </div>
            </div>
            <div className="map-body">
              <NetworkMap run={api.activeRun} t={api.t} channels={api.channels} mode={api.mode}
                playing={api.playing} selectedSite={api.selectedSite} onSiteClick={handleMapSiteClick} />
            </div>
            <div className="legend">
              <span><i className="lg-pipe" />菌管</span>
              <span><i className="lg-heat" />液体热锋</span>
              <span><i className="lg-dye" />染料质量</span>
              <span><i className="lg-thermo" />土温探头</span>
              <span><i className="lg-port" />取样口</span>
              <span><i className="lg-rev" />临时倒流</span>
              <span><i className="lg-diff" />土壤扩散捷径</span>
            </div>
            <p className="map-tip">在右侧选择“布置温度计/取样口”后，点击地图上的虚线候选位点即可部署（受预算限制）；查看模式下点击位点查看读数。地图随时间轴与播放刷新热场、染料颗粒与流向箭头。</p>
          </section>

          <section className="panel chart-panel">
            <div className="panel-title">
              <h2><Activity size={16} /> 仪器观测曲线</h2>
              <span className="muted-small">当前轮：{api.activeRun.direction === 'forward' ? '正向 A→B' : '反向 B→A'} · 游标 {Math.round(api.t)} min</span>
            </div>
            <div className="panel-body">
              <ObservationCharts run={api.activeRun} channels={api.channels} t={api.t} />
            </div>
          </section>
        </div>

        <aside className="side-column">
          <ControlPanel api={api} />
          <InstrumentPanel api={api} />
          <LogPanel api={api} />
        </aside>
      </div>

      <div className="analysis-stack">
        <LedgerPanel api={api} />
        <InferencePanel api={api} />
        <ReversePanel api={api} />
      </div>

      <footer className="wb-footer">
        <span><ArrowDownUp size={13} /> 热标记实验台 · 仿真引擎：保守有限体积输运 + 线性管网流量 + 近邻土壤扩散降阶模型</span>
        <span>所有曲线、台账与反演范围均由同一确定性引擎计算，可复现。</span>
      </footer>
    </main>
  );
}
