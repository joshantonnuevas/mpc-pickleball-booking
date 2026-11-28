import { NavLink, Route, Routes } from 'react-router-dom';
import { useEffect } from 'react';
import { api } from './api.js';
import { useLoader } from './hooks.js';
import { VenueContext } from './VenueContext.jsx';
import { Spinner, ErrorBox } from './components/ui.jsx';
import PlayerPage from './player/PlayerPage.jsx';
import StaffPage from './staff/StaffPage.jsx';

export default function App() {
  const venue = useLoader(() => api.get('/venue'), []);
  const v = venue.data?.venue;

  useEffect(() => { if (v) document.title = `${v.name} · Court booking`; }, [v]);

  if (!venue.data) {
    return <main className="boot">{venue.error ? <ErrorBox error={venue.error} onRetry={venue.reload} /> : <Spinner label="Loading venue…" />}</main>;
  }

  return (
    <VenueContext.Provider value={{ ...venue.data, reload: venue.reload }}>
      <a href="#main" className="skip-link">Skip to content</a>
      <header className="topbar">
        <div className="container topbar__inner">
          <div className="brand">
            <span className="brand__logo" aria-hidden="true">{v.initials}</span>
            <span>
              <span className="brand__name">{v.name}</span>
              <span className="brand__loc">{v.location}</span>
            </span>
          </div>
          <nav className="view-switch" aria-label="Choose view">
            <span className="view-switch__label">Demo view</span>
            <div className="view-switch__group">
              <NavLink to="/" end className="view-switch__btn">Player</NavLink>
              <NavLink to="/staff" className="view-switch__btn">Staff</NavLink>
            </div>
          </nav>
        </div>
      </header>
      <Routes>
        <Route path="/staff/*" element={<StaffPage />} />
        <Route path="*" element={<PlayerPage />} />
      </Routes>
      <footer className="footer">
        <div className="container footer__inner">
          <strong>{v.name}</strong>
          <span>{v.location}{v.contact ? ` · ${v.contact}` : ''}</span>
        </div>
      </footer>
    </VenueContext.Provider>
  );
}
