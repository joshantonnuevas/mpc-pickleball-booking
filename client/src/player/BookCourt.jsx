// Private court booking: date -> courts -> hourly slots -> review & submit.
// Selections are kept per date across court switches; each submission is one
// date, one reference.
import { useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { useLoader } from '../hooks.js';
import { useVenue } from '../VenueContext.jsx';
import { DateField, ErrorBox, Field, Modal, Spinner, StatusBadge, Stepper } from '../components/ui.jsx';
import { PERIODS, formatDateLong, formatDateShort, formatHour, formatPeso, formatRange, isWeekend, plural } from '../format.js';

const keyOf = (s) => `${s.courtId}:${s.hour}`;
const SLOT_ICON = { available: '○', selected: '✓', pending: '◷', booked: '●', closed: '⊘', past: '–' };

export default function BookCourt({ onCheckStatus }) {
  const { today } = useVenue();
  const [date, setDate] = useState(today);
  const [pendingDate, setPendingDate] = useState(null); // date change awaiting confirmation
  const [courtId, setCourtId] = useState(null);
  const [selected, setSelected] = useState([]); // [{courtId, hour}]
  const [qty, setQty] = useState({}); // equipmentId -> qty
  const [form, setForm] = useState({ name: '', mobile: '' });
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState(null); // {type, text, problems?}
  const [result, setResult] = useState(null);
  const reviewRef = useRef(null);

  const avail = useLoader(() => api.get(`/availability?date=${date}`), [date]);
  const courts = avail.data?.courts || [];
  const equipment = avail.data?.equipment || [];
  const activeCourt = courts.find((c) => c.id === courtId) || courts[0];
  const selectedKeys = useMemo(() => new Set(selected.map(keyOf)), [selected]);
  const problemKeys = useMemo(() => new Set((notice?.problems || []).filter((p) => p.type === 'slot').map(keyOf)), [notice]);

  // Quote computed from the rates the player is looking at; the server re-checks them.
  const quote = useMemo(() => {
    const byCourt = courts
      .map((c) => ({ court: c, hours: selected.filter((s) => s.courtId === c.id).map((s) => s.hour).sort((a, b) => a - b) }))
      .filter((g) => g.hours.length);
    const courtTotal = byCourt.reduce((sum, g) => sum + g.hours.length * g.court.rate, 0);
    const items = equipment.filter((e) => qty[e.id] > 0).map((e) => ({ ...e, qty: qty[e.id], lineTotal: e.price * qty[e.id] }));
    const equipmentTotal = items.reduce((sum, i) => sum + i.lineTotal, 0);
    return { byCourt, items, courtTotal, equipmentTotal, total: courtTotal + equipmentTotal, hours: selected.length };
  }, [courts, equipment, selected, qty]);

  function toggle(hour) {
    const key = `${activeCourt.id}:${hour}`;
    setSelected((cur) => (selectedKeys.has(key) ? cur.filter((s) => keyOf(s) !== key) : [...cur, { courtId: activeCourt.id, hour }]));
    setNotice(null);
  }
  const remove = (s) => setSelected((cur) => cur.filter((x) => keyOf(x) !== keyOf(s)));

  function requestDateChange(next) {
    if (next === date) return;
    if (selected.length) setPendingDate(next);
    else applyDate(next);
  }
  function applyDate(next) {
    setDate(next);
    setSelected([]);
    setQty({});
    setNotice(null);
    setPendingDate(null);
  }

  async function submit(e) {
    e.preventDefault();
    const errs = {};
    if (form.name.trim().length < 2) errs.name = 'Enter your full name.';
    if (!/^(\+?63|0)?9\d{9}$/.test(form.mobile.replace(/[\s()-]/g, ''))) errs.mobile = 'Use 09XXXXXXXXX or +639XXXXXXXXX.';
    if (!selected.length) errs.slots = 'Select at least one hour.';
    setFieldErrors(errs);
    if (Object.keys(errs).length) return;

    setSubmitting(true);
    setNotice(null);
    const rateOf = (id) => courts.find((c) => c.id === id).rate;
    try {
      const res = await api.post('/bookings', {
        date,
        slots: selected.map((s) => ({ ...s, rate: rateOf(s.courtId) })),
        items: quote.items.map((i) => ({ equipmentId: i.id, qty: i.qty, unitPrice: i.price })),
        name: form.name,
        mobile: form.mobile,
      });
      setResult({ ...res, mobile: form.mobile, name: form.name, date });
      try { localStorage.setItem('mpc:lastRef', JSON.stringify({ reference: res.reference, mobile: form.mobile })); } catch { /* ignore */ }
      setSelected([]);
      setQty({});
      avail.reload();
    } catch (err) {
      if (err.code === 'UNAVAILABLE') {
        setNotice({ type: 'error', text: err.message, problems: err.details.quote.problems });
      } else if (err.code === 'PRICE_CHANGED') {
        setNotice({ type: 'warn', text: `Prices changed while you were choosing. The updated total is ${formatPeso(err.details.quote.total)} (you saw ${formatPeso(quote.total)}). Please review and submit again.` });
      } else if (err.code === 'VALIDATION' && err.details.field) {
        setFieldErrors({ [err.details.field]: err.message });
      } else {
        setNotice({ type: 'error', text: err.message });
      }
      avail.reload(); // refresh statuses and rates
    } finally {
      setSubmitting(false);
    }
  }

  function removeProblems() {
    setSelected((cur) => cur.filter((s) => !problemKeys.has(keyOf(s))));
    const itemProblems = new Set((notice?.problems || []).filter((p) => p.type === 'item').map((p) => p.equipmentId));
    setQty((q) => Object.fromEntries(Object.entries(q).map(([id, n]) => [id, itemProblems.has(Number(id)) ? 0 : n])));
    setNotice(null);
  }

  if (result) {
    return (
      <section className="card confirmation" aria-live="polite">
        <p className="eyebrow">Request received</p>
        <h2 className="confirmation__ref">{result.reference}</h2>
        <StatusBadge status="pending" />
        <p>
          Thanks, {result.name.split(' ')[0]}. Your request for <strong>{plural(result.quote.lines.length, 'court hour')}</strong> on{' '}
          <strong>{formatDateLong(result.date)}</strong> totals <strong>{formatPeso(result.quote.total)}</strong>.
        </p>
        <p className="muted">Staff will review it and confirm. The hours are held for you while it’s pending. Keep your reference: you’ll need it and your mobile number to check the status.</p>
        <div className="row-gap">
          <button type="button" className="btn btn--primary" onClick={() => onCheckStatus({ reference: result.reference, mobile: result.mobile })}>Check status</button>
          <button type="button" className="btn btn--outline" onClick={() => setResult(null)}>Book more time</button>
        </div>
      </section>
    );
  }

  return (
    <div className="book">
      <div className="book__steps">
        <section className="card step" aria-labelledby="step1">
          <div className="step__head">
            <span className="step__num" aria-hidden="true">1</span>
            <div>
              <h2 id="step1" className="step__title">Choose a date</h2>
              <p className="muted">Cebu local time (UTC+8)</p>
            </div>
          </div>
          <div className="date-row">
            <DateField id="booking-date" label="Booking date" value={date} min={today} onChange={requestDateChange} />
            <div className="rate-chip">
              <span>Hourly rates for {formatDateShort(date)}</span>
              <strong>{isWeekend(date) ? 'Weekend rate' : 'Weekday rate'}</strong>
            </div>
          </div>
        </section>

        <section className="card step" aria-labelledby="step2">
          <div className="step__head">
            <span className="step__num" aria-hidden="true">2</span>
            <div>
              <h2 id="step2" className="step__title">Choose your courts and times</h2>
              <p className="muted">Tap a court to view its schedule. You can choose times on more than one court. Your selections stay in your booking when you switch courts.</p>
            </div>
          </div>
          <div className="court-picker" role="tablist" aria-label="Courts">
            {courts.map((c) => {
              const n = selected.filter((s) => s.courtId === c.id).length;
              return (
                <button key={c.id} type="button" role="tab" aria-selected={activeCourt?.id === c.id}
                  className={`court-btn ${activeCourt?.id === c.id ? 'court-btn--active' : ''}`} onClick={() => setCourtId(c.id)}>
                  <span className="court-btn__name">{c.name}</span>
                  <span className="court-btn__rate">{c.mode === 'closed' ? 'Closed' : `${formatPeso(c.rate)}/hr`}</span>
                  {n > 0 && <span className="court-btn__count" aria-label={`${n} selected`}>{n}</span>}
                </button>
              );
            })}
            {avail.loading && !courts.length && <Spinner label="Loading courts…" />}
          </div>
        </section>
      </div>

      <div className="book__body">
        <section className="card slots" aria-labelledby="step3" aria-busy={avail.loading}>
          <div className="slots__head">
            <div>
              <p className="eyebrow">Step 3</p>
              <h2 id="step3" className="section-title">Select times{activeCourt ? ` on ${activeCourt.name}` : ''}</h2>
              {activeCourt && <p className="muted">{formatDateLong(date)} · {formatPeso(activeCourt.rate)}/hour · {activeCourt.hoursLabel}</p>}
            </div>
            <ul className="legend" aria-label="Slot legend">
              {['available', 'selected', 'pending', 'booked', 'closed'].map((s) => (
                <li key={s}><span className={`legend__dot slot--${s}`} aria-hidden="true">{SLOT_ICON[s]}</span>{s[0].toUpperCase() + s.slice(1)}</li>
              ))}
            </ul>
          </div>
          <ErrorBox error={avail.error} onRetry={avail.reload} />
          {avail.loading && !activeCourt && <Spinner label="Loading times…" />}
          {activeCourt && activeCourt.mode === 'closed' && <p className="alert alert--info">{activeCourt.name} is closed on this date. Choose another court.</p>}
          {activeCourt && activeCourt.mode !== 'closed' && PERIODS.map((p) => {
            const slots = activeCourt.slots.slice(p.start, p.end);
            const openCount = slots.filter((s) => s.status === 'available').length;
            return (
              <fieldset key={p.key} className="period">
                <legend className="period__head">
                  <span className="period__name">{p.label}</span>
                  <span className="period__range">{formatRange(p.start, p.end)} · {openCount ? `${openCount} open` : 'none open'}</span>
                </legend>
                <div className="slot-grid">
                  {slots.map((s) => {
                    const isSel = selectedKeys.has(`${activeCourt.id}:${s.hour}`);
                    const isProblem = problemKeys.has(`${activeCourt.id}:${s.hour}`);
                    const state = isSel ? 'selected' : s.status;
                    const label = isSel ? 'Selected' : s.label;
                    return (
                      <button key={s.hour} type="button"
                        className={`slot slot--${state} ${isProblem ? 'slot--problem' : ''}`}
                        disabled={!isSel && s.status !== 'available'} aria-pressed={isSel}
                        aria-label={`${formatRange(s.hour, s.hour + 1)}, ${label}`}
                        onClick={() => toggle(s.hour)}>
                        <span className="slot__icon" aria-hidden="true">{SLOT_ICON[state]}</span>
                        <span className="slot__time">{formatRange(s.hour, s.hour + 1)}</span>
                        <span className="slot__status">{isProblem ? 'No longer available' : label}</span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            );
          })}
        </section>

        <aside className="card review" ref={reviewRef} id="review" aria-labelledby="review-title">
          <p className="eyebrow">Review booking</p>
          <h2 id="review-title" className="section-title">{quote.hours ? plural(quote.hours, 'hour') + ' selected' : 'Select a time'}</h2>
          <p className="muted">{formatDateLong(date)}</p>

          {quote.byCourt.length === 0 ? (
            <p className="review__empty">Your selected courts and times will appear here.</p>
          ) : (
            <div className="review__lines">
              {quote.byCourt.map(({ court, hours }) => (
                <div key={court.id} className="review__court">
                  <div className="review__court-head"><strong>{court.name}</strong><span>{plural(hours.length, 'hour')}</span></div>
                  <ul>
                    {hours.map((h) => (
                      <li key={h} className={problemKeys.has(`${court.id}:${h}`) ? 'is-problem' : ''}>
                        <span>{formatRange(h, h + 1)}</span>
                        <span className="muted">{formatPeso(court.rate)}/hr</span>
                        <button type="button" className="remove-btn" onClick={() => remove({ courtId: court.id, hour: h })}
                          aria-label={`Remove ${court.name} ${formatHour(h)}`}>Remove</button>
                      </li>
                    ))}
                  </ul>
                  <div className="review__subtotal"><span>{court.name} subtotal</span><strong>{formatPeso(hours.length * court.rate)}</strong></div>
                </div>
              ))}
            </div>
          )}
          {fieldErrors.slots && <p className="field__error">{fieldErrors.slots}</p>}

          <div className="extras">
            <h3 className="extras__title">Equipment and extras</h3>
            <p className="muted small">Reserved under the same reference. Stock shown is for this date.</p>
            {equipment.length === 0 && <p className="muted small">No extras available.</p>}
            {equipment.map((e) => (
              <div key={e.id} className="extra">
                <div>
                  <strong>{e.name}</strong>
                  <span className="muted small">{formatPeso(e.price)} per {e.unit} · {e.available > 0 ? `${e.available} available` : 'Out of stock'}</span>
                </div>
                <Stepper label={e.name} value={qty[e.id] || 0} max={e.available}
                  onChange={(n) => setQty((q) => ({ ...q, [e.id]: Math.max(0, Math.min(n, e.available)) }))} />
              </div>
            ))}
          </div>

          <div className="totals">
            <div className="totals__cell"><span>Court charges · {plural(quote.hours, 'hour')}</span><strong>{formatPeso(quote.courtTotal)}</strong></div>
            <div className="totals__cell"><span>Equipment and extras</span><strong>{formatPeso(quote.equipmentTotal)}</strong></div>
          </div>
          <div className="grand-total"><span>Grand total</span><strong>{formatPeso(quote.total)}</strong></div>

          {notice && (
            <div className={`alert alert--${notice.type}`} role="alert">
              <p>{notice.text}</p>
              {notice.problems?.length > 0 && (
                <>
                  <ul className="problem-list">{notice.problems.map((p, i) => <li key={i}>{p.label || 'Item'}: {p.reason}</li>)}</ul>
                  <button type="button" className="btn btn--small btn--outline" onClick={removeProblems}>Remove unavailable items</button>
                </>
              )}
            </div>
          )}

          <form onSubmit={submit} noValidate className="review__form">
            <Field label="Player name" error={fieldErrors.name}>
              {(p) => <input {...p} className="input" autoComplete="name" placeholder="Your full name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}
            </Field>
            <Field label="Mobile number" error={fieldErrors.mobile} hint="We use this with your reference to look up your booking.">
              {(p) => <input {...p} className="input" type="tel" inputMode="tel" autoComplete="tel" placeholder="09XXXXXXXXX or +639XXXXXXXXX" value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} />}
            </Field>
            <button type="submit" className="btn btn--primary btn--block" disabled={submitting || !quote.hours}>
              {submitting ? 'Sending request…' : `Request booking · ${formatPeso(quote.total)}`}
            </button>
          </form>
        </aside>
      </div>

      {quote.hours > 0 && (
        <div className="mobile-bar" role="region" aria-label="Booking summary">
          <span><strong>{plural(quote.hours, 'hour')}</strong> · {formatPeso(quote.total)}</span>
          <button type="button" className="btn btn--lime btn--small" onClick={() => reviewRef.current?.scrollIntoView({ behavior: 'smooth' })}>Review</button>
        </div>
      )}

      {pendingDate && (
        <Modal title="Change the date?" eyebrow="Your selections" onClose={() => setPendingDate(null)}>
          <p>A request covers one date. You have <strong>{plural(selected.length, 'hour')}</strong> selected on {formatDateShort(date)}.
            Switching to <strong>{formatDateShort(pendingDate)}</strong> will clear those hours and any extras.</p>
          <div className="row-gap">
            <button type="button" className="btn btn--primary" onClick={() => applyDate(pendingDate)}>Switch date and clear</button>
            <button type="button" className="btn btn--outline" onClick={() => setPendingDate(null)}>Keep {formatDateShort(date)}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
