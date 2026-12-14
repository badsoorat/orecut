#!/bin/bash
# Builds OreCut.app from this repo. Nothing is installed: the app lands in ./dist.noindex (or $DIST); the .noindex
# ending keeps build copies out of Spotlight and the Apps list. package.sh packs it into a DMG; release.sh does both.
#   ./build.sh                     OreCut 1.0.0, signed with "OreCut Code Signing" if this Mac has it, else ad hoc
#   VERSION=1.0.1 ./build.sh       another version (its build number follows from it)
#   SIGN_IDENTITY=- ./build.sh     signed ad hoc (anyone can build; such a copy can't take updates)
#   SPARKLE_DIR=/path ./build.sh   use a Sparkle 2.10.1 folder you already have (Sparkle.framework and LICENSE in it)
# Needs: an Apple silicon Mac with macOS 14 or later and Swift (Xcode's Command Line Tools are enough). The first build
# fetches Sparkle, the updater, once (scripts/fetch-sparkle.sh checks it). Build files go to ~/Library/Caches/orecut-build.
set -euo pipefail
cd "$(dirname "$0")"
HERE="$PWD"
DIST="${DIST:-$HERE/dist.noindex}"
mkdir -p "$DIST"
[ "$(uname -m)" = arm64 ] || { echo "OreCut builds on Apple silicon." >&2; exit 1; }

VERSION="${VERSION:-1.0.0}"
[[ "$VERSION" =~ ^([0-9]+)\.([0-9]+)\.([0-9]+)(\.([0-9]+))?$ ]] || { echo "VERSION must look like 1.2.3 (or 1.2.3.4 for a fix), not $VERSION." >&2; exit 1; }
# The build number, which is what the updater (Sparkle) compares: 1.2.3 → 10203, so a higher version is always newer.
# A fix release 1.2.3.4 → 10203.4: newer than 1.2.3 and older than 1.2.4.
APP_BUILD="${BUILD_NUMBER:-$(( 10#${BASH_REMATCH[1]} * 10000 + 10#${BASH_REMATCH[2]} * 100 + 10#${BASH_REMATCH[3]} ))${BASH_REMATCH[5]:+.$(( 10#${BASH_REMATCH[5]} ))}}"
SIGN_IDENTITY="${SIGN_IDENTITY:-OreCut Code Signing}"   # scripts/create-signing-identity.sh makes it; "-" = ad hoc
# The public half of the update key (Sparkle's generate_keys --account orecut prints it; the private half stays in
# the release Mac's login keychain). Empty: the app is built without the updater.
PUBLIC_ED_KEY="Vco18fH8BANQYR0M8dRPCnERVSsN6tL81HOnfN1GHNg="
GITHUB_REPO="${GITHUB_REPO:-badsoorat/orecut}"
WORK="${WORK:-$HOME/Library/Caches/orecut-build}"

# 1. Build. Sparkle (the updater) is fetched at one pinned version and checked first; Package.swift links it from there.
mkdir -p "$WORK"
SPARKLE="${SPARKLE_DIR:-$(WORK="$WORK" bash scripts/fetch-sparkle.sh)}"
[ -f "$SPARKLE/Sparkle.framework/Versions/B/Sparkle" ] || { echo "No Sparkle.framework in $SPARKLE." >&2; exit 1; }
export SPARKLE_FRAMEWORKS="$SPARKLE"
export CLANG_MODULE_CACHE_PATH="$WORK/ModuleCache" SWIFTPM_MODULECACHE_OVERRIDE="$WORK/ModuleCache"
opts=(--package-path "$HERE" --scratch-path "$WORK/build" --disable-sandbox
      --cache-path "$WORK/cache" --config-path "$WORK/configuration" --security-path "$WORK/security" -c release)
swift build "${opts[@]}"
BIN="$(swift build "${opts[@]}" --show-bin-path)/orecut"
SOURCE_HASH=$(find Package.swift Sources web resources -type f ! -name .DS_Store -print0 | sort -z | xargs -0 shasum -a 256 | shasum -a 256 | cut -c1-12)

# 2. The app: the program, the page (web/), the icon, the licences and the Read Me.
NEW="$DIST/OreCut.app.new"
rm -rf "$NEW"
mkdir -p "$NEW/Contents/MacOS" "$NEW/Contents/Resources/web" "$NEW/Contents/Resources/Licenses"
cp "$BIN" "$NEW/Contents/MacOS/orecut"
# Drop the debug map: it holds the builder's own folder paths (their user name), which must not ship.
strip -S -x "$NEW/Contents/MacOS/orecut"
if LC_ALL=C grep -aqF "$HOME" "$NEW/Contents/MacOS/orecut"; then
  echo "The program still holds this Mac's home folder path: stopping." >&2; exit 1
fi
cp -R web/. "$NEW/Contents/Resources/web/"
find "$NEW/Contents/Resources/web" -name .DS_Store -delete
cp LICENSE "$NEW/Contents/Resources/Licenses/OreCut.txt"
cp "$SPARKLE/LICENSE" "$NEW/Contents/Resources/Licenses/Sparkle.txt"
# Help > OreCut Help opens this.
sed "s/__VERSION__/$VERSION/" "resources/Read Me.txt" > "$NEW/Contents/Resources/Read Me.txt"
# The few lines shown once after an update (release-notes/VERSION-short.md); the full notes are on the release page.
if [ -f "release-notes/$VERSION-short.md" ]; then cp "release-notes/$VERSION-short.md" "$NEW/Contents/Resources/Whats New.txt"; fi
iconutil -c icns resources/icon/OreCut.iconset -o "$NEW/Contents/Resources/OreCut.icns"
# The picture behind the installer window (package.sh points Finder at it). It lives in the app so that the disk image
# needs no folder of its own for it, which a Mac set to show hidden files would show in the window.
tiffutil -cathidpicheck resources/dmg/background.png resources/dmg/background@2x.png \
         -out "$NEW/Contents/Resources/dmg-background.tiff" 2>/dev/null
