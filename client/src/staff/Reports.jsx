import { api } from '../api.js';
import { useLoader } from '../hooks.js';
import { Empty, ErrorBox, Spinner, StatusBadge } from '../components/ui.jsx';
import { formatDateShort, formatPeso, plural, SOURCE_LABEL } from '../format.js';

export default function Reports({ date, version }) {
  const r = useLoader(() => api.get(`/staff/reports?date=${date}`), [date, version]);
  if (!r.data) return r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : <Spinner />;
  const d = r.data;
  const maxHours = Math.max(1, ...d.hoursByCourt.map((c) => c.hours));
  const b = d.bookingsByStatus;
  const reg = d.registrationsByStatus;

  return (
    <section aria-labelledby="reports-title">
      <div className="section-head">
        <div><p className="eyebrow">Daily snapshot</p><h2 id="reports-title" className="page-title">Reports</h2></div>
        <div className="row-gap">
          <p className="muted small">Each booking reference is counted once.</p>
          <a className="btn btn--outline btn--small" href={`/api/staff/reports.csv?date=${date}`} download>Export CSV</a>
        </div>
      </div>
      <h3 className="sub-title">Private court bookings by status</h3>
      <div className="stats">
        <Stat label="Pending" value={b.pending} hint="awaiting staff review" />
        <Stat label="Confirmed" value={b.confirmed} hint={`${plural(d.confirmedCourtHours, 'court-hour')}`} />
        <Stat label="Declined" value={b.declined} hint="slots released" />
        <Stat label="Cancelled" value={b.cancelled} hint="slots released" />
        <div className="stat stat--dark">
          <span className="stat__label">Quoted value · confirmed bookings</span>
          <strong className="stat__value">{formatPeso(d.confirmedQuotedValue)}</strong>
          <span className="stat__hint">Court {formatPeso(d.confirmedCourtValue)} + extras {formatPeso(d.confirmedEquipmentValue)}. Quoted prices, not payments received.</span>
        </div>
      </div>
      <h3 className="sub-title">Open Play and coaching registrations</h3>
      <div className="stats stats--compact">
        <Stat label="Pending" value={reg.pending} />
        <Stat label="Confirmed" value={reg.confirmed} />
        <Stat label="Checked in" value={reg.checked_in} />
        <Stat label="Waitlisted" value={reg.waitlisted} />
        <Stat label="Declined / released" value={reg.declined + reg.released} />
      </div>
      <div className="card report-block">
        <div className="report-block__head"><strong>Confirmed hours by court</strong><span className="muted small">{formatDateShort(date)}</span></div>
        {d.hoursByCourt.map((c) => (
          <div key={c.courtId} className="bar-row">
            <span>{c.name}</span>
            <span className="bar" aria-hidden="true"><span className="bar__fill" style={{ width: `${(c.hours / maxHours) * 100}%` }} /></span>
            <strong>{plural(c.hours, 'hour')}</strong>
          </div>
        ))}
      </div>
      <div className="card report-block">
        <div className="report-block__head"><strong>Daily booking records</strong><span className="muted small">Includes declined and cancelled</span></div>
        {d.records.length === 0 && <Empty title="No private bookings on this date." />}
        {d.records.map((x) => (
          <div key={x.id} className="record-row">
            <div><strong>{x.reference}</strong><span className="muted small">{x.playerName} · {x.courts} · {plural(x.hours, 'hour')} · {SOURCE_LABEL[x.source]}</span></div>
            <StatusBadge status={x.status} />
            <strong>{formatPeso(x.total)}</strong>
          </div>
        ))}
      </div>
    </section>
  );
}

function Stat({ label, value, hint }) {
  return (
    <div className="stat">
      <span className="stat__label">{label}</span>
      <strong className="stat__value">{value}</strong>
      {hint && <span className="stat__hint">{hint}</span>}
    </div>
  );
}
