// Browser walkthrough of the acceptance scenarios. Saves screenshots (and,
// with RECORD=1, a video) to ./recordings. Needs the app running (npm start)
// on a freshly seeded database, and Playwright with Chromium installed.
//   STAFF_EMAIL=... STAFF_PASSWORD=... npm run e2e
const { chromium, devices } = require('playwright');
const fs = require('node:fs');
require('dotenv/config');

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const OUT = 'recordings';
const STAFF = { email: process.env.STAFF_EMAIL || 'staff@mactanpickleball.test', password: process.env.STAFF_PASSWORD };
const RECORD = process.env.RECORD === '1';
fs.mkdirSync(OUT, { recursive: true });

const cebuDate = (offset) => {
  const now = new Date(Date.now() + 8 * 3600e3 + offset * 86400e3);
  return now.toISOString().slice(0, 10);
};
const D1 = cebuDate(1); // seeded demo day
const D2 = cebuDate(2);
const results = [];
async function step(name, fn) {
  try { await fn(); results.push(['PASS', name]); console.log('PASS', name); }
  catch (e) { results.push(['FAIL', name, e.message]); console.log('FAIL', name, '\n   ', e.message.split('\n')[0]); }
}
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
const slot = (page, start) => page.locator('.slot', { hasText: new RegExp(`^.?${start.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}–`) }).first();
const pause = (page, ms = 600) => page.waitForTimeout(RECORD ? ms : 50);

