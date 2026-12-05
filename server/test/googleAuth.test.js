// Unit tests for the Google OAuth callback decision (lib/googleAuth.js).
// Pure logic only — fetch and Mongo sit above these functions in the route.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decideGoogleCallback,
  googleLoginSet,
  googleInsertDefaults,
  googleLinkSet,
} from '../lib/googleAuth.js';

const PROFILE = {
  sub: 'g-123',
  email: 'someone@gmail.com',
  email_verified: true,
  name: 'Someone',
  picture: 'https://lh3.googleusercontent.com/a/pic',
};

test('a valid profile logs in', () => {
  const d = decideGoogleCallback({ profile: PROFILE });
  assert.equal(d.action, 'login');
});

test('a profile without sub fails', () => {
  const d = decideGoogleCallback({ profile: { ...PROFILE, sub: '' } });
  assert.equal(d.action, 'fail');
});

test('an UNVERIFIED email fails — verified email is the whole trust basis', () => {
  for (const bad of [false, undefined, 'true', 1]) {
    const d = decideGoogleCallback({ profile: { ...PROFILE, email_verified: bad } });
    assert.equal(d.action, 'fail', `email_verified=${String(bad)} must fail`);
  }
});

test('link mode without a session fails the link, not the whole login', () => {
  const d = decideGoogleCallback({ profile: PROFILE, linkMode: true, sessionUserId: null });
  assert.equal(d.action, 'link-fail');
});

test('link mode when the googleId belongs to ANOTHER user is rejected', () => {
  const d = decideGoogleCallback({
    profile: PROFILE,
    linkMode: true,
    sessionUserId: 'user-a',
    ownerUserId: 'user-b',
  });
  assert.equal(d.action, 'link-taken');
});

test('re-linking your own googleId is a friendly no-op', () => {
  const d = decideGoogleCallback({
    profile: PROFILE,
    linkMode: true,
    sessionUserId: 'user-a',
    ownerUserId: 'user-a',
  });
  assert.equal(d.action, 'link-already');
});

test('link mode with a free googleId links', () => {
  const d = decideGoogleCallback({
    profile: PROFILE,
    linkMode: true,
    sessionUserId: 'user-a',
    ownerUserId: null,
  });
  assert.equal(d.action, 'link');
});

test('login $set refreshes avatar/email but never touches names', () => {
  const set = googleLoginSet(PROFILE);
  assert.equal(set.avatarUrl, PROFILE.picture);
  assert.equal(set.email, PROFILE.email);
  assert.equal(set.emailVerified, true);
  assert.equal('globalName' in set, false);
  assert.equal('username' in set, false);
  assert.equal('discordId' in set, false);
});

test('insert defaults seed name and email local-part username', () => {
  const d = googleInsertDefaults(PROFILE);
  assert.equal(d.globalName, 'Someone');
  assert.equal(d.username, 'someone');
});

test('linking only fills BLANK fields — the Discord identity is never overwritten', () => {
  const discordUser = {
    email: 'old@discord.com',
    avatarUrl: '',
    globalName: 'DiscordName',
  };
  const set = googleLinkSet(PROFILE, discordUser);
  assert.equal(set.googleId, PROFILE.sub);
  assert.equal('email' in set, false, 'existing email kept');
  assert.equal(set.avatarUrl, PROFILE.picture, 'blank avatarUrl filled');
  assert.equal('globalName' in set, false);
  assert.equal('discordId' in set, false);
});
