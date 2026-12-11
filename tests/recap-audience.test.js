import test from 'node:test';
import assert from 'node:assert/strict';
import { isInternalRecipient, attendeeRecapAllowed } from '../api/lib/recap-prefs.js';

test('colleagues share the owner company domain; public mailbox domains never do', () => {
  assert.equal(isInternalRecipient('demetrio@getstafi.com', 'Ana@GetStafi.com'), true);
  assert.equal(isInternalRecipient('demetrio@getstafi.com', 'ria@gmail.com'), false);
  assert.equal(isInternalRecipient('someone@gmail.com', 'other@gmail.com'), false);
  assert.equal(isInternalRecipient('someone@outlook.com.ar', 'other@outlook.com.ar'), false);
  assert.equal(isInternalRecipient('', 'x@getstafi.com'), false);
});

test('attendee recap follows Meeting Reports, Internal and External Participant Access', () => {
  const owner = (sharing_prefs) => ({ email: 'demetrio@getstafi.com', plan: 'enterprise', sharing_prefs });
  assert.equal(attendeeRecapAllowed(owner({}), 'ana@getstafi.com'), true);
  assert.equal(attendeeRecapAllowed(owner({}), 'candidate@gmail.com'), false);
  assert.equal(attendeeRecapAllowed(owner({ externalAccess: true }), 'candidate@gmail.com'), true);
  assert.equal(attendeeRecapAllowed(owner({ internalAccess: false }), 'ana@getstafi.com'), false);
  assert.equal(attendeeRecapAllowed(owner({ autoRecap: false, externalAccess: true }), 'candidate@gmail.com'), false);
  assert.equal(attendeeRecapAllowed(owner(null), 'ana@getstafi.com'), true);
});
