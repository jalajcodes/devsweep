#!/usr/bin/env bash
# Renders scripts/og.html to site/og.png (1200x630) with headless Google Chrome.
set -euo pipefail
cd "$(dirname "$0")/.."
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
"$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
  --window-size=1200,630 --screenshot="$PWD/site/og.png" "file://$PWD/scripts/og.html" >/dev/null 2>&1
echo "wrote site/og.png"
