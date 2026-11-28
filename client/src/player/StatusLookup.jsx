// Look up any request (court, Open Play or coaching) by reference + mobile.
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Field, Modal, StatusBadge } from '../components/ui.jsx';
import { formatDateLong, formatPeso, formatRange, SESSION_TYPE_LABEL } from '../format.js';

const EXPLAIN = {
  pending: 'Staff haven’t reviewed this request yet. Your times are held while it’s pending.',
  confirmed: 'You’re all set. See you on court!',
  declined: 'The venue couldn’t accept this request. The times have been released.',
  cancelled: 'This booking was cancelled by the venue. The times have been released.',
  waitlisted: 'The session is full. You’ll be moved up if a spot opens.',
  checked_in: 'You’ve been checked in. Enjoy your game!',
  released: 'This spot was released and is no longer reserved for you.',
};

function lastRef() {
  try { return JSON.parse(localStorage.getItem('mpc:lastRef')) || {}; } catch { return {}; }
}

export default function StatusLookup({ initial, onClose }) {
  const seed = initial.reference ? initial : lastRef();
  const [form, setForm] = useState({ reference: seed.reference || '', mobile: seed.mobile || '' });
  const [state, setState] = useState({ loading: false, error: null, data: null });

  async function lookup(e) {
    e?.preventDefault();
    if (!form.reference.trim() || !form.mobile.trim()) {
      setState({ loading: false, data: null, error: { message: 'Enter both your reference and mobile number.' } });
      return;
    }
    setState({ loading: true, error: null, data: null });
    try {
      setState({ loading: false, error: null, data: await api.post('/lookup', form) });
    } catch (error) {
      setState({ loading: false, error, data: null });
    }
  }
  // Auto-run when opened straight from a confirmation.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (initial.reference && initial.mobile) lookup(); }, []);

  const d = state.data;
  return (
    <Modal title="Check booking status" eyebrow="Your request" onClose={onClose}>
      <form onSubmit={lookup} className="lookup-form" noValidate>
        <Field label="Booking reference">
          {(p) => <input {...p} className="input" placeholder="e.g. MPC-1001" autoCapitalize="characters" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} />}
        </Field>
        <Field label="Mobile number used">
          {(p) => <input {...p} className="input" type="tel" inputMode="tel" placeholder="09XXXXXXXXX" value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} />}
        </Field>
        <button type="submit" className="btn btn--primary btn--block" disabled={state.loading}>{state.loading ? 'Checking…' : 'Check status'}</button>
      </form>
      <div aria-live="polite">
        {state.error && <p className="alert alert--error" role="alert">{state.error.message}</p>}
        {d && (
          <div className="lookup-result">
            <div className="lookup-result__head">
              <strong>{d.reference}</strong>
              <StatusBadge status={d.status} />
            </div>
            <p className="muted">{EXPLAIN[d.status]}{d.waitlistPosition ? ` You’re #${d.waitlistPosition} on the waitlist.` : ''}</p>
            {d.kind === 'court' ? (
              <>
                <p><strong>{formatDateLong(d.date)}</strong></p>
                <ul className="plain-list">
                  {d.slots.map((s) => <li key={`${s.courtId}-${s.hour}`}><span>{s.courtName} · {formatRange(s.hour, s.hour + 1)}</span><span>{formatPeso(s.rate)}</span></li>)}
                  {d.items.map((i) => <li key={i.equipmentId}><span>{i.name} × {i.qty}</span><span>{formatPeso(i.lineTotal)}</span></li>)}
                </ul>
                <div className="grand-total grand-total--light"><span>Quoted total</span><strong>{formatPeso(d.total)}</strong></div>
              </>
            ) : (
              <>
                <p><strong>{d.title}</strong> · {SESSION_TYPE_LABEL[d.sessionType]}</p>
                <p className="muted">{formatDateLong(d.date)} · {formatRange(d.startHour, d.endHour)} · {d.courtName}{d.coach ? ` · ${d.coach}` : ''}</p>
                {d.sessionCancelled && <p className="alert alert--warn">This session was cancelled by the venue.</p>}
                <div className="grand-total grand-total--light"><span>Fee</span><strong>{formatPeso(d.fee)}</strong></div>
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
