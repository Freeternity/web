# Freeternity server config (`conf/`)

## Postfix + Let’s Encrypt TLS (Certbot)

Use this after Postfix is installed on Debian/Ubuntu so SMTP uses a real certificate (not snakeoil) and renewals reload Postfix automatically.

### Before you start

1. **DNS** — `freeternity.com` (or your `DOMAIN`) **A/AAAA** records must point at this server.
2. **Run as root** — `sudo -i` or prefix commands with `sudo`.
3. **Certbot needs port 80** for the default HTTP challenge. Easiest workflow if **nginx** is on 80: **stop nginx → run standalone → start nginx** (documented below). No nginx edits for `.well-known`.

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

#### Recommended — Standalone (stop nginx, no config edits)

Certbot listens on **port 80** for a minute. Stop nginx, run the script once, start nginx.

Copy-paste (edit `DOMAIN` / `CERTBOT_EMAIL` if needed):

```bash
sudo service nginx stop

cd /home/freeternity/web/conf
sudo DOMAIN=freeternity.com CERTBOT_EMAIL=founders@freeternity.com bash setup-postfix-tls-certbot.sh obtain-standalone

sudo service nginx start
```

Equivalent using `systemctl`:

```bash
sudo systemctl stop nginx
cd /home/freeternity/web/conf
sudo DOMAIN=freeternity.com CERTBOT_EMAIL=founders@freeternity.com bash setup-postfix-tls-certbot.sh obtain-standalone
sudo systemctl start nginx
sudo systemctl status nginx --no-pager
```

That script run will: request the cert, point Postfix at the **newest** matching live directory under `/etc/letsencrypt/live/` (e.g. `freeternity.com` or `freeternity.com-0001` if Certbot created a second line), install the Postfix reload hook, and reload Postfix.

**If something else (not nginx) uses port 80**, stop that service instead, run the same `obtain-standalone` line, then start it again. Optional check: `sudo ss -tlnp | grep ':80 '`.

---

#### Right after Certbot succeeds

1. **Start nginx** (if you stopped it):

   ```bash
   sudo service nginx start
   ```

2. **If you already ran the script once before an update:** Certbot may have saved the new cert under `freeternity.com-0001` while Postfix still pointed at `freeternity.com`. Pull the latest `setup-postfix-tls-certbot.sh` and re-apply TLS paths, then reload Postfix:

   ```bash
   cd /home/freeternity/web/conf
   sudo DOMAIN=freeternity.com bash setup-postfix-tls-certbot.sh apply-postfix-only
   ```

   Or set paths by hand to the directory Certbot printed (example):

   ```bash
   sudo postconf -e 'smtpd_tls_cert_file=/etc/letsencrypt/live/freeternity.com-0001/fullchain.pem'
   sudo postconf -e 'smtpd_tls_key_file=/etc/letsencrypt/live/freeternity.com-0001/privkey.pem'
   sudo systemctl reload postfix
   ```

3. **Confirm Postfix is using the cert you expect:**

   ```bash
   sudo postconf -n | grep -E '^smtpd_tls_(cert_file|key_file)='
   sudo openssl x509 -noout -subject -dates -in "$(postconf -h smtpd_tls_cert_file)"
   ```

---

#### Auto-renewal with standalone + nginx

`certbot renew` also needs port 80 free. After the **first** successful cert, add hooks so the timer can stop/start nginx during renew.

The renewal config filename may be **`freeternity.com.conf`** or **`freeternity.com-0001.conf`** (list them):

```bash
ls /etc/letsencrypt/renewal/
sudo nano /etc/letsencrypt/renewal/freeternity.com-0001.conf
```

(Use the file that matches the line you actually use — same suffix as under `live/`.)

Under `[renewalparams]`, add (or merge with existing):

```ini
pre_hook = systemctl stop nginx
post_hook = systemctl start nginx
```

Test:

```bash
sudo certbot renew --dry-run
```

If nginx is still stopped afterward, run `sudo systemctl start nginx` once and fix hooks if needed.

---

#### Option — Webroot (keep nginx running; needs nginx to serve `.well-known`)

Only if you add a `location` for `/.well-known/acme-challenge/` on **port 80** (see project notes or nginx docs). Then:

```bash
cd /home/freeternity/web/conf
sudo DOMAIN=freeternity.com \
  CERTBOT_EMAIL=founders@freeternity.com \
  WEBROOT=/home/freeternity/web \
  bash setup-postfix-tls-certbot.sh obtain-webroot
```

#### Option — Nginx Certbot plugin

```bash
sudo apt-get install -y python3-certbot-nginx

cd /home/freeternity/web/conf

sudo DOMAIN=freeternity.com \
  CERTBOT_EMAIL=you@freeternity.com \
  bash setup-postfix-tls-certbot.sh obtain-nginx
```

Each method above ends up doing the same Postfix steps: Certbot issues the cert, `postconf` points Postfix at the correct `live/…` directory (script picks the **newest** `fullchain.pem` for that domain), the deploy hook reloads Postfix after future renews, and Postfix is reloaded once.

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