(async () => {
  if (!STAFF.password) { console.error('Set STAFF_PASSWORD (same as used for npm run seed).'); process.exit(1); }
  const browser = await chromium.launch();
  const ctxOpts = (extra = {}) => ({ viewport: { width: 1440, height: 900 }, ...(RECORD ? { recordVideo: { dir: OUT, size: { width: 1440, height: 900 } } } : {}), ...extra });
  const playerCtx = await browser.newContext(ctxOpts());
  const staffCtx = await browser.newContext(ctxOpts());
  const player = await playerCtx.newPage();
  const staff = await staffCtx.newPage();
  let reference;

  await step('Player: multi-court request with rental gear, total checks out', async () => {
    await player.goto(BASE);
    await player.fill('#booking-date', D1);
    await player.waitForSelector('.slot');
    await pause(player);
    await player.click('.court-btn:has-text("Court 1")');
    await slot(player, '10:00 AM').click();
    await pause(player);
    await player.click('.court-btn:has-text("Court 2")');
    await slot(player, '11:00 AM').click();
    await pause(player);
    await player.click('.court-btn:has-text("Court 1")'); // switch back: selection kept
    expect(await slot(player, '10:00 AM').getAttribute('aria-pressed') === 'true', 'Court 1 selection lost after switching');
    await player.getByRole('button', { name: 'More Rental paddle' }).click();
    const lines = await player.locator('.review__court').count();
    expect(lines === 2, `expected 2 courts in review, got ${lines}`);
    const total = await player.locator('.grand-total strong').innerText();
    const rates = await player.locator('.court-btn__rate').allInnerTexts();
    const num = (s) => Number(s.replace(/[^\d]/g, ''));
    const expected = num(rates[0]) + num(rates[1]) + 80;
    expect(num(total) === expected, `total ${total} != ${expected}`);
    await player.fill('input[autocomplete="name"]', 'Ana Cruz');
    await player.fill('input[autocomplete="tel"]', '09175550101');
    await player.screenshot({ path: `${OUT}/01-player-review.png`, fullPage: true });
    await player.getByRole('button', { name: /Request booking/ }).click();
    await player.waitForSelector('.confirmation__ref');
    reference = await player.locator('.confirmation__ref').innerText();
    expect(/^MPC-\d+$/.test(reference), `bad reference ${reference}`);
    await player.screenshot({ path: `${OUT}/02-player-submitted.png` });
  });

  await step('Staff: sign in, find the pending request, confirm the whole request', async () => {
    await staff.goto(`${BASE}/staff`);
    await staff.fill('input[type=email]', STAFF.email);
    await staff.fill('input[type=password]', STAFF.password);
    await staff.click('button:has-text("Sign in")');
    await staff.waitForSelector('.pending-banner');
    await staff.click('text=View requests');
    await pause(staff);
    await staff.click(`.pending-row:has-text("${reference}")`);
    await staff.waitForSelector('.modal--drawer >> text=Confirm whole request');
    await pause(staff, 900);
    await staff.screenshot({ path: `${OUT}/03-staff-request-drawer.png` });
    await staff.click('text=Confirm whole request');
    await staff.waitForSelector('.modal--drawer .badge--confirmed');
    await staff.keyboard.press('Escape');
    await pause(staff);
    await staff.screenshot({ path: `${OUT}/04-staff-calendar.png` });
  });

  await step('Player: look up the reference and see Confirmed', async () => {
    await player.click('text=Check status');
    await player.waitForSelector('.lookup-result .badge--confirmed');
    await pause(player, 900);
    await player.screenshot({ path: `${OUT}/05-player-status-confirmed.png` });
    await player.keyboard.press('Escape');
    await player.click('text=Book more time');
  });

  await step('Staff: change a rate; the submitted quote stays the same', async () => {
    const before = await player.evaluate(async ([ref]) => (await (await fetch('/api/lookup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reference: ref, mobile: '09175550101' }) })).json()).total, [reference]);
    await staff.click('role=tab[name="Court settings"]');
    const rate = staff.locator('.court-card').first().getByLabel('Weekend rate (₱)');
    await rate.fill('999');
    await staff.locator('.court-card').first().getByRole('button', { name: 'Save rates' }).click();
    await staff.waitForSelector('.toast');
    const after = await player.evaluate(async ([ref]) => (await (await fetch('/api/lookup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reference: ref, mobile: '09175550101' }) })).json()).total, [reference]);
    expect(before === after, `quote changed ${before} -> ${after}`);
    await rate.fill('400');
    await staff.locator('.court-card').first().getByLabel('Weekday rate (₱)').fill('400');
    await staff.locator('.court-card').first().getByRole('button', { name: 'Save rates' }).click();
    await pause(staff);
  });

  await step('Conflict: two browsers pick the same free hour, only one is accepted, nothing partial saved', async () => {
    const other = await (await browser.newContext(ctxOpts())).newPage();
    for (const p of [player, other]) {
      await p.goto(BASE);
      await p.fill('#booking-date', D1);
      await p.waitForSelector('.slot');
      await p.click('.court-btn:has-text("Court 3")');
      await slot(p, '7:00 PM').click();
    }
    await other.click('.court-btn:has-text("Court 4")');
    await slot(other, '10:00 PM').click(); // a second, free hour in the losing request
    const fill = async (p, n, m) => { await p.fill('input[autocomplete="name"]', n); await p.fill('input[autocomplete="tel"]', m); };
    await fill(player, 'First Player', '09170000001');
    await fill(other, 'Second Player', '09170000002');
    await player.getByRole('button', { name: /Request booking/ }).click();
    await player.waitForSelector('.confirmation__ref');
    await other.getByRole('button', { name: /Request booking/ }).click();
    await other.waitForSelector('.alert--error');
    await pause(other, 900);
    await other.screenshot({ path: `${OUT}/06-conflict-rejected.png`, fullPage: false });
    const avail = await other.evaluate(async (d) => (await (await fetch(`/api/availability?date=${d}`)).json()), D1);
    const c4 = avail.courts.find((c) => c.name === 'Court 4').slots[22].status;
    expect(c4 === 'available', `Court 4 10PM should still be free, got ${c4}`);
    await other.context().close();
  });

  await step('Staff: decline a request and its slot reopens', async () => {
    await staff.click('role=tab[name="Calendar"]');
    await staff.fill('#staff-date', D1);
    await staff.click('text=View requests');
    await staff.click('.pending-row:has-text("First Player")');
    await staff.click('text=Decline request');
    await staff.click('text=Yes, decline');
    await staff.waitForSelector('.modal--drawer .badge--declined');
    await staff.keyboard.press('Escape');
    const s = await staff.evaluate(async (d) => (await (await fetch(`/api/availability?date=${d}`)).json()).courts.find((c) => c.name === 'Court 3').slots[19].status, D1);
    expect(s === 'available', `slot not reopened: ${s}`);
  });

  await step('Open Play: filters, full session offers waitlist, staff frees a spot and promotes', async () => {
    await player.goto(`${BASE}/?tab=open-play`);
    await player.fill('#open_play-date', D1);
    await player.waitForSelector('.session-card');
    for (const level of ['Beginner', 'Intermediate', 'Advanced']) {
      await player.click(`role=radio[name="${level}"]`);
      await player.waitForTimeout(300);
      const tags = await player.locator('.session-card .tag:first-child').allInnerTexts();
      expect(tags.length > 0 && tags.every((t) => t === level), `${level} filter shows ${tags}`);
    }
    // Advanced Challenge Court is seeded full.
    const card = player.locator('.session-card', { hasText: 'Advanced Challenge Court' });
    await card.getByRole('button', { name: 'Join waitlist' }).click();
    await card.getByLabel('Player name').fill('Wait Lister');
    await card.getByLabel('Mobile number').fill('09189990001');
    await card.locator('button[type=submit]').click();
    await card.locator('.badge--waitlisted').waitFor();
    await pause(player, 900);
    await player.screenshot({ path: `${OUT}/07-waitlisted.png` });

    await staff.click('role=tab[name="Sessions"]');
    const roster = staff.locator('.roster', { hasText: 'Advanced Challenge Court' });
    await roster.waitFor();
    expect(await roster.getByRole('button', { name: 'Promote' }).isDisabled(), 'promote should be disabled while full');
    await roster.locator('.roster__row--confirmed').first().getByRole('button', { name: 'Free spot' }).click();
    await staff.waitForTimeout(400);
    await roster.locator('.roster__row--waitlisted').getByRole('button', { name: 'Promote' }).click();
    await staff.waitForTimeout(400);
    await roster.locator('.roster__row', { hasText: 'Wait Lister' }).locator('.badge--confirmed').waitFor();
    await pause(staff, 900);
    await staff.screenshot({ path: `${OUT}/08-staff-promoted.png` });
  });

  await step('Coaching: book the last private-lesson place; its court time is not bookable privately', async () => {
    await player.goto(`${BASE}/?tab=coaching`);
    await player.fill('#coaching-date', D1);
    const card = player.locator('.session-card', { hasText: 'Private lesson' });
    await card.getByRole('button', { name: 'Request lesson' }).click();
    await card.getByLabel('Player name').fill('Lesson Taker');
    await card.getByLabel('Mobile number').fill('09189990002');
    await card.locator('button[type=submit]').click();
    await card.locator('.result-box').waitFor();
    await player.waitForTimeout(300);
    expect(/Full/.test(await card.locator('.tag').last().innerText()), 'lesson should show full');
    await player.goto(BASE);
    await player.fill('#booking-date', D1);
    await player.waitForSelector('.slot');
    await player.click('.court-btn:has-text("Court 1")');
    expect(await slot(player, '4:00 PM').isDisabled(), 'Court 1 4PM should be booked by the lesson');
  });

  await step('Staff: add a manual booking, duplicate is rejected; block time; reports', async () => {
    await staff.click('text=+ Add booking');
    await staff.fill('.modal input[type=date]', D2);
    await staff.getByLabel('Player name').fill('Walk In');
    await staff.getByLabel('Mobile number').fill('09181112222');
    await staff.click('.mini-slot:has-text("1:00 PM")');
    await staff.click('text=Save confirmed booking');
    await staff.waitForSelector('.toast');
    await staff.click('text=+ Add booking');
    await staff.fill('.modal input[type=date]', D2);
    await staff.waitForTimeout(300);
    expect(await staff.locator('.mini-slot', { hasText: /^1:00 PM/ }).first().isDisabled(), 'duplicate manual booking slot should be disabled');
    await staff.keyboard.press('Escape');
    await staff.click('text=Block time');
    await staff.screenshot({ path: `${OUT}/09-block-time.png` });
    await staff.click('button:has-text("Block 2 hours")');
    await staff.waitForSelector('.toast');
    await staff.click('role=tab[name="Reports"]');
    await staff.fill('#staff-date', D1);
    await staff.waitForSelector('.stat--dark');
    await pause(staff, 900);
    await staff.screenshot({ path: `${OUT}/10-reports.png`, fullPage: true });
  });

  await step('Access: wrong mobile reveals nothing; staff API refuses players', async () => {
    const r = await player.evaluate(async (ref) => {
      const a = await fetch('/api/lookup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reference: ref, mobile: '09999999999' }) });
      const b = await fetch('/api/staff/bookings?status=pending');
      return [a.status, await a.text(), b.status];
    }, reference);
    expect(r[0] === 404 && !r[1].includes('Ana'), 'lookup leaked details');
    expect(r[2] === 401, 'staff API not protected');
  });

  await step('Phone: complete a booking on a 390px screen, refresh, still findable', async () => {
    const phone = await browser.newContext({ ...devices['iPhone 13'], ...(RECORD ? { recordVideo: { dir: OUT, size: { width: 390, height: 844 } } } : {}) });
    const p = await phone.newPage();
    await p.goto(BASE);
    await p.fill('#booking-date', D2);
    await p.waitForSelector('.slot');
    await p.click('.court-btn:has-text("Court 2")');
    await slot(p, '9:00 AM').click();
    await p.screenshot({ path: `${OUT}/11-phone-slots.png` });
    await p.click('.mobile-bar button');
    await p.getByRole('button', { name: 'More Ball pack' }).click();
    await p.fill('input[autocomplete="name"]', 'Phone Player');
    await p.fill('input[autocomplete="tel"]', '+639171112233');
    await p.getByRole('button', { name: /Request booking/ }).click();
    await p.waitForSelector('.confirmation__ref');
    const ref = await p.locator('.confirmation__ref').innerText();
    await p.screenshot({ path: `${OUT}/12-phone-confirmation.png` });
    const width = await p.evaluate(() => document.documentElement.scrollWidth);
    expect(width <= 390, `horizontal scroll on phone: ${width}px`);
    await p.reload();
    await p.click('text=Check booking status');
    await p.locator('.modal input').first().fill(ref);
    await p.locator('.modal input[type=tel]').fill('09171112233');
    await p.locator('.modal button[type=submit]').click();
    await p.waitForSelector('.lookup-result .badge--pending');
    await p.screenshot({ path: `${OUT}/13-phone-lookup-after-refresh.png` });
    await phone.close();
  });

  await playerCtx.close();
  await staffCtx.close();
  await browser.close();
  const md = ['| Result | Scenario | Note |', '|---|---|---|', ...results.map(([r, n, e]) => `| ${r} | ${n} | ${e ? e.split('\n')[0] : ''} |`)].join('\n');
  fs.writeFileSync(`${OUT}/e2e-results.md`, `${md}\n`);
  const failed = results.filter((r) => r[0] === 'FAIL').length;
  console.log(`\n${results.length - failed}/${results.length} browser scenarios passed. Screenshots in ./${OUT}`);
  process.exit(failed ? 1 : 0);
})();
