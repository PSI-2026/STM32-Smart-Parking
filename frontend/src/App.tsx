import { useEffect, useState } from 'react';
import { ApiAccess, ApiAccessMenu } from './components/ApiAccess';
import { LegacySensor } from './components/LegacySensor';
import { getBarrierState, getOccupancy, getSlotState, isNodeAvailable } from './api/selectors';
import type { ParkingSlot, ParkingSnapshot } from './api/types';
import { BackendConnection } from './components/BackendConnection';
import { Events } from './components/Events';
import { CarTop, Icon } from './components/Icon';
import type { IconName } from './components/Icon';
import { useParking } from './hooks/useParking';
import { SessionsPanel } from './components/SessionsPanel';

type View = 'overview' | 'system';

const navigation: { id: View; label: string; icon: IconName }[] = [
  { id: 'overview', label: 'Parcare', icon: 'grid' },
  { id: 'system', label: 'Sistem', icon: 'chip' },
];
const titles: Record<View, string> = {
  overview: 'Parcare',
  system: 'Sistem',
};

function Badge({ children, tone = 'neutral' }: { children: React.ReactNode; tone?: 'green' | 'amber' | 'neutral' | 'red' }) {
  return <span className={`badge ${tone}`}><span className="status-dot" />{children}</span>;
}

