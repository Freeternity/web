require('dotenv').config();

const nano = require('nano')(
  'http://' +
    process.env.admin_username +
    ':' +
    process.env.admin_password +
    '@localhost:5984'
);
const settings = require('../settings.js');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function subscriberDbName() {
  return settings.COUCHDB_PREFIX + settings.NEWSLETTER.SUBSCRIBERS_DB;
}

async function ensureSubscriberDb() {
  const name = subscriberDbName();
  try {
    await nano.db.get(name);
  } catch (e) {
    if (e.statusCode === 404) {
      await nano.db.create(name);
    } else {
      throw e;
    }
  }
  return nano.use(name);
}

function subscriberId(email) {
  return 'sub:' + String(email).trim().toLowerCase();
}

/**
 * Upsert a newsletter subscriber (clears unsubscribed_at).
 * @param {string} email
 * @param {string} source e.g. 'news', 'apply', 'login_modal'
 * @returns {{ ok: boolean, message?: string }}
 */
async function subscribeByEmail(email, source = 'web') {
  if (!settings.NEWSLETTER.ENABLED) {
    return { ok: false, message: 'Newsletter is disabled.' };
  }

  const normalized = String(email || '')
    .trim()
    .toLowerCase();
  if (!EMAIL_RE.test(normalized)) {
    return { ok: false, message: 'Invalid email address.' };
  }

  const _id = subscriberId(normalized);
  const now = new Date().toISOString();

  const db = await ensureSubscriberDb();
  let doc;
  try {
    doc = await db.get(_id);
    doc.email = normalized;
    doc.type = 'newsletter_subscriber';
    doc.subscribed_at = now;
    doc.source = source;
    delete doc.unsubscribed_at;
  } catch (err) {
    if (err.statusCode === 404) {
      doc = {
        _id,
        type: 'newsletter_subscriber',
        email: normalized,
        subscribed_at: now,
        source,
      };
    } else {
      throw err;
    }
  }
  await db.insert(doc);
  return {
    ok: true,
    message: 'You are subscribed to the daily newsletter. Thank you.',
  };
}

module.exports = {
  subscribeByEmail,
  EMAIL_RE,
};
