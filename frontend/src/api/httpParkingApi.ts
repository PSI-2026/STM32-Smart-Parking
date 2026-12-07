import type { LegacyTelemetry, ParkingApiState, ParkingSnapshot, ParkingSnapshotState } from './types';
import { assertTopology, validError, validLegacy, validSessionPage, validSnapshot } from './wire';

export function ageSnapshot(source: ParkingSnapshot, elapsed: number): ParkingSnapshot {
  const snapshot = structuredClone(source);
  const threshold = snapshot.staleAfterMs ?? 2000;
  const observations = [...snapshot.stations, ...snapshot.slots, ...snapshot.barriers];
  for (const item of observations) {
    if (item.ageMs != null) item.ageMs += Math.max(0, Math.ceil(elapsed));
    if (item.quality === 'valid' && (item.ageMs == null || item.ageMs >= threshold)) item.quality = 'stale';
  }
  const gateway = snapshot.stations.find(n => n.id === 'G');
  for (const node of snapshot.stations) {
    if (node.id !== 'G' && (gateway?.quality !== 'valid' || !gateway.online)) node.quality = 'unavailable';
    if (node.quality !== 'valid') node.online = false;
  }
  for (const item of [...snapshot.slots, ...snapshot.barriers]) {
    const station = snapshot.stations.find(n => n.id === item.nodeId);
    if (station?.quality !== 'valid' || !station.online) item.quality = 'unavailable';
    if (item.quality !== 'valid') {
      if ('occupied' in item) item.occupied = null;
      else { item.state = 'UNKNOWN'; item.obstacle = null; item.vehiclePresent = null; item.feedback = 'unknown'; }
    }
  }
  if (snapshot.slots.some(s => s.quality !== 'valid') && snapshot.capacity) {
    snapshot.capacity.available = null; snapshot.capacity.physicalOccupied = null;
  }
  return snapshot;
}

interface Options {
  fetch?: typeof fetch;
  now?: () => number;
  pollMs?: number;
  requestTimeoutMs?: number;
}

class AuthorizationRequired extends Error {}

export function createHttpParkingApi(options: Options = {}) {
  const request = options.fetch ?? fetch;
  const now = options.now ?? (() => performance.now());
  const pollMs = options.pollMs ?? 500;
  const requestTimeoutMs = options.requestTimeoutMs ?? 5000;
  let state: ParkingApiState = { status: 'loading', snapshot: null, hasCredential: false };
  let sample: ParkingSnapshot | null = null;
  let sampleStarted = 0;
  let token: string | null = '';
  let epoch = 0;
  let disposed = false;
  let inFlight: Promise<void> | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  const listeners = new Set<() => void>();
  const controllers = new Set<AbortController>();
  const publish = (next: ParkingSnapshotState) => {
    state = { ...next, hasCredential: Boolean(token) };
    listeners.forEach(listener => listener());
  };

  async function getJson(path: string, signal?: AbortSignal) {
    if (disposed || token === null) throw new DOMException('Accesul la API este închis.', 'AbortError');
    const controller = new AbortController(); controllers.add(controller);
    const deadline = setTimeout(() => controller.abort(), requestTimeoutMs);
    try {
      const requestSignal = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal;
      const response = await request('/api/v1' + path, { method: 'GET', signal: requestSignal, cache: 'no-store',
        headers: { Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
      if (response.status === 401) throw new AuthorizationRequired('Autentificare necesară.');
      const body: unknown = await response.json();
      if (!response.ok) {
        if (validError(body)) throw new Error(body.error.message);
        throw new Error('Răspuns API invalid.');
      }
      return body;
    } finally { clearTimeout(deadline); controllers.delete(controller); }
  }

  function refresh() {
    if (inFlight || disposed || token === null || state.status === 'unauthorized') return;
    const started = now(), generation = epoch;
    const pending = (async () => {
      try {
        const body = await getJson('/snapshot');
        if (!validSnapshot(body)) throw new Error('Snapshot incompatibil cu API v1.');
        assertTopology(body);
        if (generation !== epoch || disposed) return;
        sample = body; sampleStarted = started;
        publish({ status: 'online', snapshot: ageSnapshot(body, now() - started) });
      } catch (error) {
        if (generation !== epoch || disposed) return;
        sample = null;
        if (error instanceof AuthorizationRequired) {
          publish({ status: 'unauthorized', snapshot: null });
          return;
        }
        publish({ status: 'offline', snapshot: null,
          message: error instanceof Error && !(error instanceof TypeError || error instanceof DOMException)
            ? error.message : 'Datele backendului nu sunt disponibile.' });
      }
    })();
    inFlight = pending;
    void pending.finally(() => { if (inFlight === pending) inFlight = null; });
  }

  return {
    async readLegacyTelemetry(): Promise<LegacyTelemetry> {
      const generation = epoch;
      const body = await getJson('/diagnostics/legacy');
      if (generation !== epoch || disposed || !validLegacy(body)) throw new Error('Diagnostic v1 indisponibil.');
      if (body.quality === 'reported' && (!body.connected || !body.enabled || !body.selected || body.deviceKnown !== true
        || body.occupied === null || body.ageMs === null || body.ageMs >= body.staleAfterMs
        || body.rawRegisters === null || body.rawRegisters[0] !== body.unitId || body.rawRegisters[1] !== 256
        || body.rawRegisters[3] !== Number(body.occupied) || !(body.rawRegisters[5] & 1))) throw new Error('Diagnostic v1 incoerent.');
      return body;
    },
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (timer === null) {
        refresh();
        let lastPoll = now();
        timer = setInterval(() => {
          if (sample) publish({ status: 'online', snapshot: ageSnapshot(sample, now() - sampleStarted) });
          if (now() - lastPoll >= pollMs) { lastPoll = now(); refresh(); }
        }, Math.min(250, pollMs));
      }
      return () => { listeners.delete(listener); if (!listeners.size && timer !== null) { clearInterval(timer); timer = null; } };
    },
    refresh,
    async listSessions(cursor: string | null, signal?: AbortSignal) {
      if (disposed || token === null) throw new Error('Accesul la API este închis.');
      const generation = epoch;
      const query = new URLSearchParams({ limit: '20' });
      if (cursor !== null) query.set('cursor', cursor);
      const body = await getJson(`/sessions?${query}`, signal);
      signal?.throwIfAborted();
      if (disposed || generation !== epoch) throw new DOMException('Accesul la API s-a schimbat.', 'AbortError');
      if (!validSessionPage(body)) throw new Error('Istoric incompatibil cu API v1.');
      return body;
    },
    setAccessToken(value: string | null) {
      token = value?.trim() ?? null;
      epoch++;
      sample = null;
      inFlight = null;
      controllers.forEach(controller => controller.abort());
      publish({ status: token === null ? 'idle' : 'loading', snapshot: null });
      if (token !== null) refresh();
    },
    dispose() { disposed = true; if (timer !== null) clearInterval(timer); timer = null; listeners.clear(); controllers.forEach(c => c.abort()); },
  };
}
