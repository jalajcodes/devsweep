#!/bin/bash
set -euo pipefail

APP_NAME="DevsweepBar"
INSTALL_DIR="/Applications"
TMP_DIR="$(mktemp -d)"

cleanup() { rm -rf "$TMP_DIR"; }
trap cleanup EXIT

echo "Installing DevsweepBar..."

if ! command -v swift &>/dev/null; then
  echo "Error: Swift is required. Install Xcode or Xcode Command Line Tools:"
  echo "  xcode-select --install"
  exit 1
fi

echo "Downloading..."
git clone --depth 1 --quiet https://github.com/jalajcodes/devsweep.git "$TMP_DIR/devsweep"

echo "Building..."
cd "$TMP_DIR/devsweep/menubar/DevsweepBar"
swift build -c release --quiet 2>/dev/null || swift build -c release

echo "Installing to $INSTALL_DIR..."
mkdir -p ".build/release/$APP_NAME.app/Contents/MacOS"
mkdir -p ".build/release/$APP_NAME.app/Contents/Resources"
cp ".build/release/$APP_NAME" ".build/release/$APP_NAME.app/Contents/MacOS/"
cp Sources/Info.plist ".build/release/$APP_NAME.app/Contents/"

if [ -d "$INSTALL_DIR/$APP_NAME.app" ]; then
  rm -rf "$INSTALL_DIR/$APP_NAME.app"
fi
cp -R ".build/release/$APP_NAME.app" "$INSTALL_DIR/"

echo ""
echo "Installed to $INSTALL_DIR/$APP_NAME.app"
echo "Opening..."
open "$INSTALL_DIR/$APP_NAME.app"
echo ""
echo "DevsweepBar is now in your menu bar."
echo "To start it on login: System Settings > General > Login Items > add DevsweepBar."
