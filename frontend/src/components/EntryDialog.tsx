import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Icon } from './Icon';

export function EntryDialog({ onClose, onEnter, pending, blocked = false }: {
  onClose: () => void;
  onEnter: () => Promise<boolean>;
  pending: boolean;
  blocked?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || blocked) return;
    setError('');
    if (await onEnter()) onClose();
    else setError('Intrarea nu a fost confirmată. Verifică mesajul și starea sistemului.');
  }
  return <dialog ref={dialog} className="entry-dialog" aria-labelledby="entry-title" onCancel={(event) => { if (pending) event.preventDefault(); else onClose(); }}>
    <div className="dialog-heading"><span className="dialog-icon"><Icon name="car" size={25} /></span><button className="icon-button" aria-label="Închide confirmarea" onClick={onClose} disabled={pending}><Icon name="close" /></button></div>
    <h2 id="entry-title">Confirmă intrarea</h2>
    <p>Se va crea o sesiune nouă de parcare.</p>
    <form onSubmit={submit}>
      {error && <p id="entry-error" className="form-error" role="alert">{error}</p>}
      <div className="dialog-note"><Icon name="info" size={17} /><span>Comanda este trimisă backendului. În modul hardware poate acționa bariera fizică. Plata este simulată.</span></div>
      <button className="button primary dialog-submit" disabled={pending || blocked}>{pending ? 'Se confirmă intrarea…' : 'Autorizează intrarea'}<Icon name="arrow" size={18} /></button>
    </form>
  </dialog>;
}
