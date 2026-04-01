/**
 * Daily newsletter worker (Postfix SMTP localhost:25 or sendmail).
 *   node src/sendNewsletter.js
 *
 * Env: set NEWSLETTER_UNSUBSCRIBE_SECRET (or SESSION_SECRET in web/.env) for valid unsubscribe links.
 */

const path = require('path');
const fs = require('fs');
const util = require('util');
const webRoot = path.join(__dirname, '..');
// Parent web/.env first so SESSION_SECRET / CouchDB / SMTP match the main app when src/.env is minimal.
require('dotenv').config({ path: path.join(webRoot, '.env') });
require('dotenv').config({ path: path.join(__dirname, '.env') });
require('dotenv').config();

// When stdout/stderr are not a TTY (supervisor, systemd, Docker), Node may block-buffer
// console output so logs look "stuck" or appear only at exit. Force blocking writes.
try {
  if (process.stdout._handle && typeof process.stdout._handle.setBlocking === 'function') {
    process.stdout._handle.setBlocking(true);
  }
  if (process.stderr._handle && typeof process.stderr._handle.setBlocking === 'function') {
    process.stderr._handle.setBlocking(true);
  }
} catch (_) {
  /* ignore on unsupported environments */
}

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

const LOG = '[sendNewsletter]';

function ts() {
  return new Date().toISOString();
}

/** Sync line write so supervisor/systemd log files update immediately (console can stay buffered when not a TTY). */
function logLine(fd, ...args) {
  const line = util.format(ts(), LOG, ...args) + '\n';
  try {
    fs.writeSync(fd, line);
  } catch (_) {
    if (fd === 2) {
      console.error(ts(), LOG, ...args);
    } else {
      console.log(ts(), LOG, ...args);
    }
  }
}

function logInfo(...args) {
  logLine(1, ...args);
}

function logWarn(...args) {
  logLine(2, ...args);
}

function couchUrlForLog() {
  const u = process.env.admin_username || '';
  return u ? 'http://' + u + ':***@localhost:5984' : 'http://***@localhost:5984';
}

/** Extra detail from nano/CouchDB errors (helps when connection fails or Mango errors). */
function couchErrDetail(e) {
  if (!e || typeof e !== 'object') return String(e);
  const parts = [];
  if (e.statusCode != null) parts.push('status=' + e.statusCode);
  if (e.error) parts.push('error=' + e.error);
  if (e.reason) parts.push('reason=' + e.reason);
  if (e.errid) parts.push('errid=' + e.errid);
  if (e.message) parts.push(e.message);
  return parts.length ? parts.join(' | ') : String(e);
}

