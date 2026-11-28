// Staff manual booking (walk-in / phone / Messenger). Saved as confirmed and
// checked against the same shared availability as player requests.
import { useState } from 'react';
import { api } from '../api.js';
import { useLoader } from '../hooks.js';
import { useVenue } from '../VenueContext.jsx';
import { Field, Modal, Spinner } from '../components/ui.jsx';
import { formatHour, formatPeso, plural } from '../format.js';

export default function AddBookingModal({ preset, onClose, onSaved }) {
  const { courts: venueCourts } = useVenue();
  const [courtId, setCourtId] = useState(preset.courtId || venueCourts[0]?.id);
  const [date, setDate] = useState(preset.date);
  const [hours, setHours] = useState(preset.hour !== undefined ? [preset.hour] : []);
  const [form, setForm] = useState({ name: '', mobile: '', source: 'walk_in' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const avail = useLoader(() => api.get(`/availability?date=${date}`), [date]);
  const court = avail.data?.courts.find((c) => c.id === Number(courtId));

  const changeCourtOrDate = (fn) => { fn(); setHours([]); setError(null); };
  const toggle = (h) => setHours((cur) => (cur.includes(h) ? cur.filter((x) => x !== h) : [...cur, h]));

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post('/staff/bookings', { date, ...form, slots: hours.map((hour) => ({ courtId: Number(courtId), hour })) });
      onSaved(r);
    } catch (err) {
      const problems = err.details?.quote?.problems;
      setError(problems?.length ? `${err.message} ${problems.map((p) => `${p.label}: ${p.reason}`).join('; ')}` : err.message);
      avail.reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Add booking" eyebrow="New confirmed booking" onClose={onClose}>
      <form onSubmit={save} className="form-grid" noValidate>
        <Field label="Court">{(p) => (
          <select {...p} className="input" value={courtId} onChange={(e) => changeCourtOrDate(() => setCourtId(e.target.value))}>
            {venueCourts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>)}
        </Field>
        <Field label="Date">{(p) => <input {...p} type="date" className="input" value={date} onChange={(e) => e.target.value && changeCourtOrDate(() => setDate(e.target.value))} />}</Field>
        <Field label="Player name">{(p) => <input {...p} className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
        <Field label="Mobile number">{(p) => <input {...p} className="input" type="tel" placeholder="09XXXXXXXXX" value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} />}</Field>
        <Field label="Source">{(p) => (
          <select {...p} className="input" value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })}>
            <option value="walk_in">Walk-in</option><option value="phone">Phone</option><option value="messenger">Messenger</option>
          </select>)}
        </Field>
        <div className="form-grid__full">
          <div className="slot-picker__head"><span className="label">Time slots</span><span className="small"><strong>{plural(hours.length, 'hour')} selected</strong>{court ? ` · ${formatPeso(hours.length * court.rate)}` : ''}</span></div>
          {!court ? <Spinner /> : (
            <div className="slot-picker" role="group" aria-label="Time slots">
              {court.slots.map((s) => {
                const on = hours.includes(s.hour);
                return (
                  <button key={s.hour} type="button" aria-pressed={on} disabled={!on && s.status !== 'available'}
                    className={`mini-slot ${on ? 'mini-slot--on' : ''} mini-slot--${s.status}`} onClick={() => toggle(s.hour)}
                    title={s.label}>
                    {formatHour(s.hour)}{s.status !== 'available' && !on && <span className="sr-only"> ({s.label})</span>}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        {error && <p className="alert alert--error form-grid__full" role="alert">{error}</p>}
        <button type="submit" className="btn btn--primary btn--block form-grid__full" disabled={busy || !hours.length}>{busy ? 'Saving…' : 'Save confirmed booking'}</button>
      </form>
    </Modal>
  );
}
