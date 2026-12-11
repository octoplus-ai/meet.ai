import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMeetingUrl, extractMeetingUrl, enabledPlatforms, requireEnabledMeeting, meetingLimitMinutes } from '../shared/meeting-platform.js';

test('canonical providers preserve private link tokens without treating them as passcodes', () => {
  const zoom = parseMeetingUrl('https://us02web.zoom.us/j/12345678901?pwd=opaque%2Btoken#discard');
  assert.equal(zoom.platform, 'zoom'); assert.equal(zoom.browserJoinUrl, 'https://us02web.zoom.us/wc/12345678901/join?pwd=opaque%2Btoken');
  assert.equal(zoom.passcode, undefined);
  for (const host of ['teams.microsoft.com', 'teams.live.com', 'teams.cloud.microsoft']) {
    assert.equal(parseMeetingUrl(`https://${host}/meet/123456789012?p=private`).platform, 'teams');
    assert.equal(parseMeetingUrl(`https://${host}/l/meetup-join/19%3ameeting_YWJj%40thread.v2/0?context=%7B%7D`).platform, 'teams');
  }
  for (const url of ['https://meet.google.com/abc-defg-hij', 'https://meet.google.com/lookup/school-1']) assert.equal(parseMeetingUrl(url).platform, 'google_meet');
  assert.equal(parseMeetingUrl('https://zoom.us/my/private-room').meetingId, undefined);
});

test('host spoofing, unsafe protocols, userinfo, nonmeeting pages and malformed paths fail closed', () => {
  for (const url of ['https://zoom.us.evil.test/j/12345678901', 'https://example.com/?next=https://meet.google.com/abc-defg-hij',
    'https://meet.google.com@evil.test/abc-defg-hij', 'https://user:pass@zoom.us/j/12345678901', 'http://zoom.us/j/12345678901',
    'https://zoom.us:8443/j/12345678901', 'https://zoom.us/j/123', 'https://zoom.us/profile', 'https://teams.cloud.microsoft.com/meet/123456789012',
    'https://teams.microsoft.com/l/meetup-join/19%253ameeting_YWJj%2540thread.v2/0', 'https://meet.google.com/a',
    'https://zoom.us\\@evil.test/j/12345678901', 'javascript:alert(1)', 'file:///tmp/test', '\nhttps://meet.google.com/abc-defg-hij', null]) {
    assert.throws(() => parseMeetingUrl(url), error => ['invalid_meeting_url', 'unsupported_platform'].includes(error.code) && !error.message.includes('https:'));
  }
});

test('Zoom host-start links become guest joins and discard all host or handoff parameters', () => {
  const start = 'https://app.zoom.us/wc/12345678901/start?zak=fixture-host-credential&pwd=opaque%2Btoken%2F%3D&role=1&launch=true&handoff_token=fixture-handoff#host';
  const parsed = parseMeetingUrl(start);
  assert.equal(parsed.platform, 'zoom'); assert.equal(parsed.meetingId, '12345678901');
  assert.equal(parsed.url, 'https://app.zoom.us/j/12345678901?pwd=opaque%2Btoken%2F%3D');
  assert.equal(parsed.browserJoinUrl, 'https://app.zoom.us/wc/12345678901/join?pwd=opaque%2Btoken%2F%3D');
  assert.equal(parsed.passcode, undefined);
  assert.deepEqual([...new URL(parsed.url).searchParams.keys()], ['pwd']);
  assert.deepEqual(parseMeetingUrl(parsed.url), parsed, 'Normalization remains stable across app/orchestrator/worker');
  assert.equal(parseMeetingUrl('https://app.zoom.us/wc/12345678901/start/?zak=fixture&launch=1').url, 'https://app.zoom.us/j/12345678901');
  assert.throws(() => requireEnabledMeeting(start), { code: 'platform_disabled', status: 409 });
  assert.equal(requireEnabledMeeting(start, { BOT_ENABLED_PLATFORMS: 'zoom' }).browserJoinUrl, parsed.browserJoinUrl);
  for (const bad of ['https://app.zoom.us.evil.test/wc/12345678901/start', 'https://app.zoom.us/wc/123/start', 'https://app.zoom.us/wc/12345678901/start/extra', 'https://user:pass@app.zoom.us/wc/12345678901/start']) {
    assert.throws(() => parseMeetingUrl(bad), error => ['invalid_meeting_url', 'unsupported_platform'].includes(error.code));
  }
});

test('calendar extraction converts Zoom host-start invitations to guest URLs without host tokens', () => {
  const start = 'https://app.zoom.us/wc/12345678901/start?launch=1&pwd=fixture%2Btoken&zak=fixture-host';
  const expected = 'https://app.zoom.us/j/12345678901?pwd=fixture%2Btoken';
  for (const event of [
    { hangoutLink: start },
    { conferenceData: { entryPoints: [{ entryPointType: 'video', uri: start }] } },
    { description: `<a href="${start.replaceAll('&', '&amp;')}">Join meeting</a>` },
    { location: `Join: (${start}).` },
  ]) assert.equal(extractMeetingUrl(event), expected);
});

