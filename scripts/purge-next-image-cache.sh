#!/bin/sh

set -u

DEFAULT_APP_DIR=/app/apps/dripl-app
if [ -n "${DRIPL_APP_DIR:-}" ]; then
  APP_DIR="$DRIPL_APP_DIR"
elif [ -d "$DEFAULT_APP_DIR/.next" ]; then
  APP_DIR="$DEFAULT_APP_DIR"
else
  APP_DIR="$PWD"
fi
CACHE_DIR="$APP_DIR/.next/cache/images"
PURGE_INTERVAL_HOURS="${DRIPL_IMAGE_CACHE_PURGE_INTERVAL:-6}"

log() {
  printf '[entrypoint] %s\n' "$*" >&2
}

purge() {
  if [ ! -d "$CACHE_DIR" ]; then
    log "image cache absent at $CACHE_DIR -- nothing to purge"
    return 0
  fi

  entries=$(find "$CACHE_DIR" -mindepth 1 -maxdepth 1 2>/dev/null | wc -l | tr -d ' ')
  size_kb=$(du -sk "$CACHE_DIR" 2>/dev/null | cut -f1)
  log "purging image cache at $CACHE_DIR (${entries} entries, ${size_kb:-?}K)"

  rm -rf "$CACHE_DIR" || log "WARNING: could not purge $CACHE_DIR -- a corrupt entry may still hang"
  mkdir -p "$CACHE_DIR" 2>/dev/null || log "WARNING: could not recreate $CACHE_DIR"
}

purge

case "$PURGE_INTERVAL_HOURS" in
  '' | *[!0-9]*)
    log "ignoring invalid DRIPL_IMAGE_CACHE_PURGE_INTERVAL='$PURGE_INTERVAL_HOURS' -- periodic purge disabled"
    PURGE_INTERVAL_HOURS=0
    ;;
esac

if [ "$PURGE_INTERVAL_HOURS" -gt 0 ]; then
  (
    while :; do
      sleep "${PURGE_INTERVAL_HOURS}h" || exit 0
      purge
    done
  ) &
  log "background image-cache purge every ${PURGE_INTERVAL_HOURS}h"
fi

exec "$@"