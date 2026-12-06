import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { parkingApi } from '../api';
import { getBarrierState, getOccupancy, isNodeAvailable } from '../api/selectors';
import type { ParkingAction, ParkingSession, ParkingSnapshot, SessionPage } from '../api/types';
import { duration, money, time } from '../lib/format';
import { Icon } from './Icon';

const labels: Record<ParkingSession['status'], string> = {
  pending_entry: 'Intrare în așteptare', active: 'Neplătit', paid: 'Plătit · demo',
  pending_exit: 'Ieșire în așteptare', completed: 'Încheiată', cancelled: 'Anulată',
};
const historyDate = new Intl.DateTimeFormat('ro-RO', { dateStyle: 'short', timeStyle: 'short' });

function matchesSearch(session: ParkingSession, search: string) {
  const query = search.trim().toUpperCase();
  return session.id.toUpperCase().includes(query) || (session.slotId !== null && `P0${session.slotId}` === query);
}

function isClosed(session: ParkingSession) {
  return session.status === 'completed' || session.status === 'cancelled';
}

export function SessionsPanel({ snapshot, search, setSearch, filter, setFilter, pending, send }: {
  snapshot: ParkingSnapshot; search: string; setSearch: (value: string) => void;
  filter: 'active' | 'history'; setFilter: (value: 'active' | 'history') => void;
  pending: boolean; send: (action: ParkingAction) => Promise<boolean>;
}) {
  const currentSessions = snapshot.sessions.filter(session => !isClosed(session) && matchesSearch(session, search));
  const history = filter === 'history';
  const barrier = snapshot.barriers.find(item => item.id === 'exit')!;
  const canExit = (session: ParkingSession) => !pending && session.status === 'paid' && snapshot.apiConnection === 'online'
    && isNodeAvailable(snapshot, 'S4') && getBarrierState(snapshot, barrier) === 'CLOSED'
    && barrier.obstacle === false && getOccupancy(snapshot).unknown === 0;
  return <section className="panel sessions-panel" aria-labelledby="sessions-title">
    <div className="panel-heading sessions-heading">
      <div className="sessions-heading-copy">
        <h2 id="sessions-title" tabIndex={-1}>Sesiuni de parcare</h2>
        <p>Tarif backend: {snapshot.mode === 'unknown' ? '—' : money(snapshot.hourlyRateBani)} / oră. Plata este simulată.</p>
      </div>
      <div className="sessions-toolbar">
        <div className="segmented-control" aria-label="Filtrare sesiuni">
          <button aria-pressed={filter === 'active'} onClick={() => setFilter('active')}>Curente</button>
          <button aria-pressed={history} onClick={() => setFilter('history')}>Istoric</button>
        </div>
        <label className="search-field"><Icon name="search" size={17} />
          <input aria-label="Caută după codul sesiunii sau loc" value={search} onChange={event => setSearch(event.target.value)} placeholder="Caută cod sau loc…" />
        </label>
      </div>
    </div>
    {history ? (
      snapshot.apiConnection === 'online'
        ? <SessionHistory search={search} />
        : <div className="table-footer" role="status">Conectează API-ul pentru a vedea istoricul.</div>
    ) : currentSessions.length ? (
      <SessionTable sessions={currentSessions} snapshotTime={snapshot.updatedAt} renderAction={session => {
        if (session.status === 'active') return (
          <button className="button small secondary" disabled={pending || snapshot.apiConnection !== 'online'}
            onClick={() => void send({ type: 'pay', sessionId: session.id })}>Plată demo</button>
        );
        if (session.status === 'paid') return (
          <button className="button small exit-button" disabled={!canExit(session)}
            onClick={() => void send({ type: 'exit', sessionId: session.id })}>Autorizează ieșirea</button>
        );
        return labels[session.status];
      }} />
    ) : (
      <div className="empty-state"><strong>{search.trim() ? 'Nicio sesiune curentă pentru această căutare' : 'Nicio sesiune curentă'}</strong></div>
    )}
  </section>;
}

function SessionTable({ sessions, snapshotTime, renderAction }: {
  sessions: ParkingSession[];
  snapshotTime?: number;
  renderAction?: (session: ParkingSession) => ReactNode;
}) {
  const history = renderAction === undefined;
  return <div className="table-scroll">
    <table>
      <thead><tr><th>SESIUNE</th><th>LOC</th><th>INTRARE / DURATĂ</th><th>DE PLATĂ</th><th>STARE</th><th>{history ? 'IEȘIRE' : 'ACȚIUNE'}</th></tr></thead>
      <tbody>{sessions.map(session => {
        const end = session.exitedAt ?? snapshotTime;
        const enteredAt = history && session.enteredAt !== null ? historyDate.format(session.enteredAt) : time(session.enteredAt);
        return <tr key={session.id}>
          <td><code title={session.id}>{session.id.slice(0, 8).toUpperCase()}</code></td>
          <td>{session.slotId === null ? 'Neatribuit' : `P0${session.slotId}`}</td>
          <td>{enteredAt}{session.enteredAt !== null && end !== undefined && <div className="table-sub">{duration(session.enteredAt, end)}</div>}</td>
          <td>
            {money(session.amountDueBani)}
            {session.paidBani > 0 && <div className="table-sub">Achitat: {money(session.paidBani)}</div>}
          </td>
          <td><span className="badge">{labels[session.status]}</span></td>
          <td>{renderAction ? renderAction(session) : session.exitedAt === null ? '—' : historyDate.format(session.exitedAt)}</td>
        </tr>;
      })}</tbody>
    </table>
  </div>;
}

function SessionHistory({ search }: { search: string }) {
  const [page, setPage] = useState<SessionPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController | null>(null);

  const loadPage = useCallback(async (cursor: string | null) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setFailed(false);
    try {
      const next = await parkingApi.listSessions(cursor, controller.signal);
      const items = next.items.filter(isClosed);
      if (!controller.signal.aborted) {
        setPage(previous => ({ items: cursor === null ? items : [...(previous?.items ?? []), ...items], nextCursor: next.nextCursor }));
      }
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadPage(null);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [loadPage]);

  const sessions = page?.items.filter(session => matchesSearch(session, search)) ?? [];
  const nextCursor = page?.nextCursor ?? null;
  return <>
    {sessions.length ? <SessionTable sessions={sessions} /> : !loading && page && (
      <div className="empty-state"><strong>{search.trim() ? 'Nicio sesiune pentru această căutare' : 'Nicio sesiune încheiată sau anulată'}</strong>
        {nextCursor !== null && <p>Poți încărca pagini mai vechi.</p>}
      </div>
    )}
    {(loading || failed || nextCursor !== null) && <div className="table-footer session-history-footer">
      {loading && <span role="status">Se încarcă istoricul…</span>}
      {failed && <span role="status">Istoricul nu a putut fi încărcat.</span>}
      {!loading && !failed && search.trim() && <span>Căutarea se aplică paginilor încărcate.</span>}
      {!loading && (failed || nextCursor !== null) && <button className="button secondary small" onClick={() => void loadPage(nextCursor)}>
        {failed ? 'Reîncearcă' : 'Arată mai multe sesiuni'}
      </button>}
    </div>}
  </>;
}
