#!/usr/bin/env bash
#
# Configure Postfix on Debian/Ubuntu to use Let's Encrypt TLS certs from Certbot,
# and install a renewal deploy hook so Postfix reloads after auto-renewal.
#
# Prerequisites:
#   - DNS A/AAAA for DOMAIN points to this server
#   - For --webroot: a web server must serve http://DOMAIN/.well-known/acme-challenge/
#   - For --standalone: nothing may listen on port 80 during issuance
#   - For --nginx: certbot's nginx plugin configures the host temporarily
#
# Usage (as root):
#   sudo bash conf/setup-postfix-tls-certbot.sh obtain-webroot
#   sudo bash conf/setup-postfix-tls-certbot.sh obtain-standalone
#   sudo bash conf/setup-postfix-tls-certbot.sh obtain-nginx
#   sudo bash conf/setup-postfix-tls-certbot.sh apply-postfix-only   # cert already exists
#   sudo bash conf/setup-postfix-tls-certbot.sh install-renewal-hook
#   sudo bash conf/setup-postfix-tls-certbot.sh dry-run-renew
#
set -euo pipefail

DOMAIN="${DOMAIN:-freeternity.com}"
# Email for Let's Encrypt account (expiry notices). Override: CERTBOT_EMAIL=you@domain.com
CERTBOT_EMAIL="${CERTBOT_EMAIL:-admin@${DOMAIN}}"
WEBROOT="${WEBROOT:-/var/www/html}"

LE_LIVE="/etc/letsencrypt/live/${DOMAIN}"
CERT_FILE="${LE_LIVE}/fullchain.pem"
KEY_FILE="${LE_LIVE}/privkey.pem"

DEPLOY_HOOK_DIR="/etc/letsencrypt/renewal-hooks/deploy"
DEPLOY_HOOK_NAME="99-reload-postfix"
DEPLOY_HOOK_PATH="${DEPLOY_HOOK_DIR}/${DEPLOY_HOOK_NAME}"

die() {
  echo "ERROR: $*" >&2
  exit 1
}

need_root() {
  [[ "${EUID:-0}" -eq 0 ]] || die "Run as root (sudo)."
}

have_cert() {
  [[ -f "$CERT_FILE" && -f "$KEY_FILE" ]]
}

cmd_obtain_webroot() {
  need_root
  command -v certbot >/dev/null 2>&1 || die "Install certbot: apt-get install -y certbot"
  [[ -d "$WEBROOT" ]] || die "WEBROOT does not exist: $WEBROOT (set WEBROOT=... or create directory)"
  certbot certonly \
    --non-interactive \
    --agree-tos \
    -m "$CERTBOT_EMAIL" \
    --webroot -w "$WEBROOT" \
    -d "$DOMAIN" \
    ${CERTBOT_EXTRA_ARGS:-}
  apply_postfix_tls
  install_renewal_hook
  reload_postfix
  echo "OK: certificate obtained and Postfix updated."
}

cmd_obtain_standalone() {
  need_root
  command -v certbot >/dev/null 2>&1 || die "Install certbot: apt-get install -y certbot"
  echo "Stopping anything on :80 briefly for standalone auth (adjust if you use another method)."
  certbot certonly \
    --non-interactive \
    --agree-tos \
    -m "$CERTBOT_EMAIL" \
    --standalone \
    -d "$DOMAIN" \
    ${CERTBOT_EXTRA_ARGS:-}
  apply_postfix_tls
  install_renewal_hook
  reload_postfix
  echo "OK: certificate obtained and Postfix updated."
}

cmd_obtain_nginx() {
  need_root
  command -v certbot >/dev/null 2>&1 || die "Install certbot: apt-get install -y certbot python3-certbot-nginx"
  certbot certonly \
    --non-interactive \
    --agree-tos \
    -m "$CERTBOT_EMAIL" \
    --nginx \
    -d "$DOMAIN" \
    ${CERTBOT_EXTRA_ARGS:-}
  apply_postfix_tls
  install_renewal_hook
  reload_postfix
  echo "OK: certificate obtained and Postfix updated."
}

apply_postfix_tls() {
  need_root
  have_cert || die "Missing cert files under $LE_LIVE — run an obtain-* command first."
  command -v postconf >/dev/null 2>&1 || die "postconf not found — is Postfix installed?"

  # fullchain.pem includes the LE chain; clients verify correctly against smtpd_tls_cert_file.
  postconf -e "smtpd_tls_cert_file=${CERT_FILE}"
  postconf -e "smtpd_tls_key_file=${KEY_FILE}"
  postconf -e "smtpd_tls_security_level=may"

  echo "Postfix TLS paths set to Let's Encrypt for $DOMAIN"
}

cmd_apply_postfix_only() {
  apply_postfix_tls
  reload_postfix
}

install_renewal_hook() {
  need_root
  mkdir -p "$DEPLOY_HOOK_DIR"
  cat >"$DEPLOY_HOOK_PATH" <<'HOOK'
#!/usr/bin/env bash
# Deployed by Freeternity setup-postfix-tls-certbot.sh — runs after each successful renewal.
set -e
if command -v systemctl >/dev/null 2>&1; then
  systemctl reload postfix
elif command -v service >/dev/null 2>&1; then
  service postfix reload
else
  postfix reload
fi
HOOK
  chmod +x "$DEPLOY_HOOK_PATH"
  echo "Installed renewal deploy hook: $DEPLOY_HOOK_PATH"
  echo "Certbot's systemd timer will run renew; this hook reloads Postfix when certs change."
}

cmd_install_renewal_hook() {
  need_root
  install_renewal_hook
}

reload_postfix() {
  if command -v systemctl >/dev/null 2>&1; then
    systemctl reload postfix
  elif command -v service >/dev/null 2>&1; then
    service postfix reload
  else
    postfix reload
  fi
  echo "Postfix reloaded."
}

cmd_dry_run_renew() {
  need_root
  command -v certbot >/dev/null 2>&1 || die "certbot not installed"
  certbot renew --dry-run
  echo "Dry-run OK. Enable timer if needed: systemctl enable --now certbot.timer"
}

cmd_help() {
  cat <<EOF
Domain: $DOMAIN  (override: DOMAIN=other.com sudo -E bash ...)

Commands:
  obtain-webroot       certbot --webroot -w $WEBROOT (set WEBROOT if different)
  obtain-standalone    certbot --standalone (needs free :80)
  obtain-nginx         certbot --nginx (needs python3-certbot-nginx)
  apply-postfix-only   point Postfix at existing /etc/letsencrypt/live/$DOMAIN/
  install-renewal-hook install / reload Postfix after renew (idempotent)
  dry-run-renew        certbot renew --dry-run

Auto-renewal (Debian/Ubuntu):
  systemctl enable --now certbot.timer
  systemctl status certbot.timer

Optional env:
  CERTBOT_EMAIL=you@domain.com
  CERTBOT_EXTRA_ARGS="--dry-run"   (for testing; remove for real issuance)
EOF
}

main() {
  case "${1:-help}" in
    obtain-webroot)     cmd_obtain_webroot ;;
    obtain-standalone) cmd_obtain_standalone ;;
    obtain-nginx)       cmd_obtain_nginx ;;
    apply-postfix-only) cmd_apply_postfix_only ;;
    install-renewal-hook) cmd_install_renewal_hook ;;
    dry-run-renew)      cmd_dry_run_renew ;;
    help|-h|--help)     cmd_help ;;
    *)                  cmd_help; die "Unknown command: $1" ;;
  esac
}

main "$@"
