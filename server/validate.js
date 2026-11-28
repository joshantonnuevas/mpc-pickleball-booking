import { badRequest } from './errors.js';

/** Accepts 09XXXXXXXXX, 9XXXXXXXXX, +639XXXXXXXXX or 639XXXXXXXXX; returns 09XXXXXXXXX. */
export function normalizeMobile(input) {
  const digits = String(input ?? '').replace(/[\s()-]/g, '');
  let m;
  if ((m = digits.match(/^(?:\+?63|0)?(9\d{9})$/))) return `0${m[1]}`;
  return null;
}

export function requireMobile(input) {
  const m = normalizeMobile(input);
  if (!m) throw badRequest('Enter a Philippine mobile number like 09171234567 or +639171234567.', { field: 'mobile' });
  return m;
}

export function requireName(input, field = 'name') {
  const s = String(input ?? '').trim().replace(/\s+/g, ' ');
  if (s.length < 2 || s.length > 80) throw badRequest('Enter a name between 2 and 80 characters.', { field });
  return s;
}

export function requireInt(value, field, { min = -Infinity, max = Infinity } = {}) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw badRequest(`Invalid ${field}.`, { field });
  return n;
}

export function requireText(value, field, { max = 200, required = true } = {}) {
  const s = String(value ?? '').trim();
  if (required && !s) throw badRequest(`${field} is required.`, { field });
  if (s.length > max) throw badRequest(`${field} is too long.`, { field });
  return s;
}
