// Day schedule by court (grid or agenda), pending request list and booking details.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { useLoader } from '../hooks.js';
import { Empty, ErrorBox, HOUR_OPTIONS, Modal, Spinner, StatusBadge, Tabs } from '../components/ui.jsx';
import { formatDateShort, formatHour, formatPeso, formatRange, plural } from '../format.js';
import BookingDrawer from './BookingDrawer.jsx';

export default function Calendar({ date, version, onChanged, onSetDate, onAddBooking }) {
  const [view, setView] = useState('grid');
  const [openBooking, setOpenBooking] = useState(null);
  const [openBlock, setOpenBlock] = useState(null);
  const [showPending, setShowPending] = useState(false);
  const cal = useLoader(() => api.get(`/staff/calendar?date=${date}`), [date, version]);
  const pending = useLoader(() => api.get('/staff/bookings?status=pending'), [version]);
  const pendingList = pending.data?.bookings || [];

  return (
    <section aria-label="Calendar">
      <div className="cal-toolbar">
        <Tabs tabs={[{ value: 'agenda', label: 'Agenda' }, { value: 'grid', label: 'Grid' }]} value={view} onChange={setView} label="Calendar view" className="tabs--pill" />
        {view === 'grid' && <JumpTo />}
      </div>

      <div className="pending-banner">
        <span className="pending-banner__count" aria-hidden="true">{pendingList.length}</span>
        <strong>{plural(pendingList.length, 'pending request')}</strong>
        <span className="muted small">across all dates</span>
        <button type="button" className="link-btn" onClick={() => setShowPending((v) => !v)} aria-expanded={showPending}>
          {showPending ? 'Hide requests' : 'View requests'}
        </button>
      </div>
      {showPending && (
        <div className="card pending-list">
          {pendingList.length === 0 && <Empty title="No pending requests. You’re all caught up." />}
          {pendingList.map((b) => (
            <button key={b.id} type="button" className="pending-row" onClick={() => { onSetDate(b.date); setOpenBooking(b.id); }}>
              <span><strong>{b.reference}</strong> · {b.player_name}</span>
              <span className="muted small">{formatDateShort(b.date)} · {summarise(b.slots)}</span>
              <span className="pending-row__total">{formatPeso(b.total)}</span>
            </button>
          ))}
        </div>
      )}

      <ErrorBox error={cal.error} onRetry={cal.reload} />
      {!cal.data && cal.loading && <Spinner label="Loading schedule…" />}
      {cal.data && (view === 'grid'
        ? <Grid cal={cal.data} onBooking={setOpenBooking} onBlock={setOpenBlock} onFree={(courtId, hour) => onAddBooking({ courtId, hour })} />
        : <Agenda cal={cal.data} onBooking={setOpenBooking} onBlock={setOpenBlock} />)}

      {openBooking && <BookingDrawer id={openBooking} onClose={() => setOpenBooking(null)} onChanged={(msg) => { onChanged(msg); }} />}
      {openBlock && <BlockDetails block={openBlock} onClose={() => setOpenBlock(null)} onRemoved={() => { setOpenBlock(null); onChanged('Block removed. Those hours are open again.'); }} />}
    </section>
  );
}

function summarise(slots) {
  const byCourt = {};
  for (const s of slots) (byCourt[s.courtName] ||= []).push(s.hour);
  return Object.entries(byCourt).map(([c, hs]) => `${c} ${hs.map((h) => formatHour(h).replace(':00', '')).join(', ')}`).join(' · ');
}

