# Supervisor and Ops Configs

This folder contains operational configuration files for the `freeternity/web` deployment.

## Supervisor program configs

The `*.conf` files in this directory define Supervisor programs (processes) such as:

- the main web app (`freeternity.com.supervisor.conf`)
- background workers (for example `freeternity.com.supervisor.normalizeNewsTimestamps.conf`)
- load balancer helper (`freeternity.com.load_balance.conf`)
- incremental garbage collector (`freeternity.com.supervisor.garbageCollect.conf`)
- daily email newsletter (`freeternity.com.supervisor.sendNewsletter.conf`)

### Newsletter (Postfix / SMTP)

The app sends a daily HTML digest via `src/sendNewsletter.js`. Subscribers sign up on `/news` (“Spread love — Newsletter”); the worker also includes emails from CouchDB `users` and `applications` (unless unsubscribed).

Required environment variables (set in `.env` or Supervisor `environment=`):

- `NEWSLETTER_UNSUBSCRIBE_SECRET` — long random string used to sign unsubscribe links (generate e.g. `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).
- `SITE_URL` — public site URL, e.g. `https://freeternity.com` (must match links in emails).
- `SMTP_TRANSPORT=smtp`, `SMTP_HOST=127.0.0.1`, `SMTP_PORT=25` for local Postfix (defaults).

Optional: `NEWSLETTER_FROM`, `NEWSLETTER_SUBJECT`, `NEWSLETTER_FOOTER_ADDRESS` (default includes PO Box 1322, Frisco, TX 75034).

How to enable:

1. Copy (or symlink) these files into your Supervisor include directory, typically:
   - `/etc/supervisor/conf.d/`
   - or whatever directory your `supervisord.conf` includes.
2. Restart Supervisor:
   - `sudo supervisorctl reread`
   - `sudo supervisorctl update`

## Log rotation

To prevent `/home/freeternity/logs/` from growing forever, use the `logrotate.conf` file in this directory.

How to enable:

1. Copy this file into your system logrotate include directory (commonly):
   - `/etc/logrotate.d/`
2. Verify with:
   - `sudo logrotate -d /etc/logrotate.d/<your-copied-file>`

