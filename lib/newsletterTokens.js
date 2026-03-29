const crypto = require('crypto');

/**
 * HMAC token so unsubscribe links work without a login session.
 * Set NEWSLETTER_UNSUBSCRIBE_SECRET in production (.env).
 */
function unsubscribeToken(email, secret) {
  if (!secret) return '';
  const normalized = String(email || '')
    .trim()
    .toLowerCase();
  return crypto.createHmac('sha256', secret).update(normalized).digest('hex');
}

function verifyUnsubscribe(email, token, secret) {
  if (!email || !token || !secret) return false;
  const expected = unsubscribeToken(email, secret);
  if (expected.length !== token.length) return false;
  try {
    const a = Buffer.from(expected, 'hex');
    const b = Buffer.from(String(token).trim(), 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function buildUnsubscribeUrl(siteUrl, email, secret) {
  const base = (siteUrl || '').replace(/\/$/, '');
  const token = unsubscribeToken(email, secret);
  const qs = new URLSearchParams({ email: String(email).trim(), token });
  return `${base}/newsletter/unsubscribe?${qs.toString()}`;
}

module.exports = {
  unsubscribeToken,
  verifyUnsubscribe,
  buildUnsubscribeUrl,
};