/** Quick reachability check before heavier queries (helps diagnose boot-order / CouchDB down). */
async function couchPing() {
  const t0 = Date.now();
  try {
    const info = await nano.info();
    const ver = info && info.version ? info.version : '?';
    logInfo('CouchDB ping: OK in', Date.now() - t0, 'ms (version', ver + ')');
  } catch (e) {
    logWarn('CouchDB ping: FAILED in', Date.now() - t0, 'ms —', couchErrDetail(e));
    throw e;
  }
}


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
  const t0 = Date.now();
  try {
    await nano.db.get(subscribersDbName);
    logInfo('CouchDB subscribers DB exists:', subscribersDbName, '(' + (Date.now() - t0) + 'ms)');
  } catch (e) {
    if (e.statusCode === 404) {
      logInfo('CouchDB subscribers DB missing, creating:', subscribersDbName);
      await nano.db.create(subscribersDbName);
      logInfo('CouchDB subscribers DB created:', subscribersDbName, '(' + (Date.now() - t0) + 'ms)');
    } else {
      logWarn('CouchDB subscribers DB get failed:', couchErrDetail(e));
      throw e;
    }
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
  const tAll = Date.now();
  const set = new Set();
  logInfo('CouchDB: ensureSubscriberDb + list sources...');
  const db = await ensureSubscriberDb();

  let t = Date.now();
  const subBody = await db.list({ include_docs: true });
  logInfo('CouchDB: subscribers list', '(rows=' + (subBody.rows && subBody.rows.length) + ') in', Date.now() - t, 'ms');
  let subActive = 0;
  for (const row of subBody.rows || []) {
    const d = row.doc;
    if (!d || d._id.startsWith('_design')) continue;
    if (d.unsubscribed_at) continue;
    const em = (d.email || '').trim().toLowerCase();
    if (EMAIL_RE.test(em)) {
      set.add(em);
      subActive++;
    }
  }

  function addEmailsFromRows(rows) {
    for (const row of rows || []) {
      const d = row.doc;
      if (!d || d._id.startsWith('_design')) continue;
      const em = (d.email || '').trim().toLowerCase();
      if (EMAIL_RE.test(em)) set.add(em);
    }
  }

  t = Date.now();
  const usersList = await usersDb.list({ include_docs: true });
  logInfo('CouchDB: users list', '(rows=' + (usersList.rows && usersList.rows.length) + ') in', Date.now() - t, 'ms');
  const beforeUsers = set.size;
  addEmailsFromRows(usersList.rows);
  const addedFromUsers = set.size - beforeUsers;

  t = Date.now();
  const appList = await applicationsDb.list({ include_docs: true });
  logInfo('CouchDB: applications list', '(rows=' + (appList.rows && appList.rows.length) + ') in', Date.now() - t, 'ms');
  const beforeApps = set.size;
  addEmailsFromRows(appList.rows);
  const addedFromApps = set.size - beforeApps;

  logInfo(
    'recipient sources: subscribers_db active emails=' +
      subActive +
      ', +users=' +
      addedFromUsers +
      ', +applications=' +
      addedFromApps +
      ', unique before suppress=' +
      set.size
  );

  const out = [];
  let suppressed = 0;
  t = Date.now();
  const uniq = set.size;
  logInfo('CouchDB: checking unsubscribe flags for', uniq, 'unique emails...');
  for (const em of set) {
    if (await isEmailSuppressed(em)) {
      suppressed++;
      continue;
    }
    out.push(em);
  }
  logInfo('CouchDB: suppress loop finished in', Date.now() - t, 'ms (suppressed=' + suppressed + ')');
  if (suppressed) logInfo('suppressed (unsubscribed) count:', suppressed);
  logInfo('CouchDB: collectRecipientEmails total', Date.now() - tAll, 'ms');
  return out.sort();
}

