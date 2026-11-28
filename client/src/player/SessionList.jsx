// Open Play and Coaching share this list + request flow. One request = one spot.
import { useState } from 'react';
import { api } from '../api.js';
import { useLoader } from '../hooks.js';
import { useVenue } from '../VenueContext.jsx';
import { DateField, Empty, ErrorBox, Field, Spinner, StatusBadge } from '../components/ui.jsx';
import { formatDateShort, formatPeso, formatRange, plural } from '../format.js';

const LEVELS = ['all', 'Beginner', 'Intermediate', 'Advanced'];
const COPY = {
  open_play: { eyebrow: 'Come solo, play together', title: 'Open Play', lead: 'Reserve one spot at your skill level. Players rotate between games.' },
  coaching: { eyebrow: 'Learn and improve', title: 'Coaching', lead: 'Choose a beginner clinic or book a private lesson with a coach.' },
};
const TYPE_EYEBROW = { open_play: 'Open Play', clinic: 'Beginner clinic', private_lesson: 'Private lesson' };

export default function SessionList({ kind, onCheckStatus }) {
  const { today } = useVenue();
  const [date, setDate] = useState(today);
  const [level, setLevel] = useState('all');
  const [openId, setOpenId] = useState(null);
  const list = useLoader(() => api.get(`/sessions?date=${date}&kind=${kind}&level=${encodeURIComponent(level)}`), [date, kind, level]);
  const copy = COPY[kind];

  return (
    <section aria-labelledby={`${kind}-title`}>
      <div className="section-head">
        <div>
          <p className="eyebrow">{copy.eyebrow}</p>
          <h2 id={`${kind}-title`} className="page-title">{copy.title}</h2>
        </div>
        <p className="muted">{copy.lead}</p>
      </div>
      <div className="filters">
        <DateField id={`${kind}-date`} label="Session date" value={date} min={today} onChange={setDate} />
        {kind === 'open_play' && (
          <div className="chips" role="radiogroup" aria-label="Skill level">
            {LEVELS.map((l) => (
              <button key={l} type="button" role="radio" aria-checked={level === l}
                className={`chip ${level === l ? 'chip--active' : ''}`} onClick={() => setLevel(l)}>
                {l === 'all' ? 'All levels' : l}
              </button>
            ))}
          </div>
        )}
      </div>

      <ErrorBox error={list.error} onRetry={list.reload} />
      {list.loading && !list.data && <Spinner label="Loading sessions…" />}
      {list.data && list.data.sessions.length === 0 && (
        <Empty title={`No ${kind === 'coaching' ? 'coaching sessions' : level === 'all' ? 'Open Play sessions' : `${level} sessions`} on ${formatDateShort(date)}.`}>
          {list.data.nextDate
            ? <button type="button" className="btn btn--outline btn--small" onClick={() => setDate(list.data.nextDate)}>See {formatDateShort(list.data.nextDate)}</button>
            : level !== 'all' ? <button type="button" className="btn btn--outline btn--small" onClick={() => setLevel('all')}>Show all levels</button>
              : <p className="muted">Try another date.</p>}
        </Empty>
      )}
      <div className={`session-grid ${list.loading ? 'is-loading' : ''}`}>
        {list.data?.sessions.map((s) => (
          <SessionCard key={s.id} s={s} open={openId === s.id} onToggle={() => setOpenId(openId === s.id ? null : s.id)}
            onDone={list.reload} onCheckStatus={onCheckStatus} />
        ))}
      </div>
    </section>
  );
}

