// Data-minimization helpers for the Monitoring Center. Manager-level admins
// get masked personal data; only the super-admin tier (Discord Admin role or
// the ADMIN_DISCORD_IDS emergency list) sees full values. Pure and
// unit-tested — routes/adminMonitoring.js applies them per request.

export function maskEmail(email) {
  const raw = String(email || '');
  if (!raw || !raw.includes('@')) return raw ? '***' : '';
  const [local, domain] = raw.split('@');
  const visible = local.slice(0, 2);
  return `${visible}${'*'.repeat(Math.max(2, local.length - 2))}@${domain}`;
}

export function maskIp(ip) {
  const raw = String(ip || '');
  if (!raw) return '';
  if (raw.includes('.')) {
    // IPv4 (possibly ::ffff: mapped): keep the first two octets
    const parts = raw.split('.');
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.*.*`;
  }
  if (raw.includes(':')) {
    // IPv6: keep the first two groups
    const groups = raw.split(':').filter(Boolean);
    return `${groups.slice(0, 2).join(':')}::****`;
  }
  return `${raw.slice(0, 4)}****`;
}

// Applies masking to a plain object IN PLACE-free copy for the given
// privilege. `full` (super admin) returns the object untouched.
export function maskFields(obj, { full = false, emailKeys = [], ipKeys = [] } = {}) {
  if (full || !obj) return obj;
  const out = { ...obj };
  for (const key of emailKeys) if (key in out) out[key] = maskEmail(out[key]);
  for (const key of ipKeys) if (key in out) out[key] = maskIp(out[key]);
  return out;
}