export function App() {
  const api = useParking();
  const { snapshot } = api;
  const [view, setView] = useState<View>('overview');
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'active' | 'history'>('active');
  const [legacySelected, setLegacySelected] = useState(false);
  const legacyMode = snapshot?.mode === 'hardware' && legacySelected;
  const gatewayOnline = snapshot !== null && isNodeAvailable(snapshot, 'G');

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 7_000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  function navigate(nextView: View) {
    setView(nextView);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function showSession(slotId: number) {
    setFilter('active');
    setSearch(`P0${slotId}`);
    const heading = document.getElementById('sessions-title');
    heading?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    heading?.focus({ preventScroll: true });
  }

  function exportEvents(data: ParkingSnapshot) {
    const { mode, updatedAt, events, commands } = data;
    const blob = new Blob([JSON.stringify({ mode, updatedAt, events, commands }, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `smart-parking-jurnal-${new Date(updatedAt).toISOString().slice(0, 10)}.json`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    setNotice('Jurnalul și datele despre comenzi au fost exportate în JSON.');
  }

  return <div className="app-shell">
    <a className="skip-link" href="#main">Sari la conținut</a>
    <aside className="sidebar">
      <a className="brand" href="#main" onClick={() => navigate('overview')} aria-label="Smart Parking, parcare"><span className="brand-mark">P<span /></span><span>smart<span className="brand-light">parking</span><small>STM32 · CONTROL CENTER</small></span></a>
      <div className="sidebar-label">SPAȚIU DE LUCRU</div>
      <nav aria-label="Navigare principală">{navigation.map((item) => <button key={item.id} className={`nav-item ${view === item.id ? 'active' : ''}`} onClick={() => navigate(item.id)} aria-current={view === item.id ? 'page' : undefined}><Icon name={item.icon} size={19} /><span>{item.label}</span></button>)}</nav>
    </aside>

    <div className="workspace">
      <header className="topbar">
        <div className="breadcrumb">Smart Parking <span>/</span><strong>{titles[view]}</strong></div>
        {(snapshot || api.hasCredential) && <div className="topbar-status">
          {snapshot && <>
            <span className="simulation-label"><span />{
              legacyMode ? 'Profil v1 · doar citire'
                : snapshot.mode === 'hardware' ? 'Mod hardware' : 'Simulare backend'
            }</span>
            <span className="topbar-divider" />
          </>}
          <ApiAccessMenu connected={api.status === 'online'} />
        </div>}
      </header>
      <main id="main" tabIndex={-1}>
        <div className="page-heading"><h1>{titles[view]}</h1></div>
        <ApiAccess api={api} />

        {snapshot?.mode === 'hardware' && <LegacySensor onSelected={setLegacySelected} />}

        {snapshot && !gatewayOnline && !legacyMode && (
          <div className="connection-alert" role="alert">
            <Icon name="alert" size={18} />
            Gateway indisponibil. Datele senzorilor sunt necunoscute.
          </div>
        )}

        {view === 'overview' && snapshot && !legacyMode && <>
          <section className="panel parking-overview" aria-labelledby="parking-overview-title">
            <div className="panel-heading parking-overview-heading">
              <div>
                <h2 id="parking-overview-title">Situația parcării</h2>
                <OccupancySummary snapshot={snapshot} />
                <p role="status">Capacitate disponibilă: {snapshot.capacity?.available ?? 'necunoscută'} · Rezervări în curs: {snapshot.capacity?.outstandingClaims ?? '—'}</p>
              </div>
            </div>
            <div className="parking-overview-body">
              <ParkingMap snapshot={snapshot} onSlot={showSession} />
              <AccessPanel snapshot={snapshot} />
            </div>
          </section>
          <SessionsPanel snapshot={snapshot} search={search} setSearch={setSearch} filter={filter} setFilter={setFilter} />
        </>}
        {view === 'system' && <div className="system-sections">
          <Diagnostics snapshot={legacyMode ? null : snapshot} />
          {snapshot && <Events snapshot={snapshot} onExport={() => exportEvents(snapshot)} />}
        </div>}

        <footer className="page-footer"><span><span className="status-dot" />STM32 Smart Parking <span className="footer-separator">/</span> Proiectarea Sistemelor Înglobate</span></footer>
      </main>
    </div>

    <div className="notification-region" aria-live="polite" aria-atomic="true">{notice && <div className="toast"><Icon name="check" size={20} /><span>{notice}</span><button className="icon-button" aria-label="Închide notificarea" onClick={() => setNotice(null)}><Icon name="close" size={17} /></button></div>}</div>
  </div>;
}

function OccupancySummary({ snapshot }: { snapshot: ParkingSnapshot }) {
  const counts = getOccupancy(snapshot);
  return <section className="occupancy-summary" aria-label="Ocuparea parcării" aria-live="polite" aria-atomic="true">
    <span className="occupancy-value free"><i /><strong>{counts.free}</strong> {counts.free === 1 ? 'liber' : 'libere'}</span>
    <span className="summary-separator" aria-hidden="true">·</span>
    <span className="occupancy-value occupied"><i /><strong>{counts.occupied}</strong> {counts.occupied === 1 ? 'ocupat' : 'ocupate'}</span>
    <span className="summary-separator" aria-hidden="true">·</span>
    <span className="occupancy-value unknown"><i /><strong>{counts.unknown}</strong> {counts.unknown === 1 ? 'necunoscut' : 'necunoscute'}</span>
  </section>;
}

function ParkingMap({ snapshot, onSlot }: {
  snapshot: ParkingSnapshot; onSlot: (id: number) => void;
}) {
  const renderSlot = (slot: ParkingSlot) => {
    const state = getSlotState(snapshot, slot);
    const hasSession = state !== 'unknown' && snapshot.sessions.some(session => session.id === slot.sessionId);
    return <Slot key={slot.id} slot={slot} state={state} onSelect={hasSession ? () => onSlot(slot.id) : undefined} />;
  };
  return <section className="parking-map" aria-labelledby="parking-title"><h3 id="parking-title">Locuri de parcare</h3>
    <div className="parking-ground">
      <div className="map-plan">
        <div className="parking-row">
          {snapshot.slots.slice(0, 2).map(renderSlot)}
        </div>
        <div className="parking-row lower-row">
          {snapshot.slots.slice(2).map(renderSlot)}
        </div>
      </div>
    </div>
    <div className="map-legend"><span><i className="legend-dot free" />Liber</span><span><i className="legend-dot occupied" />Ocupat</span><span><i className="legend-dot unknown" />Necunoscut</span><span className="map-hint">Selectează un loc cu sesiune pentru detalii <Icon name="arrow" size={14} /></span></div>
  </section>;
}

function Slot({ slot, state, onSelect }: { slot: ParkingSlot; state: ReturnType<typeof getSlotState>; onSelect?: () => void }) {
  const Element = onSelect ? 'button' : 'div';
  const label = state === 'free' ? 'Disponibil' : state === 'occupied' ? (slot.sessionId ? 'Ocupat' : 'Vehicul detectat') : 'Necunoscut';
  return <Element className={`parking-slot ${state}`} onClick={onSelect} aria-label={onSelect ? `P0${slot.id}, ${label}` : undefined}>
    <span className="slot-heading"><strong>P0{slot.id}</strong><small>{slot.nodeId}</small></span>
    <span className="slot-middle">{state === 'occupied' ? <CarTop occupied /> : state === 'free' ? <span className="slot-p">P</span> : <span className="slot-question">?</span>}</span>
    <span className="slot-label">{label}</span>
    <span className={`slot-state-dot ${state}`} />
  </Element>;
}

const barrierLabels = { CLOSED: 'Închisă', OPENING: 'Se deschide', OPEN: 'Deschisă', CLOSING: 'Se închide', FAULT: 'Interblocare', UNKNOWN: 'Necunoscută' };
function AccessPanel({ snapshot }: { snapshot: ParkingSnapshot }) {
  return (
    <section className="access-panel" aria-labelledby="access-title">
      <div className="panel-heading"><div><h3 id="access-title">Control acces</h3><p>Intrare și ieșire din parcare</p></div><Icon name="signal" size={20} /></div>
      <div className="barrier-list" aria-live="polite">
        {snapshot.barriers.map((barrier) => {
          const state = getBarrierState(snapshot, barrier);
          const open = state === 'OPEN' || state === 'OPENING';
          const obstacleLabel = state === 'UNKNOWN' ? 'Obstacol necunoscut'
            : barrier.obstacle ? 'Obstacol detectat' : 'Fără obstacol';
          const presenceLabel = state === 'UNKNOWN' ? 'Prezență necunoscută'
            : barrier.vehiclePresent ? 'Vehicul detectat' : 'Fără vehicul';
          return (
            <div className="barrier-card" key={barrier.id}>
              <div className="barrier-title">
                <span className="barrier-direction"><Icon name="arrow" size={17} style={barrier.id === 'exit' ? { transform: 'rotate(-40deg)' } : undefined} />{barrier.id === 'entry' ? 'Barieră intrare' : 'Barieră ieșire'}</span>
                <Badge tone={state === 'FAULT' ? 'amber' : open ? 'green' : 'neutral'}>{barrierLabels[state]}</Badge>
              </div>
              <div className={`barrier-illustration ${open ? 'is-open' : ''} ${state === 'FAULT' ? 'is-warning' : ''} ${state === 'UNKNOWN' ? 'is-unknown' : ''}`} aria-hidden="true">
                <div className="gate-post"><span /><i /></div><div className="gate-arm" /><div className="gate-floor" />
              </div>
              <div className="barrier-meta"><span>{barrier.nodeId} · {state === 'UNKNOWN' ? 'Poziție necunoscută' : barrier.feedback === 'measured' ? 'Poziție măsurată' : 'Poziție estimată'}</span><span className={barrier.obstacle && state !== 'UNKNOWN' ? 'barrier-warning' : ''}>{obstacleLabel}</span></div>
              <div className="barrier-presence"><Icon name="car" size={13} /><span>{presenceLabel}</span></div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Diagnostics({ snapshot }: { snapshot: ParkingSnapshot | null }) {
  const onlineCount = snapshot?.stations.filter((node) => isNodeAvailable(snapshot, node.id)).length;
  return (
    <section className="panel diagnostics-panel" aria-labelledby="diagnostics-title">
      <div className="panel-heading"><div><h2 id="diagnostics-title">Starea sistemului</h2>{snapshot && <p>{onlineCount} din {snapshot.stations.length} noduri disponibile</p>}</div></div>
      <BackendConnection />
      {snapshot && <div className="nodes-grid">
        {snapshot.stations.map((node) => {
          const available = isNodeAvailable(snapshot, node.id);
          return (
            <div className={`node-card ${available ? '' : 'unavailable'}`} key={node.id}>
              <div className="node-icon"><Icon name={node.id === 'G' ? 'signal' : 'chip'} size={18} /></div>
              <div className="node-copy">
                <div className="node-heading">
                  <strong>{node.id === 'G' ? 'Gateway' : `Stația ${node.id}`}</strong>
                  <span className={`node-dot ${available ? '' : 'off'}`} aria-hidden="true" />
                </div>
                <p>{node.role}{!available && node.ageMs != null && ` · Vechime: ${Math.floor(node.ageMs / 1000)} s`}</p>
              </div>
              <span className="node-status">{available ? 'Conectat' : 'Indisponibil'}</span>
            </div>
          );
        })}
      </div>}
    </section>
  );
}
