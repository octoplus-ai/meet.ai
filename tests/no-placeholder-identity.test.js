// The app started as a mock: settings showed "nicolas@octomeet.ai is connected" to every tester, copied a
// made-up scheduling link and pointed support to a domain that does not exist. Keep that data out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('no mock identity, fake scheduling link or dead support address in the app', async () => {
  const src = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
  for (const bad of ['nicolas@octomeet.ai', '82n88', 'support@octomeet.ai', "Nicolas's Assistant", 'cal.octomeet.ai/nicolas']) assert.equal(src.includes(bad), false, bad);
  assert.match(src, /<IntegRow name="Google Calendar" brand="googleCalendar" connectedAs=\{user\?\.calendarReady === false \? null : user\?\.email\}/);
  assert.match(src, /const COMPANY = \/@octoplusteam\\.com\$\/i\.test\(user\?\.email \|\| ""\)/);
});
