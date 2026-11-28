// Small shared building blocks. Status is always shown as text (and often an
// icon), never by colour alone.
import { useEffect, useId, useRef } from 'react';
import { STATUS_TEXT } from '../format.js';

export function StatusBadge({ status, children }) {
  return <span className={`badge badge--${status}`}>{children || STATUS_TEXT[status] || status}</span>;
}

export function Spinner({ label = 'Loading…' }) {
  return (
    <div className="loading" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" /> {label}
    </div>
  );
}

export function ErrorBox({ error, onRetry }) {
  if (!error) return null;
  return (
    <div className="alert alert--error" role="alert">
      <strong>Something went wrong.</strong> {error.message}
      {onRetry && <button type="button" className="link-btn" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export function Empty({ title, children }) {
  return (
    <div className="empty">
      <p className="empty__title">{title}</p>
      {children && <div className="empty__body">{children}</div>}
    </div>
  );
}

export function Field({ label, hint, error, children, id: givenId }) {
  const autoId = useId();
  const id = givenId || autoId;
  const child = typeof children === 'function' ? children({ id, 'aria-invalid': !!error, 'aria-describedby': error || hint ? `${id}-msg` : undefined }) : children;
  return (
    <div className={`field ${error ? 'field--error' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {child}
      {(error || hint) && <p id={`${id}-msg`} className={error ? 'field__error' : 'field__hint'}>{error || hint}</p>}
    </div>
  );
}

/** Accessible dialog: focus moves in, Escape closes, focus returns afterwards. */
export function Modal({ title, eyebrow, onClose, children, variant = 'center', labelledBy }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const previous = document.activeElement;
    const first = ref.current?.querySelector('input, select, textarea, button:not(.modal__close)') || ref.current;
    first?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab' && ref.current) {
        const f = [...ref.current.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((el) => !el.disabled);
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('no-scroll');
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('no-scroll');
      previous?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className={`modal modal--${variant}`} role="dialog" aria-modal="true" aria-labelledby={labelledBy || titleId} tabIndex={-1}>
        <button type="button" className="modal__close" onClick={onClose} aria-label="Close">×</button>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        {title && <h2 id={titleId} className="modal__title">{title}</h2>}
        {children}
      </div>
    </div>
  );
}

export function DateField({ label, value, onChange, min, id }) {
  return (
    <div className="date-field">
      <label htmlFor={id} className="date-field__label">{label}</label>
      <input id={id} type="date" className="input input--date" value={value} min={min} onChange={(e) => e.target.value && onChange(e.target.value)} />
    </div>
  );
}

export function Tabs({ tabs, value, onChange, label, className = '' }) {
  return (
    <div className={`tabs ${className}`} role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.value} type="button" role="tab" aria-selected={value === t.value}
          className={`tab ${value === t.value ? 'tab--active' : ''}`} onClick={() => onChange(t.value)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Stepper({ value, min = 0, max, onChange, label }) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" onClick={() => onChange(value - 1)} disabled={value <= min} aria-label={`Fewer ${label}`}>−</button>
      <output aria-live="polite">{value}</output>
      <button type="button" onClick={() => onChange(value + 1)} disabled={value >= max} aria-label={`More ${label}`}>+</button>
    </div>
  );
}

export const HOUR_OPTIONS = Array.from({ length: 24 }, (_, h) => h);
