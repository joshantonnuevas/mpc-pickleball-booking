import { useState } from 'react';
import { api } from '../api.js';
import { useLoader } from '../hooks.js';
import { ErrorBox, Modal, Spinner, StatusBadge } from '../components/ui.jsx';
import { formatDateLong, formatPeso, formatRange, plural, SOURCE_LABEL } from '../format.js';

const ACTIONS = {
  confirm: { label: 'Confirm whole request', done: 'confirmed' },
  decline: { label: 'Decline request', done: 'declined', ask: 'Decline this request? Its hours will be released for other players.' },
  cancel: { label: 'Cancel booking', done: 'cancelled', ask: 'Cancel this confirmed booking? Its hours will be released for other players.' },
};

export default function BookingDrawer({ id, onClose, onChanged }) {
  const b = useLoader(() => api.get(`/staff/bookings/${id}`), [id]);
  const [asking, setAsking] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function run(action) {
    setBusy(true);
    setError(null);
    try {
      const updated = await api.post(`/staff/bookings/${id}/${action}`);
      b.setData(updated);
      setAsking(null);
      onChanged(`${updated.reference} ${ACTIONS[action].done}.`);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const d = b.data;
  const byCourt = {};
  for (const s of d?.slots || []) (byCourt[s.courtName] ||= []).push(s);

  return (
    <Modal variant="drawer" onClose={onClose} labelledBy="booking-title">
      {!d && b.loading && <Spinner />}
      <ErrorBox error={b.error} onRetry={b.reload} />
      {d && (
        <>
          <StatusBadge status={d.status}>{d.status === 'pending' ? 'Pending request' : undefined}</StatusBadge>
          <h2 id="booking-title" className="modal__title">{d.player_name}</h2>
          <p className="muted">{d.reference} · <a href={`tel:${d.mobile}`}>{d.mobile}</a> · {SOURCE_LABEL[d.source]}</p>
          <p className="muted small">{formatDateLong(d.date)}</p>
          {Object.entries(byCourt).map(([court, slots]) => (
            <div key={court} className="drawer-court">
              <div className="drawer-court__head"><strong>{court}</strong><span className="muted small">{plural(slots.length, 'hour')}</span></div>
              {slots.map((s) => (
                <div key={s.hour} className="drawer-line"><span>{formatRange(s.hour, s.hour + 1)}</span><span className="muted small">{formatPeso(s.rate)}/hr</span><strong>{formatPeso(s.rate)}</strong></div>
              ))}
              <div className="drawer-line drawer-line--sub"><span>{court} subtotal</span><strong>{formatPeso(slots.reduce((n, s) => n + s.rate, 0))}</strong></div>
            </div>
          ))}
          {d.items.length > 0 && (
            <div className="drawer-court">
              <div className="drawer-court__head"><strong>Equipment and extras</strong></div>
              {d.items.map((i) => <div key={i.equipmentId} className="drawer-line"><span>{i.name} × {i.qty}</span><span className="muted small">{formatPeso(i.unitPrice)} each</span><strong>{formatPeso(i.lineTotal)}</strong></div>)}
            </div>
          )}
          <div className="grand-total grand-total--light">
            <span>{plural(d.slots.length, 'court-hour')} · Court {formatPeso(d.court_total)}{d.equipment_total ? ` · Extras ${formatPeso(d.equipment_total)}` : ''}</span>
            <strong>{formatPeso(d.total)}</strong>
          </div>
          <p className="muted small">Quoted at submission. Later rate changes don’t affect this total.</p>
          {error && <p className="alert alert--error" role="alert">{error}</p>}

          {asking ? (
            <div className="confirm-box" role="alertdialog" aria-label="Confirm action">
              <p>{ACTIONS[asking].ask}</p>
              <div className="row-gap">
                <button type="button" className="btn btn--danger" onClick={() => run(asking)} disabled={busy}>Yes, {asking}</button>
                <button type="button" className="btn btn--outline" onClick={() => setAsking(null)}>Go back</button>
              </div>
            </div>
          ) : (
            <div className="drawer-actions">
              {d.status === 'pending' && <>
                <button type="button" className="btn btn--primary" onClick={() => run('confirm')} disabled={busy}>{ACTIONS.confirm.label}</button>
                <button type="button" className="btn btn--danger-outline" onClick={() => setAsking('decline')} disabled={busy}>{ACTIONS.decline.label}</button>
              </>}
              {d.status === 'confirmed' && <button type="button" className="btn btn--danger-outline" onClick={() => setAsking('cancel')} disabled={busy}>{ACTIONS.cancel.label}</button>}
              {['declined', 'cancelled'].includes(d.status) && <p className="muted">This request is closed and its hours were released.</p>}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
