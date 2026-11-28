// Venue profile, court hours and rates, and equipment. Everything here is read
// back by the player app, so another operator can reuse the same code.
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useLoader } from '../hooks.js';
import { useVenue } from '../VenueContext.jsx';
import { ErrorBox, Field, HOUR_OPTIONS, Spinner, StatusBadge } from '../components/ui.jsx';
import { formatHour } from '../format.js';

export default function Settings({ onChanged }) {
  const venueCtx = useVenue();
  const s = useLoader(() => api.get('/staff/settings'), []);
  const done = (msg) => { s.reload(); venueCtx.reload(); onChanged(msg); };
  if (!s.data) return s.error ? <ErrorBox error={s.error} onRetry={s.reload} /> : <Spinner />;
  return (
    <>
      <VenueForm venue={s.data.venue} onSaved={() => done('Venue profile saved.')} />
      <div className="section-head">
        <div><p className="eyebrow">Availability & pricing</p><h2 className="page-title">Court settings</h2></div>
        <p className="muted">Saved rates apply to new selections. Existing quotes do not change.</p>
      </div>
      <div className="two-col">
        {s.data.courts.map((c) => <CourtCard key={c.id} court={c} onSaved={(msg) => done(msg)} />)}
      </div>
      <div className="section-head">
        <div><p className="eyebrow">Shared inventory</p><h2 className="page-title">Equipment and extras</h2></div>
        <p className="muted">Stock is per day. Pending and confirmed bookings both hold stock.</p>
      </div>
      <div className="two-col">
        {s.data.equipment.map((e) => <EquipmentCard key={e.id} item={e} onSaved={() => done(`${e.name} saved.`)} />)}
      </div>
    </>
  );
}

function useSave() {
  const [state, setState] = useState({ busy: false, error: null });
  const run = async (fn) => {
    setState({ busy: true, error: null });
    try { await fn(); setState({ busy: false, error: null }); } catch (e) { setState({ busy: false, error: e.message }); }
  };
  return [state, run];
}

