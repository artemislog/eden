import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { demoGoogleSnapshot, demoService, demoBody, demoTransform } from '../demo.mjs';

test('demo snapshot has no real account names and upcoming events', () => {
  const s = demoGoogleSnapshot();
  assert.equal(s.account.displayName, 'Demo');
  assert.ok(s.calendar.events.length >= 3);
  assert.ok(s.calendar.events.every(e => e.account === 'Demo'));
  assert.ok(JSON.stringify(s).includes('@') === false, 'no email addresses');
});

test('demo appliance actions never reach Nature Remo', () => {
  const r = demoService('applianceAction', { applianceId: 'demo-tv', action: 'power' });
  assert.equal(r.sent, true);
  assert.match(r.message, /デモ/);
  assert.equal(demoService('remo').appliances.length, 3);
});

test('public data falls through, weather is pinned to Tokyo', () => {
  assert.equal(demoService('news'), null);
  assert.equal(demoService('weather'), null);
  const b = demoBody('weather', { lat: 1, lon: 2 });
  assert.equal(Math.round(b.lat), 36);
});

test('dashboard transform removes work-side app names and script URLs', async () => {
  const src = await readFile(new URL('../public/dashboard.mjs', import.meta.url), 'utf8');
  const out = demoTransform('dashboard.mjs', src);
  assert.ok(!/OmniHub/.test(out));
  assert.ok(!/script\.google\.com\/macros\/s\//.test(out));
  assert.ok(!/docs\.google\.com\/spreadsheets\/d\//.test(out));
});
