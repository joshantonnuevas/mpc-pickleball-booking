import { useState } from 'react';
import { api } from '../api.js';
import { useVenue } from '../VenueContext.jsx';
import { Field, HOUR_OPTIONS, Modal } from '../components/ui.jsx';
import { formatHour, plural } from '../format.js';

const REASONS = ['Maintenance', 'Private event', 'Tournament', 'Weather', 'Other'];

export default function BlockTimeModal({ preset, onClose, onSaved }) {
  const { courts } = useVenue();
  const [f, setF] = useState({ courtId: courts[courts.length - 1]?.id, date: preset.date, startHour: 12, endHour: 14, reason: 'Maintenance' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const hours = Math.max(0, f.endHour - f.startHour);

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try { await api.post('/staff/blocks', f); onSaved(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  const num = (k) => (e) => setF({ ...f, [k]: Number(e.target.value) });

  return (
    <Modal title="Block time" eyebrow="Temporary closure" onClose={onClose}>
      <form onSubmit={save} className="form-grid">
        <Field label="Court">{(p) => <select {...p} className="input" value={f.courtId} onChange={num('courtId')}>{courts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}</Field>
        <Field label="Date">{(p) => <input {...p} type="date" className="input" value={f.date} onChange={(e) => e.target.value && setF({ ...f, date: e.target.value })} />}</Field>
        <Field label="Starts">{(p) => <select {...p} className="input" value={f.startHour} onChange={num('startHour')}>{HOUR_OPTIONS.map((h) => <option key={h} value={h}>{formatHour(h)}</option>)}</select>}</Field>
        <Field label="Ends">{(p) => <select {...p} className="input" value={f.endHour} onChange={num('endHour')}>{HOUR_OPTIONS.map((h) => h + 1).map((h) => <option key={h} value={h}>{formatHour(h)}{h === 24 ? ' (midnight)' : ''}</option>)}</select>}</Field>
        <Field label="Reason">{(p) => <select {...p} className="input" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })}>{REASONS.map((r) => <option key={r}>{r}</option>)}</select>}</Field>
        {error && <p className="alert alert--error form-grid__full" role="alert">{error}</p>}
        <button className="btn btn--primary btn--block form-grid__full" disabled={busy || hours < 1}>{hours < 1 ? 'End must be after start' : `Block ${plural(hours, 'hour')}`}</button>
      </form>
    </Modal>
  );
}