test('calendar extracts direct, HTML and plain-text links consistently', () => {
  const url = 'https://zoom.us/j/12345678901?pwd=abc&from=calendar';
  assert.equal(extractMeetingUrl({description: `<a href="${url.replace('&', '&amp;')}">Join</a>`}), url);
  assert.equal(extractMeetingUrl({location: `Join: (${url}).`}), url);
  assert.equal(extractMeetingUrl({conferenceData: {entryPoints: [{entryPointType:'phone',uri:'tel:123'}]},onlineMeeting:{joinUrl:'https://teams.live.com/meet/123456789012?p=x'}}), 'https://teams.live.com/meet/123456789012?p=x');
  assert.equal(extractMeetingUrl({description:'https://zoom.us.evil.test/j/12345678901'}), null);
  assert.equal(extractMeetingUrl({hangoutLink:'https://meet.google.com/abc-defg-hij',description:url}), 'https://meet.google.com/abc-defg-hij');
});

test('invitations whose links were wrapped by Safe Links or Google redirects still arm the bot', () => {
  const teams = 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_ZDk1YjY5NjYtYjU3Ni00NzQ1LWE0OTMtZDY1NWY1NjI0ZjBk%40thread.v2/0?context=%7b%22Tid%22%3a%2272f988bf%22%7d';
  const safe = (inner, region = 'nam12') => `https://${region}.safelinks.protection.outlook.com/?url=${encodeURIComponent(inner)}&data=05%7C02%7Cx%40acme.test%7C1&sdata=abc%3D&reserved=0`;
  // Outlook HTML body as Google Calendar stores it: escaped ampersands inside an anchor.
  assert.equal(extractMeetingUrl({description: `<a href="${safe(teams).replaceAll('&', '&amp;')}">Join the meeting now</a>`}), parseMeetingUrl(teams).url);
  assert.equal(extractMeetingUrl({description: `Unirse: ${safe('https://teams.microsoft.com/meet/2345678901234?p=Secret1', 'eur03')}`}), 'https://teams.microsoft.com/meet/2345678901234?p=Secret1');
  assert.equal(extractMeetingUrl({location: safe('https://us02web.zoom.us/j/81234567890?pwd=AbC')}), 'https://us02web.zoom.us/j/81234567890?pwd=AbC');
  assert.equal(extractMeetingUrl({description: `https://www.google.com/url?q=${encodeURIComponent('https://meet.google.com/abc-defg-hij')}&sa=D&source=calendar`}), 'https://meet.google.com/abc-defg-hij');
  // The wrapped link is held to the same rules: lookalike wrappers and unsafe inner links are ignored.
  assert.equal(extractMeetingUrl({description: safe('https://zoom.us.evil.test/j/12345678901')}), null);
  assert.equal(extractMeetingUrl({description: `https://safelinks.protection.outlook.com.evil.test/?url=${encodeURIComponent(teams)}`}), null);
  assert.equal(extractMeetingUrl({description: `https://www.google.com/search?q=${encodeURIComponent('https://meet.google.com/abc-defg-hij')}`}), null);
  assert.equal(extractMeetingUrl({description: safe('http://zoom.us/j/12345678901')}), null);
  // A link copied from Outlook and pasted into "send the bot now" is unwrapped the same way.
  assert.deepEqual(parseMeetingUrl(safe('https://teams.microsoft.com/meet/2345678901234?p=Secret1')), parseMeetingUrl('https://teams.microsoft.com/meet/2345678901234?p=Secret1'));
  // WHATWG URL parsing silently drops newlines, so the decoded inner link is checked again.
  assert.throws(() => parseMeetingUrl(safe('https://zoom.us/j/123456\n78901')), /invalid_meeting_url/);
});

test('default rollout keeps only Meet, unknown values never enable new providers, caps at two hours', () => {
  assert.deepEqual([...enabledPlatforms({})], ['google_meet']);
  assert.deepEqual([...enabledPlatforms({BOT_ENABLED_PLATFORMS:'none'})], []);
  assert.deepEqual([...enabledPlatforms({BOT_ENABLED_PLATFORMS:'all,zoomish'})], []);
  assert.deepEqual([...enabledPlatforms({BOT_ENABLED_PLATFORMS:'google_meet,zoom,teams,zoom'})], ['google_meet','zoom','teams']);
  assert.throws(() => requireEnabledMeeting('https://zoom.us/j/12345678901'), {code:'platform_disabled',status:409});
  assert.equal(meetingLimitMinutes(60),60); assert.equal(meetingLimitMinutes(180),180); assert.equal(meetingLimitMinutes(240),240); assert.equal(meetingLimitMinutes(600),240);
  assert.equal(meetingLimitMinutes('invalid'),120); assert.equal(meetingLimitMinutes(-1),120);
});

