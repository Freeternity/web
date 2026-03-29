# Freeternity server config (`conf/`)

## Postfix + Let’s Encrypt TLS (Certbot)

Use this after Postfix is installed on Debian/Ubuntu so SMTP uses a real certificate (not snakeoil) and renewals reload Postfix automatically.

### Before you start

1. **DNS** — `freeternity.com` (or your `DOMAIN`) **A/AAAA** records must point at this server.
2. **Run as root** — `sudo -i` or prefix commands with `sudo`.
3. **Pick how Certbot will prove you own the domain:**
   - **Webroot** (recommended if nginx/apache already serves `http://yourdomain/`): HTTP must reach your site; Certbot writes under `.well-known/acme-challenge/`.
   - **Standalone**: nothing may use **port 80** during the few seconds Certbot runs.
   - **Nginx plugin**: needs `python3-certbot-nginx` and a working nginx vhost for the domain.

Adjust paths if your project lives somewhere other than `/home/freeternity/web`.

---

### 1) Install packages

```bash
sudo apt-get update
sudo apt-get install -y postfix certbot
```

(If you use the **nginx** method below, also run: `sudo apt-get install -y python3-certbot-nginx`.)

During the Postfix installer, choose **Internet Site** (or your preferred general option) and set the **system mail name** to your hostname (e.g. `freeternity.com`).

---

### 2) Start / enable Postfix

```bash
sudo systemctl enable postfix
sudo systemctl start postfix
sudo systemctl status postfix --no-pager
```

---

### 3) Get a certificate and point Postfix at it

`cd` to the directory that contains `setup-postfix-tls-certbot.sh` (this folder).

#### Option A — Webroot (nginx already serves the site)

Set `WEBROOT` to the directory your server uses for `http://freeternity.com/` (often `/var/www/html` or your site root).

```bash
cd /home/freeternity/web/conf

sudo DOMAIN=freeternity.com \
  CERTBOT_EMAIL=founders@freeternity.com \
  WEBROOT=/home/freeternity/web \
  bash setup-postfix-tls-certbot.sh obtain-webroot
```

#### Option B — Standalone (free port 80 for a moment)

Stop or free whatever listens on **80** first if needed, then:

```bash
cd /home/freeternity/web/conf

sudo DOMAIN=freeternity.com \
  CERTBOT_EMAIL=you@freeternity.com \
  bash setup-postfix-tls-certbot.sh obtain-standalone
```

#### Option C — Nginx plugin

```bash
sudo apt-get install -y python3-certbot-nginx

cd /home/freeternity/web/conf

sudo DOMAIN=freeternity.com \
  CERTBOT_EMAIL=you@freeternity.com \
  bash setup-postfix-tls-certbot.sh obtain-nginx
```

Each of **A / B / C** will:

- run Certbot,
- set `smtpd_tls_cert_file` and `smtpd_tls_key_file` to `/etc/letsencrypt/live/freeternity.com/`,
- install `/etc/letsencrypt/renewal-hooks/deploy/99-reload-postfix`,
- reload Postfix.

---

### 4) Certificate already exists (only wire Postfix + hook)

If Let’s Encrypt already issued a cert for this host:

```bash
cd /home/freeternity/web/conf

sudo DOMAIN=freeternity.com bash setup-postfix-tls-certbot.sh apply-postfix-only
sudo DOMAIN=freeternity.com bash setup-postfix-tls-certbot.sh install-renewal-hook
```

---

### 5) Auto-renewal (Certbot timer)

```bash
sudo systemctl enable certbot.timer
sudo systemctl start certbot.timer
sudo systemctl status certbot.timer --no-pager
```

Test renewal (no real change):

```bash
cd /home/freeternity/web/conf
sudo bash setup-postfix-tls-certbot.sh dry-run-renew
```

---

### 6) Quick verification

```bash
sudo postconf -n | grep -E '^smtpd_tls_(cert_file|key_file|security_level)='
sudo ls -la /etc/letsencrypt/live/freeternity.com/
```

Optional STARTTLS check (from another machine or after `apt-get install openssl`):

```bash
openssl s_client -connect freeternity.com:25 -starttls smtp -servername freeternity.com </dev/null 2>/dev/null | openssl x509 -noout -subject -dates
```

---

### 7) Newsletter / Node SMTP (optional)

If you previously set `SMTP_TLS_REJECT_UNAUTHORIZED=false` only to work around snakeoil, try removing it from `web/.env` once the Let’s Encrypt cert is in use.

---

### Help

```bash
cd /home/freeternity/web/conf
sudo bash setup-postfix-tls-certbot.sh help
```

Always prefer **`bash setup-postfix-tls-certbot.sh …`** (not plain `sh …`) unless you rely on the script’s automatic re-exec to bash.
