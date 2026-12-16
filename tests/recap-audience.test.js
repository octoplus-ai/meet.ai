import test from 'node:test';
import assert from 'node:assert/strict';
import { isInternalRecipient, attendeeRecapAllowed, prefsForLevel, shareLevel, SHARE_LEVELS } from '../api/lib/recap-prefs.js';

test('colleagues share the owner company domain; public mailbox domains never do', () => {
  assert.equal(isInternalRecipient('demetrio@getstafi.com', 'Ana@GetStafi.com'), true);
  assert.equal(isInternalRecipient('demetrio@getstafi.com', 'ria@gmail.com'), false);
  assert.equal(isInternalRecipient('someone@gmail.com', 'other@gmail.com'), false);
  assert.equal(isInternalRecipient('someone@outlook.com.ar', 'other@outlook.com.ar'), false);
  assert.equal(isInternalRecipient('', 'x@getstafi.com'), false);
});

test('attendee recap follows the share level: only me (default), my company, outside my company', () => {
  const owner = (sharing_prefs) => ({ email: 'demetrio@getstafi.com', plan: 'enterprise', sharing_prefs });
  assert.equal(attendeeRecapAllowed(owner({}), 'ana@getstafi.com'), false, 'default: only me');
  assert.equal(attendeeRecapAllowed(owner(null), 'ana@getstafi.com'), false);
  assert.equal(attendeeRecapAllowed(owner({ shareLevel: 'org' }), 'ana@getstafi.com'), true);
  assert.equal(attendeeRecapAllowed(owner({ shareLevel: 'org' }), 'candidate@gmail.com'), false);
  assert.equal(attendeeRecapAllowed(owner({ shareLevel: 'external' }), 'candidate@gmail.com'), true);
  assert.equal(attendeeRecapAllowed(owner({ shareLevel: 'external' }), 'candidate@gmail.com', { externalAllowed: false }), false, 'company policy');
  assert.equal(attendeeRecapAllowed(owner({ shareLevel: 'external' }), 'ana@getstafi.com', { externalAllowed: false }), true);
  assert.equal(attendeeRecapAllowed(owner({ shareLevel: 'org' }), 'ana@stafi.co', { orgDomains: ['getstafi.com', 'stafi.co'] }), true, 'other company domain');
  // Explicit choices from the older three switches keep their meaning.
  assert.equal(attendeeRecapAllowed(owner({ autoRecap: true }), 'ana@getstafi.com'), true);
  assert.equal(attendeeRecapAllowed(owner({ autoRecap: true, externalAccess: true }), 'candidate@gmail.com'), true);
  assert.equal(attendeeRecapAllowed(owner({ autoRecap: true, internalAccess: false }), 'ana@getstafi.com'), false);
  assert.equal(attendeeRecapAllowed(owner({ autoRecap: false, externalAccess: true }), 'candidate@gmail.com'), false);
  assert.equal(attendeeRecapAllowed(owner({ externalAccess: true }), 'candidate@gmail.com'), false, 'a switch alone, Meeting Reports never turned on');
});

test('share levels map back to the older switches', () => {
  assert.deepEqual(prefsForLevel('me'), { shareLevel: 'me', autoRecap: false, internalAccess: false, externalAccess: false });
  assert.deepEqual(prefsForLevel('org'), { shareLevel: 'org', autoRecap: true, internalAccess: true, externalAccess: false });
  assert.deepEqual(prefsForLevel('external'), { shareLevel: 'external', autoRecap: true, internalAccess: true, externalAccess: true });
  for (const level of SHARE_LEVELS) assert.equal(shareLevel({ sharing_prefs: prefsForLevel(level) }), level);
  assert.equal(shareLevel({ sharing_prefs: { shareLevel: 'bogus', autoRecap: true } }), 'org');
  // Older accounts: internal off + external on was never "share with everyone".
  assert.equal(shareLevel({ sharing_prefs: { autoRecap: true, internalAccess: false, externalAccess: true } }), 'me');
  assert.equal(shareLevel({ sharing_prefs: { autoRecap: true, externalAccess: true } }), 'external');
  assert.equal(shareLevel({}), 'me', 'never chose: only me');
});
