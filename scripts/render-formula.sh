#!/usr/bin/env bash
# Prints the Homebrew formula for a released version: scripts/render-formula.sh 0.1.0
set -euo pipefail
VERSION="${1:?usage: render-formula.sh <version without v>}"
URL="https://github.com/jalajcodes/devsweep/archive/refs/tags/v$VERSION.tar.gz"
SHA="$(curl -fsSL "$URL" | shasum -a 256 | cut -d' ' -f1)"
sed -e "s/__VERSION__/$VERSION/" -e "s/__SHA256__/$SHA/" "$(dirname "$0")/../packaging/homebrew/devsweep.rb.tmpl"
