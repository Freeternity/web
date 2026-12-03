#!/usr/bin/env bash
# Clear swap (swapoff -a && swapon -a) when swap usage is >= THRESHOLD percent.
# Run by supervisor as root (see freeternity.com.supervisor.swapClear.conf).
#
# Env:
#   THRESHOLD   percent of swap used that triggers a clear (default 90)
#   INTERVAL    seconds between checks (default 120)
#   DRY_RUN=1   log only; do not call swapoff/swapon
#   ONCE=1      check once and exit (for manual testing)
set -u

THRESHOLD="${THRESHOLD:-90}"
INTERVAL="${INTERVAL:-120}"
DRY_RUN="${DRY_RUN:-0}"
ONCE="${ONCE:-0}"
# Keep this much RAM free after pulling swap pages back in (KiB).
RAM_CUSHION_KB="${RAM_CUSHION_KB:-65536}"

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') swapClear: $*"; }

meminfo_kb() { awk -v k="$1:" '$1 == k {print $2}' /proc/meminfo; }

check_once() {
  local total free avail used pct
  total=$(meminfo_kb SwapTotal)
  free=$(meminfo_kb SwapFree)
  avail=$(meminfo_kb MemAvailable)
  total=${total:-0}; free=${free:-0}; avail=${avail:-0}

  if [ "$total" -le 0 ]; then
    log "no swap configured; nothing to clear (run setup-swap.sh)"
    return 0
  fi

  used=$((total - free))
  pct=$((used * 100 / total))
  log "swap used=${used}KiB / ${total}KiB (${pct}%), MemAvailable=${avail}KiB, threshold=${THRESHOLD}%"

  if [ "$pct" -lt "$THRESHOLD" ]; then
    return 0
  fi

  # swapoff must move every used swap page back into RAM; skip if that would OOM.
  if [ "$avail" -lt $((used + RAM_CUSHION_KB)) ]; then
    log "swap at ${pct}% but MemAvailable (${avail}KiB) < used swap + cushion ($((used + RAM_CUSHION_KB))KiB); skipping to avoid OOM"
    return 0
  fi

  if [ "$DRY_RUN" = "1" ]; then
    log "DRY_RUN: would run swapoff -a && swapon -a"
    return 0
  fi

  log "swap at ${pct}% (>= ${THRESHOLD}%); clearing swap"
  if swapoff -a; then
    log "swapoff ok"
  else
    log "swapoff failed"
  fi
  # Always re-enable, even if swapoff failed partway.
  if swapon -a; then
    log "swapon ok; swap cleared"
  else
    log "ERROR: swapon -a failed; swap may be disabled"
    return 1
  fi
}

if [ "$(id -u)" -ne 0 ]; then
  log "must run as root"
  exit 1
fi

log "started (threshold=${THRESHOLD}%, interval=${INTERVAL}s, dry_run=${DRY_RUN})"
while true; do
  check_once
  [ "$ONCE" = "1" ] && exit 0
  sleep "$INTERVAL"
done
