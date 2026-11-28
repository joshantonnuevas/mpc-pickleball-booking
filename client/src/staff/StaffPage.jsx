// Staff workspace. The UI hides itself without a session, but the real
// protection is server-side: every /api/staff route checks the session cookie.
import { useState } from 'react';
import { api } from '../api.js';
import { useFlash, useLoader } from '../hooks.js';
import { useVenue } from '../VenueContext.jsx';
import { DateField, Spinner, Tabs } from '../components/ui.jsx';
import { formatDateLong } from '../format.js';
import Login from './Login.jsx';
import Calendar from './Calendar.jsx';
import Sessions from './Sessions.jsx';
import Settings from './Settings.jsx';
import Reports from './Reports.jsx';
import AddBookingModal from './AddBookingModal.jsx';
import BlockTimeModal from './BlockTimeModal.jsx';

const TABS = [
  { value: 'calendar', label: 'Calendar' },
  { value: 'sessions', label: 'Sessions' },
  { value: 'settings', label: 'Court settings' },
  { value: 'reports', label: 'Reports' },
];

export default function StaffPage() {
  const me = useLoader(() => api.get('/auth/me'), []);
  if (me.loading && !me.data) return <main className="container page-pad"><Spinner /></main>;
  if (!me.data?.user) return <Login onSignedIn={(user) => me.setData({ user })} />;
  return <Workspace user={me.data.user} onSignOut={async () => { await api.post('/auth/logout'); me.setData({ user: null }); }} />;
}

function Workspace({ user, onSignOut }) {
  const { today } = useVenue();
  const [tab, setTab] = useState('calendar');
  const [date, setDate] = useState(today);
  const [modal, setModal] = useState(null); // {type:'booking'|'block', preset}
  const [version, setVersion] = useState(0); // bump to make child views reload
  const [flash, setFlash] = useFlash();
  const changed = (msg) => { setVersion((v) => v + 1); if (msg) setFlash(msg); };

  return (
    <>
      <section className="hero hero--staff">
        <div className="container hero__row">
          <div>
            <p className="eyebrow eyebrow--lime">Staff workspace</p>
            <h1 className="hero__title hero__title--sm">Club operations</h1>
            <p className="hero__lead">Manage bookings, court availability, and daily performance.</p>
            <p className="hero__note">Signed in as {user.name} ({user.email}) · <button type="button" className="link-btn link-btn--light" onClick={onSignOut}>Sign out</button></p>
          </div>
          <div className="hero__actions">
            <button type="button" className="btn btn--ghost-dark" onClick={() => setModal({ type: 'block', preset: { date } })}>Block time</button>
            <button type="button" className="btn btn--lime" onClick={() => setModal({ type: 'booking', preset: { date } })}>+ Add booking</button>
          </div>
        </div>
      </section>
      <main id="main" className="container staff-main">
        <Tabs tabs={TABS} value={tab} onChange={setTab} label="Staff sections" className="tabs--card" />
        <div className="card date-bar">
          <div>
            <h2 className="date-bar__title">{formatDateLong(date)}</h2>
            <p className="muted small">Selected date · Cebu local time (UTC+8)</p>
          </div>
          <div className="date-bar__controls">
            <button type="button" className="btn btn--outline btn--small" onClick={() => setDate(shift(date, -1))} aria-label="Previous day">‹</button>
            <button type="button" className="btn btn--outline btn--small" onClick={() => setDate(today)}>Today</button>
            <button type="button" className="btn btn--outline btn--small" onClick={() => setDate(shift(date, 1))} aria-label="Next day">›</button>
            <DateField id="staff-date" label="Date" value={date} onChange={setDate} />
          </div>
        </div>
        {flash && <p className="toast" role="status">{flash}</p>}

        {tab === 'calendar' && <Calendar date={date} version={version} onChanged={changed} onSetDate={setDate}
          onAddBooking={(preset) => setModal({ type: 'booking', preset: { date, ...preset } })} />}
        {tab === 'sessions' && <Sessions date={date} version={version} onChanged={changed} />}
        {tab === 'settings' && <Settings onChanged={changed} />}
        {tab === 'reports' && <Reports date={date} version={version} />}
      </main>
      {modal?.type === 'booking' && <AddBookingModal preset={modal.preset} onClose={() => setModal(null)} onSaved={(r) => { setModal(null); changed(`Saved confirmed booking ${r.reference}.`); }} />}
      {modal?.type === 'block' && <BlockTimeModal preset={modal.preset} onClose={() => setModal(null)} onSaved={() => { setModal(null); changed('Court time blocked.'); }} />}
    </>
  );
}

function shift(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
