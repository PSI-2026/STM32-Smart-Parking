import { useEffect, useRef, useState } from 'react';
import { parkingApi } from '../api';
import type { ParkingApiState } from '../api/types';
import { Icon } from './Icon';
import './ApiAccess.css';

export function ApiAccess({ api }: { api: ParkingApiState }) {
  const [token, setToken] = useState('');
  const [attempt, setAttempt] = useState<'token' | 'anonymous' | null>(null);
  const tokenInput = useRef<HTMLInputElement>(null);
  const connecting = api.status === 'loading' && attempt !== null;
  const rejected = api.status === 'unauthorized' && attempt === 'token';

  useEffect(() => {
    if (api.status === 'idle') {
      setToken('');
      setAttempt(null);
      tokenInput.current?.focus();
    }
  }, [api.status]);

  if (api.status === 'online') return null;

  const message = rejected ? 'Tokenul nu a fost acceptat. Verifică-l și încearcă din nou.'
    : api.status === 'offline' ? api.message
    : connecting ? 'Se verifică accesul la backend.' : 'Introdu tokenul pentru a vedea datele parcării.';

  return <section className="panel api-access" aria-label="Acces backend">
    <h2>Conectare la backend</h2>
    <form onSubmit={event => {
      event.preventDefault();
      if (connecting) return;
      setAttempt(token.trim() ? 'token' : 'anonymous');
      parkingApi.setAccessToken(token);
      setToken('');
    }}>
      <label htmlFor="access-token">
        Token de acces
        <input ref={tokenInput} id="access-token" type="password" autoComplete="off" value={token}
          onChange={event => setToken(event.target.value)} disabled={connecting}
          aria-describedby="access-message" aria-invalid={rejected || undefined} />
      </label>
      <button className="button primary small" type="submit" disabled={connecting}>{connecting ? 'Se conectează…' : 'Conectează'}</button>
    </form>
    <p id="access-message" role="status" className={rejected ? 'api-access-error' : undefined}>{message}</p>
  </section>;
}

export function ApiAccessMenu({ connected }: { connected: boolean }) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function closeOnOutsideClick(event: PointerEvent) {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', closeOnOutsideClick);
    return () => document.removeEventListener('pointerdown', closeOnOutsideClick);
  }, [open]);

  return <div ref={menu} className="api-access-menu"
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !open) return;
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    }}>
    <button ref={trigger} type="button" className="api-access-status" aria-expanded={open} aria-controls="api-access-actions"
      onClick={() => setOpen(previous => !previous)}>
      {connected && <span className="api-access-dot" aria-hidden="true" />}
      {connected ? 'Backend conectat' : 'Acces backend'}<Icon name="chevronDown" size={13} />
    </button>
    <div id="api-access-actions" className="api-access-actions" hidden={!open}>
      <button type="button" onClick={() => parkingApi.setAccessToken(null)}>Deconectează</button>
    </div>
  </div>;
}
