// Cebu local time helpers. Asia/Manila is UTC+8 all year (no DST), so we can
// work with plain 'YYYY-MM-DD' dates and whole hours.
export const TZ = 'Asia/Manila';

/** Current Cebu date and hour. `now` is injectable for tests. */
export function manilaNow(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
    }).formatToParts(now).map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

export function isValidDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function isWeekend(date) {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

export function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** True when the hour on that date has already started in Cebu. */
export function isPast(date, hour, now = manilaNow()) {
  return date < now.date || (date === now.date && hour <= now.hour);
}

export function formatHour(h) {
  const hh = h % 24;
  const suffix = hh < 12 ? 'AM' : 'PM';
  const twelve = hh % 12 === 0 ? 12 : hh % 12;
  return `${twelve}:00 ${suffix}`;
}