P="$NEW/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Add :CFBundleIdentifier string io.github.badsoorat.orecut" \
  -c "Add :CFBundleName string OreCut" -c "Add :CFBundleDisplayName string OreCut" \
  -c "Add :CFBundleExecutable string orecut" -c "Add :CFBundlePackageType string APPL" \
  -c "Add :CFBundleIconFile string OreCut" -c "Add :CFBundleDevelopmentRegion string en" \
  -c "Add :CFBundleShortVersionString string $VERSION" -c "Add :CFBundleVersion string $APP_BUILD" \
  -c "Add :OreCutSource string $SOURCE_HASH" \
  -c "Add :LSMinimumSystemVersion string 14.0" \
  -c "Add :LSApplicationCategoryType string public.app-category.video" \
  -c "Add :NSHighResolutionCapable bool true" \
  -c "Add :NSHumanReadableCopyright string MIT licence. github.com/$GITHUB_REPO" "$P" >/dev/null
# What macOS shows when OreCut opens a project's folder again by itself (a folder you picked needs no asking).
/usr/libexec/PlistBuddy -c "Add :NSDesktopFolderUsageDescription string OreCut opens the footage folders you picked and saves your marks inside them." \
  -c "Add :NSDocumentsFolderUsageDescription string OreCut opens the footage folders you picked and saves your marks inside them." \
  -c "Add :NSDownloadsFolderUsageDescription string OreCut opens the footage folders you picked and saves your marks inside them." \
  -c "Add :NSRemovableVolumesUsageDescription string OreCut opens footage folders on this drive and saves your marks inside them." \
  -c "Add :NSNetworkVolumesUsageDescription string OreCut opens footage folders on this network drive and saves your marks inside them." "$P" >/dev/null
# Updates (Sparkle): GitHub's latest release carries appcast.xml. Checks once a day and installs on quit; both can be
# turned off in the OreCut menu. (A second PlistBuddy call: one with many more commands crashes.)
if [ -n "$PUBLIC_ED_KEY" ]; then
  /usr/libexec/PlistBuddy -c "Add :SUFeedURL string https://github.com/$GITHUB_REPO/releases/latest/download/appcast.xml" \
    -c "Add :SUPublicEDKey string $PUBLIC_ED_KEY" \
    -c "Add :SUEnableAutomaticChecks bool true" -c "Add :SUAutomaticallyUpdate bool true" \
    -c "Add :SUScheduledCheckInterval integer 86400" "$P" >/dev/null
fi

# 3. Sparkle inside the app, without its XPC services (only sandboxed apps need them).
mkdir -p "$NEW/Contents/Frameworks"
ditto "$SPARKLE/Sparkle.framework" "$NEW/Contents/Frameworks/Sparkle.framework"
rm -rf "$NEW/Contents/Frameworks/Sparkle.framework/Versions/B/XPCServices" "$NEW/Contents/Frameworks/Sparkle.framework/XPCServices"

# 4. Sign with OreCut's own certificate, so every version is the same app to macOS (it keeps folder permissions
#    across updates) and the updater accepts the next one. Without the certificate (someone else building), ad hoc.
if [ "$SIGN_IDENTITY" != - ] && ! security find-identity -p codesigning | grep -qF "\"$SIGN_IDENTITY\""; then
  echo "No \"$SIGN_IDENTITY\" in the keychain: signing ad hoc (updates won't install over it)."; SIGN_IDENTITY=-
fi
# Hardened runtime only with the certificate, and with resources/orecut.entitlements: a self-signed certificate has no
# Apple Team ID, and without that entitlement the hardened runtime refuses to load Sparkle (the app quits at launch).
# An ad hoc copy has no signer at all, so it is signed without the hardened runtime.
RUNTIME=(--options runtime); ENTITLE=(--entitlements resources/orecut.entitlements)
[ "$SIGN_IDENTITY" = - ] && RUNTIME=() && ENTITLE=()
SPK="$NEW/Contents/Frameworks/Sparkle.framework/Versions/B"
for part in "$SPK/Autoupdate" "$SPK/Updater.app" "$NEW/Contents/Frameworks/Sparkle.framework"; do
  codesign --force --sign "$SIGN_IDENTITY" --timestamp=none ${RUNTIME[@]+"${RUNTIME[@]}"} "$part"
done
codesign --force --sign "$SIGN_IDENTITY" --timestamp=none ${RUNTIME[@]+"${RUNTIME[@]}"} ${ENTITLE[@]+"${ENTITLE[@]}"} \
  --identifier io.github.badsoorat.orecut "$NEW"
codesign --verify --deep --strict "$NEW"

rm -rf "$DIST/OreCut.app"
mv "$NEW" "$DIST/OreCut.app"
echo "Built (not installed): $DIST/OreCut.app  (OreCut $VERSION, build $APP_BUILD, source $SOURCE_HASH)"
echo "  signed $( [ "$SIGN_IDENTITY" = - ] && echo "ad hoc" || echo "\"$SIGN_IDENTITY\", hardened runtime"), $( [ -n "$PUBLIC_ED_KEY" ] && echo "updater on ($GITHUB_REPO)" || echo "no updater (PUBLIC_ED_KEY is empty)")"
