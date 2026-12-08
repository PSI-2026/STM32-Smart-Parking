import { afterEach, describe, expect, it, vi } from 'vitest';
import unknown from '../../../backend/contracts/examples/snapshot-unknown.json';
import { ageSnapshot, createHttpParkingApi } from './httpParkingApi';
import { getSlotState } from './selectors';
import type { ParkingSnapshot } from './types';

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const wait = () => new Promise(resolve => setTimeout(resolve, 10));
afterEach(() => { vi.useRealTimers(); });

describe('HTTP ParkingApi', () => {
  it('reads authenticated v1 diagnostics without inventing distributed capacity', async () => {
    const diagnostic = { profile: 'hybrid-v1-readonly', selected: true, enabled: true, readOnly: true,
      unitId: 1, protocolVersion: 256, connected: true, quality: 'reported', observedAt: 1800000000000,
      ageMs: 10, staleAfterMs: 2000, deviceHealth: 1, physicalSlotId: 1, deviceKnown: true,
      occupied: false, rawRegisters: [1, 256, 1, 0, 0, 1], freshnessGuarantee: 'communication-only', message: 'v1' };
    let legacyResponse = diagnostic;
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async path =>
      json(path === '/api/v1/snapshot' ? unknown : legacyResponse));
    const api = createHttpParkingApi({ fetch: fetcher });
    api.setAccessToken('readonly-token');
    await vi.waitFor(() => expect(api.getSnapshot().status).toBe('online'));
    expect((await api.readLegacyTelemetry()).occupied).toBe(false);
    const call = fetcher.mock.calls.find(([path]) => path === '/api/v1/diagnostics/legacy');
    expect(call).toBeDefined();
    expect(new Headers(call?.[1]?.headers).get('Authorization')).toBe('Bearer readonly-token');
    expect(api.getSnapshot().snapshot?.capacity?.available).toBeNull();
    for (const change of [{ ageMs: 2000 }, { rawRegisters: [1, 256, 1, 1, 1, 1] }, { deviceKnown: false }]) {
      legacyResponse = { ...diagnostic, ...change };
      await expect(api.readLegacyTelemetry()).rejects.toThrow();
    }
    api.dispose();
  });
  it('starts unknown and uses protected HTTP snapshots instead of local demo data', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(json(unknown));
    const api = createHttpParkingApi({ fetch: fetcher });
    expect(api.getSnapshot()).toEqual({ status: 'loading', snapshot: null, hasCredential: false });
    api.setAccessToken('runtime-token');
    const unsubscribe = api.subscribe(() => {});
    await wait();
    expect(api.getSnapshot().status).toBe('online');
    expect(api.getSnapshot().snapshot?.mode).toBe('hardware');
    expect(fetcher.mock.calls.every(([, options]) => options?.method === 'GET')).toBe(true);
    expect(new Headers(fetcher.mock.calls[0][1]?.headers).get('Authorization')).toBe('Bearer runtime-token');
    unsubscribe(); api.dispose();
  });

  it('does not publish malformed or incomplete snapshot data', async () => {
    const api = createHttpParkingApi({ fetch: vi.fn<typeof fetch>().mockResolvedValue(json({ ...unknown, slots: [] })) });
    api.refresh(); await wait();
    expect(api.getSnapshot()).toMatchObject({ status: 'offline', snapshot: null });
    api.dispose();
  });

  it('loads history with the runtime token and encodes the server cursor', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => url === '/api/v1/snapshot'
      ? json(unknown)
      : json({ items: [], nextCursor: null }));
    const api = createHttpParkingApi({ fetch: fetcher });
    api.setAccessToken('history-token');

    await expect(api.listSessions('opaque+cursor')).resolves.toEqual({ items: [], nextCursor: null });
    const pageCall = fetcher.mock.calls.find(([url]) => url === '/api/v1/sessions?limit=20&cursor=opaque%2Bcursor');
    expect(pageCall).toBeDefined();
    expect(new Headers(pageCall?.[1]?.headers).get('Authorization')).toBe('Bearer history-token');
    api.dispose();
  });

  it('rejects an invalid history response and discards results from a previous login', async () => {
    let resolvePage!: (response: Response) => void;
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json({ items: [{ id: 'incomplete' }], nextCursor: null }))
      .mockImplementationOnce(() => new Promise(resolve => { resolvePage = resolve; }))
      .mockImplementation(async () => json(unknown));
    const api = createHttpParkingApi({ fetch: fetcher });

    await expect(api.listSessions(null)).rejects.toThrow('Istoric incompatibil');
    const pendingHistory = api.listSessions(null);
    api.setAccessToken('different-token');
    resolvePage(json({ items: [], nextCursor: null }));
    await expect(pendingHistory).rejects.toMatchObject({ name: 'AbortError' });
    api.dispose();
  });

  it('preserves the synchronous cache reference until publication and prevents overlapping polls', async () => {
    let resolve!: (response: Response) => void;
    const fetcher = vi.fn<typeof fetch>().mockImplementation(() => new Promise(r => { resolve = r; }));
    const api = createHttpParkingApi({ fetch: fetcher });
    const before = api.getSnapshot();
    api.refresh(); api.refresh();
    expect(api.getSnapshot()).toBe(before);
    expect(fetcher).toHaveBeenCalledTimes(1);
    resolve(json(unknown)); await wait();
    expect(api.getSnapshot()).not.toBe(before);
    api.dispose();
  });

  it('expires cached samples locally, independently of browser/server wall clock skew', () => {
    const source = structuredClone(unknown) as ParkingSnapshot;
    source.stations.forEach(s => Object.assign(s, { online: true, quality: 'valid', ageMs: 1500, updatedAt: 999999999 }));
    source.slots.forEach(s => Object.assign(s, { occupied: false, quality: 'valid', ageMs: 1500 }));
    source.capacity = { available: 4, physicalOccupied: 0, outstandingClaims: 0, reconciliationRequired: false };
    const aged = ageSnapshot(source, 600);
    expect(aged.capacity?.available).toBeNull();
    expect(aged.slots.every(s => s.occupied === null)).toBe(true);
    expect(getSlotState(aged, aged.slots[0], 0)).toBe('unknown');
  });

  it('clears the previous snapshot on access errors and resumes when the backend responds', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json(unknown))
      .mockResolvedValueOnce(json({ error: { code: 'FORBIDDEN', message: 'Acces refuzat', retryable: false } }, 403))
      .mockResolvedValueOnce(json(unknown));
    const api = createHttpParkingApi({ fetch: fetcher });
    api.refresh(); await wait();
    expect(api.getSnapshot().status).toBe('online');
    api.refresh(); await wait();
    expect(api.getSnapshot()).toEqual({ status: 'offline', snapshot: null, hasCredential: false, message: 'Acces refuzat' });
    api.refresh(); await wait();
    expect(api.getSnapshot().status).toBe('online');
    api.dispose();
  });

  it('cleans up polling when the last subscriber leaves', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => json(unknown));
    const api = createHttpParkingApi({ fetch: fetcher, now: () => Date.now() });
    const unsubscribe = api.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(600);
    unsubscribe(); const calls = fetcher.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetcher.mock.calls.length).toBe(calls);
    api.dispose();
  });

  it('pauses after a 401 and on disconnect, and resumes with a new token', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json({ error: { code: 'UNAUTHORIZED', message: 'Autentificare necesară', retryable: false } }, 401))
      .mockImplementation(async () => json(unknown));
    const api = createHttpParkingApi({ fetch: fetcher, now: () => Date.now() });
    const unsubscribe = api.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(1500);
    expect(api.getSnapshot()).toEqual({ status: 'unauthorized', snapshot: null, hasCredential: false });
    expect(fetcher).toHaveBeenCalledTimes(1);

    api.setAccessToken('runtime-token');
    await vi.advanceTimersByTimeAsync(10);
    expect(api.getSnapshot().status).toBe('online');
    const calls = fetcher.mock.calls.length;
    api.setAccessToken(null);
    await vi.advanceTimersByTimeAsync(1500);
    expect(api.getSnapshot()).toEqual({ status: 'idle', snapshot: null, hasCredential: false });
    expect(fetcher).toHaveBeenCalledTimes(calls);
    unsubscribe(); api.dispose();
  });

  it('cancels logout requests, ignores late snapshots, and allows a new credential', async () => {
    vi.useFakeTimers();
    let resolveBeforeLogin!: (response: Response) => void;
    let resolveAfterLogin!: (response: Response) => void;
    const fetcher = vi.fn<typeof fetch>()
      .mockImplementationOnce(() => new Promise(resolve => { resolveBeforeLogin = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveAfterLogin = resolve; }))
      .mockImplementation(async () => json(unknown));
    const api = createHttpParkingApi({ fetch: fetcher, now: () => Date.now() });
    api.setAccessToken('old-token');
    const unsubscribe = api.subscribe(() => {});
    try {
      expect(api.getSnapshot()).toEqual({ status: 'loading', snapshot: null, hasCredential: true });
      const firstSignal = fetcher.mock.calls[0][1]?.signal;
      api.setAccessToken(null);
      expect(firstSignal?.aborted).toBe(true);
      resolveBeforeLogin(json(unknown));
      await vi.advanceTimersByTimeAsync(1500);
      expect(api.getSnapshot()).toEqual({ status: 'idle', snapshot: null, hasCredential: false });
      await expect(api.readLegacyTelemetry()).rejects.toMatchObject({ name: 'AbortError' });
      expect(fetcher).toHaveBeenCalledTimes(1);

      api.setAccessToken('old-token');
      const secondSignal = fetcher.mock.calls[1][1]?.signal;
      api.setAccessToken(null);
      expect(secondSignal?.aborted).toBe(true);
      api.setAccessToken('new-token');
      await vi.advanceTimersByTimeAsync(10);
      const authenticated = api.getSnapshot();
      expect(authenticated).toMatchObject({ status: 'online', hasCredential: true });
      resolveAfterLogin(json(unknown));
      await vi.advanceTimersByTimeAsync(10);
      expect(api.getSnapshot()).toBe(authenticated);
      expect(fetcher.mock.calls.map(([, options]) => new Headers(options?.headers).get('Authorization')))
        .toEqual(['Bearer old-token', 'Bearer old-token', 'Bearer new-token']);
    } finally {
      unsubscribe();
      api.dispose();
    }
  });
});
