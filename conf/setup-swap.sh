#!/usr/bin/env bash
# Create and enable a persistent swap file on freeternity.com (run as root).
#
# Usage:
#   sudo bash setup-swap.sh            # 2G swap at /swapfile
#   sudo SWAP_SIZE_MB=4096 bash setup-swap.sh
#
# A swap *file* is used instead of a dedicated partition: it behaves the same
# for the kernel, and does not require repartitioning the live root disk.
set -euo pipefail

SWAP_FILE="${SWAP_FILE:-/swapfile}"
SWAP_SIZE_MB="${SWAP_SIZE_MB:-2048}"
SWAPPINESS="${SWAPPINESS:-10}"

if [ "$(id -u)" -ne 0 ]; then
  echo "Run as root (sudo bash $0)" >&2
  exit 1
fi

if swapon --show=NAME --noheadings | grep -qx "$SWAP_FILE"; then
  echo "Swap already active on $SWAP_FILE"
  swapon --show
  exit 0
fi

if [ -e "$SWAP_FILE" ]; then
  echo "$SWAP_FILE already exists but is not active; reusing it."
else
  avail_mb=$(df -Pm "$(dirname "$SWAP_FILE")" | awk 'NR==2 {print $4}')
  if [ "$avail_mb" -lt $((SWAP_SIZE_MB + 1024)) ]; then
    echo "Not enough free disk (${avail_mb}MB free) for ${SWAP_SIZE_MB}MB swap" >&2
    exit 1
  fi
  echo "Creating ${SWAP_SIZE_MB}MB swap file at $SWAP_FILE ..."
  if ! fallocate -l "${SWAP_SIZE_MB}M" "$SWAP_FILE" 2>/dev/null; then
    dd if=/dev/zero of="$SWAP_FILE" bs=1M count="$SWAP_SIZE_MB" status=progress
  fi
fi

chmod 600 "$SWAP_FILE"
mkswap "$SWAP_FILE"
swapon "$SWAP_FILE"

# Persist across reboots
if ! grep -qE "^[[:space:]]*${SWAP_FILE}[[:space:]]" /etc/fstab; then
  echo "${SWAP_FILE} none swap sw 0 0" >> /etc/fstab
  echo "Added $SWAP_FILE to /etc/fstab"
fi

# Prefer RAM; only swap under real pressure
sysctl -w vm.swappiness="$SWAPPINESS" >/dev/null
if [ -d /etc/sysctl.d ]; then
  echo "vm.swappiness=${SWAPPINESS}" > /etc/sysctl.d/99-freeternity-swap.conf
fi

echo "Done."
swapon --show
free -m