async function fetchLatestArticles(limit) {
  const t0 = Date.now();
  try {
    logInfo('CouchDB: news Mango query (sorted by normalized_timestamp), limit', limit);
    const r = await newsDb.find({
      selector: { normalized_timestamp: { $exists: true } },
      sort: [{ normalized_timestamp: 'desc' }],
      limit,
    });
    const docs = r.docs || [];
    logInfo('CouchDB: news Mango OK, docs=', docs.length, 'in', Date.now() - t0, 'ms');
    return docs;
  } catch (e) {
    logWarn('CouchDB: Mango sort query failed in', Date.now() - t0, 'ms —', couchErrDetail(e));
    logWarn('Mango sort failed, falling back to unsorted fetch + local sort');
    const t1 = Date.now();
    try {
      const r = await newsDb.find({ selector: { _id: { $exists: true } }, limit: 5000 });
      const docs = r.docs || [];
      docs.sort((a, b) => parseNewsMs(b) - parseNewsMs(a));
      const sliced = docs.slice(0, limit);
      logInfo('CouchDB: fallback fetch OK, using', sliced.length, 'docs in', Date.now() - t1, 'ms');
      return sliced;
    } catch (e2) {
      logWarn('CouchDB: fallback fetch also failed:', couchErrDetail(e2));
      throw e2;
    }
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
  const opts = {
    host: n.SMTP_HOST,
    port: n.SMTP_PORT,
    secure: n.SMTP_SECURE,
  };
  if (!n.SMTP_TLS_REJECT_UNAUTHORIZED) {
    opts.tls = { rejectUnauthorized: false };
  }
  return nodemailer.createTransport(opts);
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
  const t0 = Date.now();

  logInfo('run start', new Date().toISOString());
  logInfo('CouchDB:', couchUrlForLog(), 'prefix:', settings.COUCHDB_PREFIX);
  logInfo(
    'transport:',
    nl.TRANSPORT,
    nl.TRANSPORT === 'sendmail'
      ? 'path=' + nl.SENDMAIL_PATH
      : 'host=' +
          nl.SMTP_HOST +
          ' port=' +
          nl.SMTP_PORT +
          ' secure=' +
          nl.SMTP_SECURE +
          ' tlsVerifyCert=' +
          nl.SMTP_TLS_REJECT_UNAUTHORIZED
  );
  logInfo('from:', nl.FROM_NAME, '<' + nl.FROM + '>', 'replyTo:', nl.REPLY_TO);
  logInfo('site:', settings.SITE_URL, 'subject:', nl.SUBJECT);

  if (!nl.ENABLED) {
    logInfo('NEWSLETTER_ENABLED is false — exiting.');
    sending = false;
    return;
  }
  if (!nl.UNSUBSCRIBE_SECRET) {
    logWarn('Missing unsubscribe secret.');
    logWarn(
      'Set NEWSLETTER_UNSUBSCRIBE_SECRET in web/.env (or src/.env), or set SESSION_SECRET (used as fallback).'
    );
    logWarn('This worker loads ../.env then src/.env — same folder as the main app helps.');
    logWarn('Example: NEWSLETTER_UNSUBSCRIBE_SECRET=' + '<openssl rand -hex 32>');
    sending = false;
    return;
  }
  logInfo('unsubscribe secret: configured (length ' + String(nl.UNSUBSCRIBE_SECRET).length + ' chars)');

  try {
    await couchPing();
    logInfo('CouchDB: fetching latest articles (Mango query)...');
    const articles = await fetchLatestArticles(nl.ARTICLE_LIMIT);
    logInfo('articles fetched:', articles.length, '(limit', nl.ARTICLE_LIMIT + ')');
    if (articles.length) {
      const preview = articles.slice(0, 5).map((a) => ({
        title: (a.title || '').slice(0, 60),
        url: (a.url || '').slice(0, 80),
      }));
      logInfo('article preview (up to 5):', JSON.stringify(preview));
    }

    logInfo('CouchDB: collecting recipient emails...');
    const recipients = await collectRecipientEmails();
    logInfo('recipients after suppress filter:', recipients.length);
    if (recipients.length) {
      // Full list in one line so supervisor/out logs always show every intended recipient (not only first N).
      logInfo('recipients (full):', recipients.join(', '));
    }

    if (!recipients.length) {
      logInfo('No newsletter recipients — nothing to send.');
      sending = false;
      return;
    }

    const transport = createTransport();
    let ok = 0;
    let fail = 0;

    for (let i = 0; i < recipients.length; i++) {
      const email = recipients[i];
      try {
        logInfo('sending', i + 1 + '/' + recipients.length, '→', email);
        const info = await transport.sendMail({
          from: '"' + nl.FROM_NAME + '" <' + nl.FROM + '>',
          to: email,
          replyTo: nl.REPLY_TO,
          subject: nl.SUBJECT,
          text: buildPlainText(articles, email),
          html: buildNewsletterHtml(articles, email),
        });
        ok++;
        const mid = info && (info.messageId || info.messageID);
        logInfo('delivered OK:', email, mid ? 'messageId=' + mid : '');
      } catch (err) {
        fail++;
        logWarn('FAILED:', email, err && err.message ? err.message : err);
        if (err && err.response) logWarn('SMTP response:', err.response);
      }
    }

    const ms = Date.now() - t0;
    logInfo(
      'run complete in',
      ms + 'ms:',
      ok,
      'sent,',
      fail,
      'failed,',
      articles.length,
      'articles,',
      recipients.length,
      'recipients'
    );
  } catch (err) {
    logWarn('run failed:', err && err.stack ? err.stack : err);
  } finally {
    sending = false;
  }
}

const intervalMs = settings.NEWSLETTER.SEND_INTERVAL_MS;
logInfo('worker started; SEND_INTERVAL_MS=', intervalMs, '(' + Math.round(intervalMs / 3600000) + 'h)');
// First send runs as soon as the worker starts (no 24h delay). setInterval only schedules later runs.
sendOnce();
setInterval(sendOnce, intervalMs);