function SessionCard({ s, open, onToggle, onDone, onCheckStatus }) {
  const [form, setForm] = useState({ name: '', mobile: '' });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [serverError, setServerError] = useState(null);
  const full = s.remaining === 0;
  const [intent, setIntent] = useState(full ? 'waitlist' : 'spot');
  const actionLabel = s.started ? 'Session has started' : full ? 'Join waitlist' : s.type === 'private_lesson' ? 'Request lesson' : 'Request a spot';

  async function submit(e) {
    e.preventDefault();
    const errs = {};
    if (form.name.trim().length < 2) errs.name = 'Enter your name.';
    if (!/^(\+?63|0)?9\d{9}$/.test(form.mobile.replace(/[\s()-]/g, ''))) errs.mobile = 'Use 09XXXXXXXXX or +639XXXXXXXXX.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setServerError(null);
    try {
      const res = await api.post(`/sessions/${s.id}/requests`, { ...form, intent });
      setResult({ ...res, mobile: form.mobile });
      onDone();
    } catch (err) {
      if (err.code === 'SESSION_FULL') { setIntent('waitlist'); onDone(); }
      if (err.code === 'VALIDATION' && err.details.field) setErrors({ [err.details.field]: err.message });
      else setServerError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="card session-card">
      <p className="eyebrow">{TYPE_EYEBROW[s.type]}</p>
      <h3 className="session-card__title">{s.title}</h3>
      <p className="muted small">{formatDateShort(s.date)} · {formatRange(s.startHour, s.endHour)} · {s.courtName}</p>
      <ul className="tags" aria-label="Session details">
        <li className="tag">{s.skillLevel}</li>
        {s.coach && <li className="tag">{s.coach}</li>}
        <li className="tag">{formatPeso(s.fee)} per person</li>
        <li className={`tag ${full ? 'tag--full' : 'tag--ok'}`}>{full ? 'Full · waitlist open' : `${plural(s.remaining, 'spot')} remaining`}</li>
      </ul>
      {s.description && <p className="session-card__desc">{s.description}</p>}

      {!result && (
        <button type="button" className="btn btn--outline btn--block" onClick={onToggle} disabled={s.started} aria-expanded={open}>
          {open ? 'Close' : actionLabel}
        </button>
      )}

      {open && !result && (
        <form className="session-form" onSubmit={submit} noValidate>
          <div className="session-form__summary">
            <span className="small"><strong>{s.skillLevel} · {s.courtName}</strong></span>
            <strong>{s.title}</strong>
            <span className="muted small">{formatDateShort(s.date)} · {formatRange(s.startHour, s.endHour)} · {formatPeso(s.fee)} per person</span>
          </div>
          {intent === 'waitlist' && (
            <p className="alert alert--warn small">{serverError?.code === 'SESSION_FULL' ? 'This session just filled up. ' : 'This session is full. '}
              Join the waitlist and the venue will contact you if a spot opens. Waitlisting is free until you’re promoted.</p>
          )}
          <Field label="Player name" error={errors.name}>
            {(p) => <input {...p} className="input" autoComplete="name" placeholder="Player name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}
          </Field>
          <Field label="Mobile number" error={errors.mobile}>
            {(p) => <input {...p} className="input" type="tel" inputMode="tel" autoComplete="tel" placeholder="09XXXXXXXXX" value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} />}
          </Field>
          {serverError && serverError.code !== 'SESSION_FULL' && <p className="alert alert--error" role="alert">{serverError.message}</p>}
          <button type="submit" className="btn btn--primary btn--block" disabled={busy}>
            {busy ? 'Sending…' : intent === 'waitlist' ? 'Join waitlist' : `Request spot · ${formatPeso(s.fee)}`}
          </button>
        </form>
      )}

      {result && (
        <div className="result-box" aria-live="polite">
          <strong className="result-box__ref">{result.reference}</strong>
          <p>{result.status === 'waitlisted'
            ? 'You’re on the waitlist. The venue will confirm if a spot opens.'
            : 'Request received. The venue will confirm your spot.'}</p>
          <StatusBadge status={result.status} />
          <button type="button" className="link-btn" onClick={() => onCheckStatus({ reference: result.reference, mobile: result.mobile })}>Check status</button>
        </div>
      )}
    </article>
  );
}
