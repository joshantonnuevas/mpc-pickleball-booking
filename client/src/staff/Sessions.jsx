// Session management: create sessions and run each roster.
import { useState } from 'react';
import { api } from '../api.js';
import { useLoader } from '../hooks.js';
import { useVenue } from '../VenueContext.jsx';
import { Empty, ErrorBox, Field, HOUR_OPTIONS, Modal, Spinner, StatusBadge } from '../components/ui.jsx';
import { formatHour, formatPeso, formatRange, SESSION_TYPE_LABEL } from '../format.js';

const DONE_TEXT = {
  confirm: 'confirmed', decline: 'declined', check_in: 'checked in', release: 'released. Their spot is free', promote: 'promoted from the waitlist and confirmed',
};
const ROW_ACTIONS = {
  pending: [['confirm', 'Confirm'], ['decline', 'Decline']],
  confirmed: [['check_in', 'Check in'], ['release', 'Free spot']],
  checked_in: [['release', 'Free spot']],
  waitlisted: [['promote', 'Promote'], ['decline', 'Remove']],
};

export default function Sessions({ date, version, onChanged }) {
  const list = useLoader(() => api.get(`/staff/sessions?date=${date}`), [date, version]);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState(null);
  const [cancelling, setCancelling] = useState(null);

  async function act(reg, action) {
    setError(null);
    try {
      await api.post(`/staff/registrations/${reg.id}/${action}`);
      onChanged(`${reg.player_name} ${DONE_TEXT[action]}.`);
    } catch (e) { setError(e.message); }
  }
  async function cancelSession(id) {
    try { await api.post(`/staff/sessions/${id}/cancel`); setCancelling(null); onChanged('Session cancelled and its court time released.'); } catch (e) { setError(e.message); }
  }

  return (
    <section aria-labelledby="sessions-title">
      <div className="section-head">
        <div>
          <p className="eyebrow">Open Play and coaching</p>
          <h2 id="sessions-title" className="page-title">Sessions</h2>
        </div>
        <button type="button" className="btn btn--primary" onClick={() => setAdding(true)}>+ Add session</button>
      </div>
      {error && <p className="alert alert--error" role="alert">{error}</p>}
      <ErrorBox error={list.error} onRetry={list.reload} />
      {!list.data && <Spinner />}
      {list.data?.sessions.length === 0 && <Empty title="No sessions on this date.">Use “Add session” to schedule Open Play or coaching.</Empty>}
      <div className="roster-grid">
        {list.data?.sessions.map((s) => (
          <article key={s.id} className={`card roster ${s.status === 'cancelled' ? 'roster--cancelled' : ''}`}>
            <header className="roster__head">
              <div>
                <p className="eyebrow">{SESSION_TYPE_LABEL[s.type]}{s.status === 'cancelled' ? ' · Cancelled' : ''}</p>
                <h3 className="roster__title">{s.title}</h3>
                <p className="muted small">{s.court_name} · {formatRange(s.start_hour, s.end_hour)} · {s.skill_level}{s.coach ? ` · ${s.coach}` : ''}</p>
                <p className="small"><strong>{s.reserved}/{s.capacity} reserved</strong> · {s.pending_count} pending · {s.confirmed_count} confirmed · {s.checked_in_count} checked in · {s.waitlisted_count} waitlisted</p>
              </div>
              <div className="roster__side">
                <strong>{formatPeso(s.fee)}/person</strong>
                {s.status === 'published' && <button type="button" className="link-btn" onClick={() => setCancelling(s)}>Cancel session</button>}
              </div>
            </header>
            {s.roster.length === 0 && <p className="muted roster__empty">No participants yet. New requests will appear here.</p>}
            <ul className="roster__list">
              {s.roster.map((r) => (
                <li key={r.id} className={`roster__row roster__row--${r.status}`}>
                  <div>
                    <strong>{r.player_name}</strong>
                    <span className="muted small">{r.reference} · {r.mobile}</span>
                    <StatusBadge status={r.status} />
                  </div>
                  {s.status === 'published' && (
                    <div className="roster__actions">
                      {(ROW_ACTIONS[r.status] || []).map(([action, label]) => (
                        <button key={action} type="button" className="btn btn--outline btn--small"
                          disabled={action === 'promote' && s.reserved >= s.capacity}
                          title={action === 'promote' && s.reserved >= s.capacity ? 'Free a spot first' : undefined}
                          onClick={() => act(r, action)}>{label}</button>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
      {adding && <AddSessionModal date={date} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); onChanged('Session published.'); }} />}
      {cancelling && (
        <Modal title="Cancel this session?" onClose={() => setCancelling(null)}>
          <p><strong>{cancelling.title}</strong> will be removed from the player app, its court time released, and all {cancelling.reserved + cancelling.waitlisted_count} active registrations released.</p>
          <div className="row-gap">
            <button type="button" className="btn btn--danger" onClick={() => cancelSession(cancelling.id)}>Yes, cancel session</button>
            <button type="button" className="btn btn--outline" onClick={() => setCancelling(null)}>Keep it</button>
          </div>
        </Modal>
      )}
    </section>
  );
}

function AddSessionModal({ date, onClose, onSaved }) {
  const { courts } = useVenue();
  const [f, setF] = useState({ type: 'open_play', title: '', description: '', courtId: courts[0]?.id, date, startHour: 18, endHour: 20, skillLevel: 'Beginner', fee: 200, capacity: 8, coach: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k, num = false) => (e) => setF({ ...f, [k]: num ? Number(e.target.value) : e.target.value });
  const isLesson = f.type === 'private_lesson';

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try { await api.post('/staff/sessions', { ...f, capacity: isLesson ? 1 : f.capacity }); onSaved(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  return (
    <Modal title="Add session" eyebrow="Open Play or coaching" onClose={onClose}>
      <form className="form-grid" onSubmit={save} noValidate>
        <Field label="Type">{(p) => (
          <select {...p} className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value, skillLevel: e.target.value === 'private_lesson' ? 'All levels' : f.skillLevel })}>
            <option value="open_play">Open Play</option><option value="clinic">Clinic (coaching)</option><option value="private_lesson">Private lesson (coaching)</option>
          </select>)}
        </Field>
        <Field label="Title">{(p) => <input {...p} className="input" value={f.title} onChange={set('title')} placeholder="e.g. Beginner Open Play" />}</Field>
        <Field label="Court">{(p) => <select {...p} className="input" value={f.courtId} onChange={set('courtId', true)}>{courts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}</Field>
        <Field label="Date">{(p) => <input {...p} type="date" className="input" value={f.date} onChange={set('date')} />}</Field>
        <Field label="Starts">{(p) => <select {...p} className="input" value={f.startHour} onChange={set('startHour', true)}>{HOUR_OPTIONS.map((h) => <option key={h} value={h}>{formatHour(h)}</option>)}</select>}</Field>
        <Field label="Ends">{(p) => <select {...p} className="input" value={f.endHour} onChange={set('endHour', true)}>{HOUR_OPTIONS.map((h) => h + 1).map((h) => <option key={h} value={h}>{formatHour(h)}</option>)}</select>}</Field>
        <Field label="Skill level">{(p) => <select {...p} className="input" value={f.skillLevel} onChange={set('skillLevel')}>{['Beginner', 'Intermediate', 'Advanced', 'All levels'].map((l) => <option key={l}>{l}</option>)}</select>}</Field>
        <Field label="Fee per player (₱)">{(p) => <input {...p} className="input" type="number" min="0" value={f.fee} onChange={set('fee', true)} />}</Field>
        <Field label="Capacity" hint={isLesson ? 'Private lessons always have one place.' : undefined}>{(p) => <input {...p} className="input" type="number" min="1" disabled={isLesson} value={isLesson ? 1 : f.capacity} onChange={set('capacity', true)} />}</Field>
        <Field label={`Coach${f.type === 'open_play' ? ' (optional)' : ''}`}>{(p) => <input {...p} className="input" value={f.coach} onChange={set('coach')} placeholder="e.g. Coach Ana" />}</Field>
        <div className="form-grid__full">
          <Field label="Description (optional)">{(p) => <textarea {...p} className="input" rows="2" value={f.description} onChange={set('description')} />}</Field>
        </div>
        {error && <p className="alert alert--error form-grid__full" role="alert">{error}</p>}
        <button className="btn btn--primary btn--block form-grid__full" disabled={busy}>{busy ? 'Publishing…' : 'Publish session'}</button>
      </form>
    </Modal>
  );
}
