require('dotenv').config();

const parsedPort = parseInt(process.env.PORT || '3000', 10);

module.exports = {
  ALLOW_LOGIN: true,
  HTML_ONLY: true,
  DOMAIN: process.env.SITE_DOMAIN || process.env.DOMAIN || 'localhost',
  SITE_URL:
    process.env.SITE_URL ||
    (process.env.NODE_ENV === 'production'
      ? 'https://freeternity.com'
      : 'http://localhost:3000'),
  EMAIL: process.env.SUPPORT_EMAIL || 'longevity@freeternity.com',
  COUCHDB_PREFIX: process.env.COUCHDB_PREFIX || 'freeternity_',
  LOCAL: process.env.LOCAL === 'true',
  PORT: Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000,
  NAME: 'Freeternity',
  FAKE_INSERT: false,

  NEWSLETTER_FOOTER_ADDRESS:
    process.env.NEWSLETTER_FOOTER_ADDRESS ||
    'PO Box 1322, Frisco, TX 75034',

  NEWSLETTER: {
    ENABLED: process.env.NEWSLETTER_ENABLED !== 'false',
    SUBSCRIBERS_DB: process.env.NEWSLETTER_SUBSCRIBERS_DB || 'newsletter_subscribers',
    SUBJECT: process.env.NEWSLETTER_SUBJECT || 'Freeternity — daily longevity news',
    ARTICLE_LIMIT: parseInt(process.env.NEWSLETTER_ARTICLE_LIMIT || '20', 10),
    FROM: process.env.NEWSLETTER_FROM || 'founders@freeternity.com',
    FROM_NAME: process.env.NEWSLETTER_FROM_NAME || 'Freeternity',
    REPLY_TO:
      process.env.NEWSLETTER_REPLY_TO ||
      process.env.SUPPORT_EMAIL ||
      'founders@freeternity.com',
    UNSUBSCRIBE_SECRET:
      process.env.NEWSLETTER_UNSUBSCRIBE_SECRET || process.env.SESSION_SECRET || '',
    TRANSPORT: (process.env.SMTP_TRANSPORT || 'smtp').toLowerCase(),
    SMTP_HOST: process.env.SMTP_HOST || '127.0.0.1',
    SMTP_PORT: parseInt(process.env.SMTP_PORT || '25', 10),
    SMTP_SECURE: process.env.SMTP_SECURE === 'true',
    // Set SMTP_TLS_REJECT_UNAUTHORIZED=false if local Postfix uses a self-signed cert (STARTTLS on 25/587).
    SMTP_TLS_REJECT_UNAUTHORIZED:
      process.env.SMTP_TLS_REJECT_UNAUTHORIZED !== 'false',
    SENDMAIL_PATH: process.env.SENDMAIL_PATH || '/usr/sbin/sendmail',
    SEND_INTERVAL_MS: parseInt(
      process.env.NEWSLETTER_SEND_INTERVAL_MS || String(24 * 60 * 60 * 1000),
      10
    ),
  },
};