function VenueForm({ venue, onSaved }) {
  const [f, setF] = useState(venue);
  const [state, run] = useSave();
  useEffect(() => setF(venue), [venue]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  return (
    <form className="card venue-card" onSubmit={(e) => { e.preventDefault(); run(async () => { await api.put('/staff/venue', f); onSaved(); }); }}>
      <p className="eyebrow">Public app identity</p>
      <h2 className="section-title">Venue profile</h2>
      <div className="venue-grid">
        <Field label="Venue name">{(p) => <input {...p} className="input" value={f.name} onChange={set('name')} />}</Field>
        <Field label="Logo / initials" hint="Also used as the booking reference prefix.">{(p) => <input {...p} className="input" value={f.initials} maxLength={6} onChange={set('initials')} />}</Field>
        <Field label="Location">{(p) => <input {...p} className="input" value={f.location} onChange={set('location')} />}</Field>
        <Field label="Contact or Messenger link">{(p) => <input {...p} className="input" value={f.contact} onChange={set('contact')} />}</Field>
      </div>
      <Field label="Booking instructions">{(p) => <textarea {...p} className="input" rows="2" value={f.instructions} onChange={set('instructions')} />}</Field>
      <div className="row-gap">
        <label className="check"><input type="checkbox" checked={f.show_open_play} onChange={set('show_open_play')} /> Show Open Play</label>
        <label className="check"><input type="checkbox" checked={f.show_coaching} onChange={set('show_coaching')} /> Show Coaching</label>
      </div>
      {state.error && <p className="alert alert--error" role="alert">{state.error}</p>}
      <button className="btn btn--primary" disabled={state.busy}>{state.busy ? 'Saving…' : 'Save venue profile'}</button>
    </form>
  );
}

const MODES = [['open24', 'Open 24 hours'], ['custom', 'Custom hours'], ['closed', 'Closed']];

function CourtCard({ court, onSaved }) {
  const [f, setF] = useState({ mode: court.mode, openHour: court.open_hour, closeHour: court.close_hour, weekdayRate: court.weekday_rate, weekendRate: court.weekend_rate });
  const [state, run] = useSave();
  const save = (patch, msg) => run(async () => { await api.put(`/staff/courts/${court.id}`, patch); onSaved(msg); });
  return (
    <section className="card court-card" aria-labelledby={`court-${court.id}`}>
      <div className="court-card__head">
        <h3 id={`court-${court.id}`} className="section-title">{court.name}</h3>
        <StatusBadge status={court.mode === 'closed' ? 'declined' : 'confirmed'}>{court.mode === 'closed' ? 'Closed' : court.hoursLabel}</StatusBadge>
      </div>
      <div className="segmented" role="radiogroup" aria-label={`${court.name} hours`}>
        {MODES.map(([m, label]) => (
          <button key={m} type="button" role="radio" aria-checked={f.mode === m} className={`segmented__btn ${f.mode === m ? 'is-on' : ''}`}
            onClick={() => { setF({ ...f, mode: m }); if (m !== 'custom') save({ mode: m }, `${court.name}: ${label.toLowerCase()}.`); }}>{label}</button>
        ))}
      </div>
      {f.mode === 'custom' && (
        <div className="inline-fields">
          <Field label="Opens">{(p) => <select {...p} className="input" value={f.openHour} onChange={(e) => setF({ ...f, openHour: Number(e.target.value) })}>{HOUR_OPTIONS.map((h) => <option key={h} value={h}>{formatHour(h)}</option>)}</select>}</Field>
          <Field label="Closes">{(p) => <select {...p} className="input" value={f.closeHour} onChange={(e) => setF({ ...f, closeHour: Number(e.target.value) })}>{HOUR_OPTIONS.map((h) => h + 1).map((h) => <option key={h} value={h}>{formatHour(h)}{h === 24 ? ' (midnight)' : ''}</option>)}</select>}</Field>
          <button type="button" className="btn btn--outline" disabled={state.busy} onClick={() => save({ mode: 'custom', openHour: f.openHour, closeHour: f.closeHour }, `${court.name} hours saved.`)}>Save hours</button>
        </div>
      )}
      <div className="inline-fields">
        <Field label="Weekday rate (₱)">{(p) => <input {...p} className="input" type="number" min="0" value={f.weekdayRate} onChange={(e) => setF({ ...f, weekdayRate: e.target.value })} />}</Field>
        <Field label="Weekend rate (₱)">{(p) => <input {...p} className="input" type="number" min="0" value={f.weekendRate} onChange={(e) => setF({ ...f, weekendRate: e.target.value })} />}</Field>
        <button type="button" className="btn btn--outline" disabled={state.busy} onClick={() => save({ weekdayRate: Number(f.weekdayRate), weekendRate: Number(f.weekendRate) }, `${court.name} rates saved.`)}>Save rates</button>
      </div>
      {state.error && <p className="alert alert--error" role="alert">{state.error}</p>}
    </section>
  );
}

function EquipmentCard({ item, onSaved }) {
  const [f, setF] = useState({ price: item.price, stock: item.stock, enabled: item.enabled });
  const [state, run] = useSave();
  return (
    <form className="card equip-card" onSubmit={(e) => { e.preventDefault(); run(async () => { await api.put(`/staff/equipment/${item.id}`, { price: Number(f.price), stock: Number(f.stock), enabled: f.enabled }); onSaved(); }); }}>
      <div>
        <h3 className="section-title section-title--sm">{item.name}</h3>
        <p className="muted small">Charged per {item.unit}</p>
        <label className="check"><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /> Available to book</label>
      </div>
      <div className="inline-fields">
        <Field label="Price (₱)">{(p) => <input {...p} className="input" type="number" min="0" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} />}</Field>
        <Field label="Stock per day">{(p) => <input {...p} className="input" type="number" min="0" value={f.stock} onChange={(e) => setF({ ...f, stock: e.target.value })} />}</Field>
        <button className="btn btn--outline" disabled={state.busy}>Save</button>
      </div>
      {state.error && <p className="alert alert--error" role="alert">{state.error}</p>}
    </form>
  );
}