function JumpTo() {
  return (
    <label className="jump">
      <span className="small muted">Jump to</span>
      <select className="input input--small" defaultValue={6} onChange={(e) => {
        document.getElementById(`hour-${e.target.value}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      }}>
        {HOUR_OPTIONS.map((h) => <option key={h} value={h}>{formatHour(h)}</option>)}
      </select>
    </label>
  );
}

function Grid({ cal, onBooking, onBlock, onFree }) {
  const scroller = useRef(null);
  useEffect(() => { // start the day at 6 AM like the prototype
    const row = document.getElementById('hour-6');
    if (scroller.current && row) scroller.current.scrollTop = row.offsetTop - scroller.current.querySelector('thead').offsetHeight;
  }, [cal.date]);
  return (
    <div className="grid-wrap card" ref={scroller} tabIndex={0} aria-label="Court schedule grid">
      <table className="cal-grid">
        <thead>
          <tr>
            <th scope="col" className="cal-grid__time">Time</th>
            {cal.courts.map((c) => <th key={c.id} scope="col"><span className="cal-grid__court">{c.name}</span><span className="muted small">{formatPeso(c.rate)} / hour · {c.hoursLabel}</span></th>)}
          </tr>
        </thead>
        <tbody>
          {HOUR_OPTIONS.map((h) => (
            <tr key={h} id={`hour-${h}`}>
              <th scope="row" className="cal-grid__time">{formatHour(h)}</th>
              {cal.courts.map((c) => <td key={c.id}><Cell cell={c.cells[h]} court={c} onBooking={onBooking} onBlock={onBlock} onFree={onFree} /></td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Cell({ cell, court, onBooking, onBlock, onFree }) {
  if (cell.kind === 'booking') {
    return (
      <button type="button" className={`cal-card cal-card--${cell.status}`} onClick={() => onBooking(cell.id)}>
        <span className="cal-card__kind">{cell.status}</span>
        <strong>{cell.reference}</strong>
        <span className="small">{cell.playerName}</span>
      </button>
    );
  }
  if (cell.kind === 'session') {
    return (
      <div className={`cal-card cal-card--session cal-card--${cell.sessionType}`}>
        <span className="cal-card__kind">{cell.sessionType === 'open_play' ? 'Open Play' : cell.sessionType === 'clinic' ? 'Clinic' : 'Private lesson'}</span>
        <strong>{cell.title}</strong>
        <span className="small">{cell.reserved}/{cell.capacity} joined</span>
      </div>
    );
  }
  if (cell.kind === 'block') {
    return (
      <button type="button" className="cal-card cal-card--block" onClick={() => onBlock({ ...cell, courtName: court.name })}>
        <span className="cal-card__kind">Blocked</span>
        <strong>{cell.reason}</strong>
      </button>
    );
  }
  if (!cell.open) return <span className="cal-free cal-free--closed">Closed</span>;
  return (
    <button type="button" className="cal-free" onClick={() => onFree(court.id, cell.hour)} aria-label={`${court.name} ${formatHour(cell.hour)} available. Add booking`}>
      Available
    </button>
  );
}

/** Agenda: consecutive hours held by the same booking/session/block collapse into one row. */
function Agenda({ cal, onBooking, onBlock }) {
  const groups = useMemo(() => cal.courts.map((c) => {
    const items = [];
    for (const cell of c.cells) {
      if (cell.kind === 'free') continue;
      const last = items[items.length - 1];
      if (last && last.kind === cell.kind && last.id === cell.id && last.end === cell.hour) last.end += 1;
      else items.push({ ...cell, start: cell.hour, end: cell.hour + 1 });
    }
    return { court: c, items };
  }), [cal]);
  return (
    <div className="agenda">
      {groups.map(({ court, items }) => (
        <section key={court.id} className="card agenda__court">
          <h3 className="agenda__title">{court.name} <span className="muted small">{formatPeso(court.rate)}/hour · {court.hoursLabel}</span></h3>
          {items.length === 0 && <p className="muted">No bookings, sessions or blocks.</p>}
          <ul className="agenda__list">
            {items.map((it) => (
              <li key={`${it.kind}-${it.id}-${it.start}`}>
                <span className="agenda__time">{formatRange(it.start, it.end)}</span>
                {it.kind === 'booking' && <button type="button" className="link-btn" onClick={() => onBooking(it.id)}>{it.reference} · {it.playerName}</button>}
                {it.kind === 'booking' && <StatusBadge status={it.status} />}
                {it.kind === 'session' && <span>{it.title} · {it.reserved}/{it.capacity} joined</span>}
                {it.kind === 'block' && <button type="button" className="link-btn" onClick={() => onBlock({ ...it, courtName: court.name })}>Blocked · {it.reason}</button>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function BlockDetails({ block, onClose, onRemoved }) {
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  async function remove() {
    setBusy(true);
    try { await api.del(`/staff/blocks/${block.id}`); onRemoved(); } catch (e) { setError(e.message); setBusy(false); }
  }
  return (
    <Modal title={`${block.courtName} blocked`} eyebrow="Temporary closure" onClose={onClose}>
      <p><strong>{block.reason}</strong> · {formatRange(block.startHour, block.endHour)}</p>
      {error && <p className="alert alert--error">{error}</p>}
      <div className="row-gap">
        <button type="button" className="btn btn--danger" onClick={remove} disabled={busy}>Remove block</button>
        <button type="button" className="btn btn--outline" onClick={onClose}>Keep</button>
      </div>
    </Modal>
  );
}
