'use client';
import { Dialog } from 'primereact/dialog';
import { Toast } from 'primereact/toast';
import { createContext, ReactNode, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { Button } from './bits';

export function Overlay({ open, onClose, title, children, footer, side, width }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; side?: 'right' | 'left'; width?: string }) {
  return (
    <Dialog visible={open} onHide={onClose} header={title} footer={footer} modal draggable={false} resizable={false} dismissableMask blockScroll closeOnEscape ariaCloseIconLabel="Close" style={width ? { width } : undefined}
      pt={{ mask: { className: side ? `p-overlay p-overlay-${side}` : 'p-overlay' }, root: { className: side ? `p-drawer${side === 'left' ? ' p-drawer-left' : ''}` : 'p-dialog-box' } }}>{children}</Dialog>
  );
}
interface Question { title: string; body?: ReactNode; action: string; danger?: boolean; reason?: boolean | string }
interface Desk { toast(message: string, tone?: 'good' | 'bad' | 'info', detail?: string): void; ask(q: Question): Promise<{ reason?: string } | null> }
const Context = createContext<Desk | null>(null);
export function useDesk(): Desk { const d = useContext(Context); if (!d) throw new Error('DeskProvider is missing'); return d; }

/** One place for short confirmations and results. */
export function DeskProvider({ children }: { children: ReactNode }) {
  const toasts = useRef<Toast>(null); const [q, setQ] = useState<(Question & { done: (v: { reason?: string } | null) => void }) | null>(null); const [reason, setReason] = useState(''); const [missing, setMissing] = useState(false);
  const toast = useCallback<Desk['toast']>((message, tone = 'good', detail) => toasts.current?.show({ severity: tone === 'bad' ? 'error' : tone === 'info' ? 'info' : 'success', summary: message, detail, life: tone === 'bad' ? 9000 : 4500 }), []);
  const ask = useCallback<Desk['ask']>((x) => new Promise((done) => { setReason(''); setMissing(false); setQ({ ...x, done }); }), []);
  const finish = (v: { reason?: string } | null) => { q?.done(v); setQ(null); };
  const confirm = () => { if (q?.reason && !reason.trim()) { setMissing(true); return; } finish({ reason: reason.trim() || undefined }); };
  return (
    <Context.Provider value={useMemo(() => ({ toast, ask }), [toast, ask])}>
      {children}
      <Toast ref={toasts} position="bottom-right" />
      <Overlay open={!!q} onClose={() => finish(null)} title={q?.title ?? ''} footer={<><Button onClick={() => finish(null)}>Keep as it is</Button><Button tone={q?.danger ? 'danger' : 'primary'} onClick={confirm}>{q?.action}</Button></>}>
        <div className="grid gap-4">{q?.body && <div className="text-ink-2">{q.body}</div>}
          {q?.reason && <div className="field"><label htmlFor="ask-reason">{typeof q.reason === 'string' ? q.reason : 'Reason'}</label><textarea id="ask-reason" className="input" maxLength={500} value={reason} aria-invalid={missing} aria-describedby={missing ? 'ask-error' : undefined} onChange={(e) => { setReason(e.target.value); setMissing(false); }} />{missing && <p id="ask-error" className="error">Write a short reason. The other side will see it.</p>}</div>}
        </div>
      </Overlay>
    </Context.Provider>
  );
}
