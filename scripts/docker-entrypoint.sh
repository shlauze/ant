#!/bin/sh
set -eu

DATA_DIR="${ANT_DATA:-/app/data}"

if [ "$(id -u)" -eq 0 ]; then
  mkdir -p "$DATA_DIR"
  chown -R node:node "$DATA_DIR"
  chmod 700 "$DATA_DIR"
  if [ -n "${ANT_KEY_FILE:-}" ]; then
    KEY_DIR="$(dirname "$ANT_KEY_FILE")"
    mkdir -p "$KEY_DIR"
    chown node:node "$KEY_DIR"
    if [ -f "$ANT_KEY_FILE" ]; then
      chown node:node "$ANT_KEY_FILE"
      chmod 600 "$ANT_KEY_FILE"
    fi
  fi
  exec setpriv --reuid=node --regid=node --init-groups -- "$@"
fi

exec "$@"
