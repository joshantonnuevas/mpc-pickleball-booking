import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useVenue } from '../VenueContext.jsx';
import BookCourt from './BookCourt.jsx';
import SessionList from './SessionList.jsx';
import StatusLookup from './StatusLookup.jsx';

export default function PlayerPage() {
  const { venue } = useVenue();
  const [params, setParams] = useSearchParams();
  const [lookup, setLookup] = useState(null); // null | { reference?, mobile? }

  const tabs = [
    { value: 'court', label: 'Book a court' },
    venue.show_open_play && { value: 'open-play', label: 'Open Play' },
    venue.show_coaching && { value: 'coaching', label: 'Coaching' },
  ].filter(Boolean);
  const tab = tabs.some((t) => t.value === params.get('tab')) ? params.get('tab') : 'court';
  const setTab = (value) => setParams(value === 'court' ? {} : { tab: value }, { replace: true });

  return (
    <>
      <section className="hero">
        <div className="container">
          <p className="eyebrow eyebrow--lime">Reserve your court</p>
          <h1 className="hero__title">Book a court or join Open Play</h1>
          <p className="hero__lead">Choose your date and time for private play, or book a spot in a group session at your skill level.</p>
          <p className="hero__note">{venue.instructions}{venue.contact ? ` · ${venue.contact}` : ''}</p>
        </div>
      </section>
      <div className="container">
        <nav className="player-nav" aria-label="Booking type">
          <div className="player-nav__tabs" role="tablist">
            {tabs.map((t) => (
              <button key={t.value} type="button" role="tab" aria-selected={tab === t.value}
                className={`tab ${tab === t.value ? 'tab--active' : ''}`} onClick={() => setTab(t.value)}>{t.label}</button>
            ))}
          </div>
          <button type="button" className="btn btn--outline" onClick={() => setLookup({})}>Check booking status</button>
        </nav>
        <main id="main" className="player-main">
          {tab === 'court' && <BookCourt onCheckStatus={setLookup} />}
          {tab === 'open-play' && <SessionList kind="open_play" onCheckStatus={setLookup} />}
          {tab === 'coaching' && <SessionList kind="coaching" onCheckStatus={setLookup} />}
        </main>
      </div>
      {lookup && <StatusLookup initial={lookup} onClose={() => setLookup(null)} />}
    </>
  );
}
