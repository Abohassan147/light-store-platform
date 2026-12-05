// Pure decision logic for the Google OAuth callback — extracted so every
// branch (unverified email, link without session, link taken) is unit-testable
// without mocking fetch or Mongo.

// profile: { sub, email, email_verified, name, picture } from Google userinfo.
// linkMode: the flow started as /api/auth/google?mode=link.
// sessionUserId: _id of the ls_user session at callback time (link mode only).
// ownerUserId: _id of the existing user that already holds this googleId.
export function decideGoogleCallback({
  profile,
  linkMode = false,
  sessionUserId = null,
  ownerUserId = null,
} = {}) {
  if (!profile?.sub) {
    return { action: 'fail', reason: 'حساب Google غير صالح — لا يوجد معرف مستخدم' };
  }
  if (profile.email_verified !== true) {
    return { action: 'fail', reason: 'بريد حساب Google غير موثق' };
  }
  if (linkMode) {
    if (!sessionUserId) return { action: 'link-fail', reason: 'لا توجد جلسة لربط الحساب' };
    if (ownerUserId && String(ownerUserId) === String(sessionUserId)) {
      return { action: 'link-already' };
    }
    if (ownerUserId) return { action: 'link-taken' };
    return { action: 'link' };
  }
  return { action: 'login' };
}

// Fields safe to refresh on EVERY Google login. Name/username are only seeded
// on first insert (see the route) so a linked Discord identity keeps its
// display name.
export function googleLoginSet(profile) {
  const set = { lastLoginAt: new Date(), emailVerified: true };
  if (profile.picture) set.avatarUrl = profile.picture;
  if (profile.email) set.email = profile.email;
  return set;
}

// Fields seeded only when the Google login CREATES the user.
export function googleInsertDefaults(profile) {
  return {
    globalName: profile.name || '',
    username: String(profile.email || '').split('@')[0] || '',
  };
}

// Fields attached when linking Google to an existing (Discord) account:
// only fill blanks — never overwrite the Discord identity.
export function googleLinkSet(profile, user) {
  const set = { googleId: profile.sub };
  if (profile.email && !user?.email) set.email = profile.email;
  if (profile.picture && !user?.avatarUrl) set.avatarUrl = profile.picture;
  if (profile.email_verified === true) set.emailVerified = true;
  return set;
}
