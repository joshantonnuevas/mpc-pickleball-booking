// Display helpers. All dates are Cebu-local 'YYYY-MM-DD' strings and whole hours.
const peso = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', maximumFractionDigits: 0 });
export const formatPeso = (n) => peso.format(n || 0);

export function formatHour(h) {
  const hh = ((h % 24) + 24) % 24;
  return `${hh % 12 === 0 ? 12 : hh % 12}:00 ${hh < 12 ? 'AM' : 'PM'}`;
}
export const formatRange = (start, end) => `${formatHour(start)}–${formatHour(end)}`;

const asUtc = (date) => new Date(`${date}T00:00:00Z`);
export const formatDateLong = (date) => asUtc(date).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
export const formatDateShort = (date) => asUtc(date).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
export const isWeekend = (date) => [0, 6].includes(asUtc(date).getUTCDay());

export const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

export const STATUS_TEXT = {
  pending: 'Pending confirmation',
  confirmed: 'Confirmed',
  declined: 'Declined',
  cancelled: 'Cancelled',
  checked_in: 'Checked in',
  waitlisted: 'Waitlisted',
  released: 'Released',
};

export const SESSION_TYPE_LABEL = { open_play: 'Open Play', clinic: 'Beginner clinic', private_lesson: 'Private lesson' };
export const SOURCE_LABEL = { online: 'Online', walk_in: 'Walk-in', phone: 'Phone', messenger: 'Messenger' };

export const PERIODS = [
  { key: 'overnight', label: 'Overnight', start: 0, end: 6 },
  { key: 'morning', label: 'Morning', start: 6, end: 12 },
  { key: 'afternoon', label: 'Afternoon', start: 12, end: 18 },
  { key: 'evening', label: 'Evening', start: 18, end: 24 },
];
