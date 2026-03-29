/**
 * Daily newsletter worker (Postfix SMTP localhost:25 or sendmail).
 *   node src/sendNewsletter.js
 */

require('dotenv').config({ path: require('path').join(__dirname, '.env') });
require('dotenv').config();

const nano = require('nano')(
  'http://' +
    process.env.admin_username +
    ':' +
    process.env.admin_password +
    '@localhost:5984'
);
const nodemailer = require('nodemailer');
const settings = require('../settings.js');
const { buildUnsubscribeUrl } = require('../lib/newsletterTokens.js');

const newsDb = nano.use(settings.COUCHDB_PREFIX + 'news');
const usersDb = nano.use(settings.COUCHDB_PREFIX + 'users');
const applicationsDb = nano.use(settings.COUCHDB_PREFIX + 'applications');
const subscribersDbName = settings.COUCHDB_PREFIX + settings.NEWSLETTER.SUBSCRIBERS_DB;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function escapeHtml(s) {
  if (s == null) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function parseNewsMs(doc) {
  const candidates = [
    doc && doc.normalized_timestamp,
    doc && doc.timestamp,
    doc && doc.publishedAt,
  ];
  for (const v of candidates) {
    if (!v) continue;
    const ms = new Date(v).getTime();
    if (!Number.isNaN(ms)) return ms;
  }
  return 0;
}

async function ensureSubscriberDb() {
  try {
    await nano.db.get(subscribersDbName);
  } catch (e) {
    if (e.statusCode === 404) await nano.db.create(subscribersDbName);
    else throw e;
  }
  return nano.use(subscribersDbName);
}

async function isEmailSuppressed(email) {
  const em = String(email).trim().toLowerCase();
  const db = await ensureSubscriberDb();
  try {
    const doc = await db.get('sub:' + em);
    return !!doc.unsubscribed_at;
  } catch (e) {
    if (e.statusCode === 404) return false;
    throw e;
  }
}

async function collectRecipientEmails() {
  const set = new Set();
  const db = await ensureSubscriberDb();

  const subBody = await db.list({ include_docs: true });
  for (const row of subBody.rows || []) {
    const d = row.doc;
    if (!d || d._id.startsWith('_design')) continue;
    if (d.unsubscribed_at) continue;
    const em = (d.email || '').trim().toLowerCase();
    if (EMAIL_RE.test(em)) set.add(em);
  }

  function addEmailsFromRows(rows) {
    for (const row of rows || []) {
      const d = row.doc;
      if (!d || d._id.startsWith('_design')) continue;
      const em = (d.email || '').trim().toLowerCase();
      if (EMAIL_RE.test(em)) set.add(em);
    }
  }

  const usersList = await usersDb.list({ include_docs: true });
  addEmailsFromRows(usersList.rows);

  const appList = await applicationsDb.list({ include_docs: true });
  addEmailsFromRows(appList.rows);

  const out = [];
  for (const em of set) {
    if (await isEmailSuppressed(em)) continue;
    out.push(em);
  }
  return out.sort();
}

async function fetchLatestArticles(limit) {
  try {
    const r = await newsDb.find({
      selector: { normalized_timestamp: { $exists: true } },
      sort: [{ normalized_timestamp: 'desc' }],
      limit,
    });
    return r.docs || [];
  } catch (e) {
    console.warn('Mango sort failed, falling back:', e.message || e);
    const r = await newsDb.find({ selector: { _id: { $exists: true } }, limit: 5000 });
    const docs = r.docs || [];
    docs.sort((a, b) => parseNewsMs(b) - parseNewsMs(a));
    return docs.slice(0, limit);
  }
}

function createTransport() {
  const n = settings.NEWSLETTER;
  if (n.TRANSPORT === 'sendmail') {
    return nodemailer.createTransport({
      sendmail: true,
      path: n.SENDMAIL_PATH,
      newline: 'unix',
    });
  }
  return nodemailer.createTransport({
    host: n.SMTP_HOST,
    port: n.SMTP_PORT,
    secure: n.SMTP_SECURE,
  });
}

function buildNewsletterHtml(articles, recipientEmail) {
  const nl = settings.NEWSLETTER;
  const secret = nl.UNSUBSCRIBE_SECRET;
  const site = settings.SITE_URL;
  const footerAddr = settings.NEWSLETTER_FOOTER_ADDRESS;

  let unsubUrl = '#';
  if (secret && recipientEmail) {
    unsubUrl = buildUnsubscribeUrl(site, recipientEmail, secret);
  }

  const rows = articles
    .map((a) => {
      const title = escapeHtml(a.title || 'Untitled');
      const url = escapeHtml(a.url || site + '/news');
      const desc = escapeHtml((a.description || '').replace(/\s+/g, ' ').slice(0, 280));
      const when = escapeHtml(a.publishedAt || a.normalized_timestamp || '');
      return (
        '<tr><td style="padding:16px;border-bottom:1px solid #e8e8e8;">' +
        '<a href="' +
        url +
        '" style="color:#1a5f4a;font-size:18px;font-weight:600;text-decoration:none;">' +
        title +
        '</a>' +
        '<p style="margin:8px 0 0;color:#444;font-size:14px;line-height:1.5;">' +
        desc +
        '</p>' +
        '<p style="margin:8px 0 0;color:#888;font-size:12px;">' +
        when +
        '</p></td></tr>'
      );
    })
    .join('');

  return (
    '<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:0;background:#f4f4f4;font-family:Georgia,serif;">' +
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f4f4;padding:24px 0;">' +
    '<tr><td align="center">' +
    '<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;background:#fff;border-radius:8px;overflow:hidden;">' +
    '<tr><td style="background:linear-gradient(135deg,#1a5f4a 0%,#2d8a6e 100%);color:#fff;padding:28px 24px;text-align:center;">' +
    '<h1 style="margin:0;font-size:26px;">' +
    escapeHtml(settings.NAME) +
    '</h1>' +
    '<p style="margin:10px 0 0;opacity:.95;">Daily longevity news</p>' +
    '<p style="margin:16px 0 0;"><a href="' +
    escapeHtml(site + '/news') +
    '" style="color:#fff;">View on the web</a></p></td></tr>' +
    '<tr><td style="padding:0;"><table width="100%">' +
    (rows || '<tr><td style="padding:24px;">No articles today.</td></tr>') +
    '</table></td></tr>' +
    '<tr><td style="padding:24px;text-align:center;background:#fafafa;border-top:1px solid #eee;">' +
    '<p style="margin:0 0 16px;"><a href="' +
    escapeHtml(unsubUrl) +
    '" style="display:inline-block;background:#333;color:#fff;text-decoration:none;padding:12px 24px;border-radius:6px;font-family:sans-serif;font-size:14px;">Unsubscribe</a></p>' +
    '<p style="margin:0;font-size:12px;color:#666;font-family:sans-serif;line-height:1.5;">' +
    escapeHtml(settings.NAME) +
    '<br>' +
    escapeHtml(footerAddr) +
    '</p></td></tr></table></td></tr></table></body></html>'
  );
}

function buildPlainText(articles, recipientEmail) {
  const lines = [settings.NAME + ' — daily news', settings.SITE_URL + '/news', ''];
  for (const a of articles) {
    lines.push(String(a.title || ''));
    lines.push(String(a.url || ''));
    lines.push('');
  }
  const secret = settings.NEWSLETTER.UNSUBSCRIBE_SECRET;
  if (secret && recipientEmail) {
    lines.push('Unsubscribe: ' + buildUnsubscribeUrl(settings.SITE_URL, recipientEmail, secret));
  }
  lines.push('');
  lines.push(settings.NEWSLETTER_FOOTER_ADDRESS);
  return lines.join('\n');
}

let sending = false;

async function sendOnce() {
  if (sending) return;
  sending = true;
  const nl = settings.NEWSLETTER;

  if (!nl.ENABLED) {
    console.log('Newsletter disabled.');
    sending = false;
    return;
  }
  if (!nl.UNSUBSCRIBE_SECRET) {
    console.error('Missing NEWSLETTER_UNSUBSCRIBE_SECRET.');
    sending = false;
    return;
  }

  try {
    const articles = await fetchLatestArticles(nl.ARTICLE_LIMIT);
    const recipients = await collectRecipientEmails();
    if (!recipients.length) {
      console.log('No newsletter recipients.');
      sending = false;
      return;
    }

    const transport = createTransport();
    let ok = 0;
    let fail = 0;

    for (const email of recipients) {
      try {
        await transport.sendMail({
          from: '"' + nl.FROM_NAME + '" <' + nl.FROM + '>',
          to: email,
          replyTo: nl.REPLY_TO,
          subject: nl.SUBJECT,
          text: buildPlainText(articles, email),
          html: buildNewsletterHtml(articles, email),
        });
        ok++;
      } catch (err) {
        fail++;
        console.error('Send failed for', email, err.message || err);
      }
    }
    console.log(
      'Newsletter: ' + ok + ' ok, ' + fail + ' failed, ' + articles.length + ' articles, ' + recipients.length + ' recipients.'
    );
  } catch (err) {
    console.error('sendNewsletter run failed:', err);
  } finally {
    sending = false;
  }
}

const intervalMs = settings.NEWSLETTER.SEND_INTERVAL_MS;
sendOnce();
setInterval(sendOnce, intervalMs);
