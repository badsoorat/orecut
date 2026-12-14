#!/bin/bash
# Packs OreCut into one file to install on other Macs: dist.noindex/OreCut-VERSION.dmg. Opening it shows a window
# with OreCut, a shortcut to Applications, and "Install OreCut · Drag OreCut to Applications" on a warm background
# (drawn by scripts/make-dmg-background.swift into resources/dmg/; build.sh puts it inside the app, so the disk image
# holds nothing but OreCut and the shortcut). Offline; installs nothing here.
#   ./package.sh             build first (build.sh, which takes VERSION and SIGN_IDENTITY), then pack
#   ./package.sh --no-build  pack the app already in dist.noindex/
# Finder lays out that window, so the first run makes macOS ask once whether Terminal may control Finder: allow it.
# (Help > OreCut Help opens the Read Me inside the app, so the disk image doesn't carry a copy.)
set -euo pipefail
cd "$(dirname "$0")"
HERE="$PWD"
DIST="${DIST:-$HERE/dist.noindex}"
[ "${1:-}" = "--no-build" ] || DIST="$DIST" ./build.sh
APP="$DIST/OreCut.app"
codesign --verify --deep --strict "$APP"
VERSION=$(/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$APP/Contents/Info.plist")
DMG="$DIST/OreCut-$VERSION.dmg"
VOL="OreCut $VERSION"
if [ -e "/Volumes/$VOL" ]; then echo "\"$VOL\" is open in Finder: eject it, then run this again." >&2; exit 1; fi

STAGE="$(mktemp -d "${TMPDIR:-/tmp}/orecut-dmg.XXXXXX")"
MNT=""
cleanup() { [ -z "$MNT" ] || hdiutil detach -quiet -force "$MNT" 2>/dev/null || true; rm -rf "$STAGE"; }
trap cleanup EXIT
[ -f "$APP/Contents/Resources/dmg-background.tiff" ] || { echo "The app has no dmg-background.tiff: build it again with build.sh." >&2; exit 1; }
mkdir "$STAGE/files"
ditto "$APP" "$STAGE/files/OreCut.app"
ln -s /Applications "$STAGE/files/Applications"

# 1. A writable disk image, with room for the layout Finder writes into it.
SIZE=$(( $(du -sm "$STAGE/files" | cut -f1) + 20 ))
hdiutil create -quiet -volname "$VOL" -srcfolder "$STAGE/files" -fs HFS+ -format UDRW -size "${SIZE}m" "$STAGE/rw.dmg"
MNT=$(hdiutil attach -readwrite -noverify -noautoopen "$STAGE/rw.dmg" | awk -F'\t' '/\/Volumes\//{print $NF; exit}')
[ "$MNT" = "/Volumes/$VOL" ] || { echo "The disk image opened at \"$MNT\", not \"/Volumes/$VOL\"." >&2; exit 1; }

# 2. Finder lays out the window: 660 × 380, no toolbar, 128-point icons on the picture's two spots.
if ! osascript <<APPLESCRIPT
tell application "Finder"
    tell disk "$VOL"
        open
        set current view of container window to icon view
        set toolbar visible of container window to false
        set statusbar visible of container window to false
        set the bounds of container window to {200, 120, 860, 500}
        set opts to the icon view options of container window
        set arrangement of opts to not arranged
        set icon size of opts to 128
        set text size of opts to 13
        set shows item info of opts to false
        set background picture of opts to file "OreCut.app:Contents:Resources:dmg-background.tiff"
        set extension hidden of item "OreCut.app" to true
        set position of item "OreCut.app" of container window to {170, 220}
        set position of item "Applications" of container window to {490, 220}
        update without registering applications
        delay 1
        close
    end tell
end tell
APPLESCRIPT
then
    echo "Finder couldn't lay out the window. If macOS asked whether Terminal may control Finder, allow it in" >&2
    echo "System Settings > Privacy & Security > Automation, then run this again." >&2
    exit 1
fi
for _ in $(seq 1 20); do [ -f "$MNT/.DS_Store" ] && break; sleep 0.5; done
[ -f "$MNT/.DS_Store" ] || { echo "Finder didn't save the window layout." >&2; exit 1; }
rm -rf "$MNT/.fseventsd"
chmod -Rf go-w "$MNT" || true
sync
for _ in 1 2 3 4 5; do hdiutil detach -quiet "$MNT" && MNT="" && break; sleep 2; done
[ -z "$MNT" ] || { echo "Couldn't eject \"$VOL\" (Finder may still have it open)." >&2; exit 1; }

# 3. Compress it into the file people download.
rm -f "$DMG" "$DMG.sha256"
hdiutil convert -quiet "$STAGE/rw.dmg" -format UDZO -imagekey zlib-level=9 -o "$DMG"
hdiutil verify -quiet "$DMG"
(cd "$DIST" && shasum -a 256 "$(basename "$DMG")" > "$(basename "$DMG").sha256")
echo "Packed (not installed): $DMG  ($(du -h "$DMG" | cut -f1), sha256 $(cut -c1-12 "$DMG.sha256"))"
