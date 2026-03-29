require('dotenv').config();

const express = require('express');
const router = express.Router();
const nano = require('nano')(
  'http://' +
    process.env.admin_username +
    ':' +
    process.env.admin_password +
    '@localhost:5984'
);
const settings = require('../settings.js');
const { verifyUnsubscribe } = require('../lib/newsletterTokens.js');
const { subscribeByEmail, EMAIL_RE } = require('../lib/newsletterSubscriber.js');

async function ensureSubscriberDb() {
  const name = settings.COUCHDB_PREFIX + settings.NEWSLETTER.SUBSCRIBERS_DB;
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
 * POST /subscribe  (mount at /newsletter and /api/newsletter)
 */
router.post('/subscribe', async (req, res) => {
  const email = String(req.body && req.body.email ? req.body.email : '');

  try {
    const result = await subscribeByEmail(email, 'news');
    if (!result.ok) {
      const status =
        result.message === 'Newsletter is disabled.' ? 503 : 400;
      return res.status(status).json({
        ok: false,
        message:
          result.message === 'Invalid email address.'
            ? 'Please enter a valid email address.'
            : result.message,
      });
    }
    return res.json({ ok: true, message: result.message });
  } catch (err) {
    console.error('Newsletter subscribe error:', err);
    return res.status(500).json({ ok: false, message: 'Could not save subscription.' });
  }
});

/**
 * GET /unsubscribe?email=&token=
 */
router.get('/unsubscribe', async (req, res) => {
  const secret = settings.NEWSLETTER.UNSUBSCRIBE_SECRET;
  if (!secret) {
    return res.status(500).send('Newsletter is not configured (missing NEWSLETTER_UNSUBSCRIBE_SECRET).');
  }

  const email = String(req.query.email || '')
    .trim()
    .toLowerCase();
  const token = String(req.query.token || '').trim();

  if (!EMAIL_RE.test(email) || !verifyUnsubscribe(email, token, secret)) {
    return res.status(400).send('Invalid or expired unsubscribe link.');
  }

  try {
    const db = await ensureSubscriberDb();
    const _id = subscriberId(email);
    let doc;
    try {
      doc = await db.get(_id);
    } catch (err) {
      if (err.statusCode === 404) {
        doc = {
          _id,
          email,
          type: 'newsletter_subscriber',
        };
      } else {
        throw err;
      }
    }
    doc.email = email;
    doc.unsubscribed_at = new Date().toISOString();
    await db.insert(doc);

    res.set('Content-Type', 'text/html; charset=utf-8');
    return res.send(`<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Unsubscribed</title></head>
<body style="font-family: system-ui, sans-serif; max-width: 520px; margin: 2rem auto; padding: 1rem;">
  <h1>Unsubscribed</h1>
  <p><strong>${email}</strong> will no longer receive the Freeternity newsletter.</p>
  <p><a href="${settings.SITE_URL}/news">Back to news</a></p>
  <hr>
  <p style="color:#666;font-size:12px;">${settings.NAME}<br>${settings.NEWSLETTER_FOOTER_ADDRESS}</p>
</body></html>`);
  } catch (err) {
    console.error('Newsletter unsubscribe error:', err);
    return res.status(500).send('Could not process unsubscribe.');
  }
});

module.exports = router;
