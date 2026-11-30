#!/usr/bin/env bash
# Installs devsweep into ~/.local without npm or Homebrew.
#
#   curl -fsSL https://jalajcodes.github.io/devsweep/install.sh | bash
#
# Environment:
#   DEVSWEEP_VERSION  tag to install, such as v0.1.0 (default: latest release)
#   DEVSWEEP_PREFIX   install prefix (default: ~/.local)
# Pass --uninstall to remove it.
set -euo pipefail

REPO="jalajcodes/devsweep"
PREFIX="${DEVSWEEP_PREFIX:-$HOME/.local}"
SHARE="$PREFIX/share/devsweep"
BIN="$PREFIX/bin/devsweep"

say() { printf '\033[1m%s\033[0m\n' "$*"; }
die() { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }

if [ "${1:-}" = "--uninstall" ]; then
  rm -rf "$SHARE"
  rm -f "$BIN"
  say "Removed devsweep from $PREFIX."
  exit 0
fi

[ "$(uname -s)" = "Darwin" ] || printf 'devsweep is built for macOS. It will run, but most items will not exist here.\n' >&2

command -v node >/dev/null 2>&1 || die "devsweep needs Node.js 18.15 or later. Install it with: brew install node"
node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>18||(a===18&&b>=15)?0:1)' \
  || die "devsweep needs Node.js 18.15 or later. You have $(node -v)."

VERSION="${DEVSWEEP_VERSION:-}"
if [ -z "$VERSION" ]; then
  VERSION="$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" | sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -n 1)"
  [ -n "$VERSION" ] || die "could not find the latest release. Set DEVSWEEP_VERSION, for example DEVSWEEP_VERSION=v0.1.0."
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

say "Downloading devsweep $VERSION"
curl -fsSL "https://github.com/$REPO/archive/refs/tags/$VERSION.tar.gz" -o "$TMP/devsweep.tar.gz" \
  || die "could not download $VERSION."
tar -xzf "$TMP/devsweep.tar.gz" -C "$TMP"
SRC="$(find "$TMP" -mindepth 1 -maxdepth 1 -type d -name 'devsweep-*' | head -n 1)"
[ -f "$SRC/bin/devsweep.js" ] || die "the download does not contain bin/devsweep.js."

rm -rf "$SHARE"
mkdir -p "$SHARE" "$PREFIX/bin"
cp -R "$SRC/bin" "$SRC/src" "$SRC/package.json" "$SHARE/"
chmod +x "$SHARE/bin/devsweep.js"
ln -sf "$SHARE/bin/devsweep.js" "$BIN"

say "Installed devsweep $VERSION to $BIN"
case ":$PATH:" in
  *":$PREFIX/bin:"*) echo "Run: devsweep" ;;
  *) echo "Add $PREFIX/bin to your PATH, for example:"
     echo "  echo 'export PATH=\"$PREFIX/bin:\$PATH\"' >> ~/.zshrc && source ~/.zshrc"
     echo "Then run: devsweep" ;;
esac
