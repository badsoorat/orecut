# OreCut

Review a folder of clips, keep the good parts, put them in story order. A small Mac app for the first pass over
footage from a trip, before the real edit.

![OreCut's icon](resources/icon/icon-1024.png)

## What it does

- **A project for each folder of clips.** Pick a folder or drag one in. OreCut lists every clip with a thumbnail,
  grouped by when it was recorded, and opens the folder again by itself next time.
- **Watch and mark.** Each clip plays on a filmstrip timeline. Mark where the good part starts and ends (I and O),
  keep the whole clip, or mark it not usable (X). Drag a part's edges to trim it, crop its frame, give it a label.
- **Put the story in order.** The kept parts sit in a strip at the bottom: drag them into order, then play the story.
- **Saved inside the folder.** Your marks are written to `orecut.json` in the footage folder a moment after every
  change, so the folder keeps your work even if you remove the project or open it on another Mac.
- **Hand it to the edit.** Copy edit list gives the trims, crops and order as text (JSON): file, start, end, crop
  and label for each part.
- **Updates itself.** It checks GitHub once a day, downloads quietly and installs when you quit.

Your clips never leave your Mac. The only thing OreCut fetches is the update check.

## Install

Needs a Mac with Apple silicon (M1 or later) and macOS 14 or later.

1. Download `OreCut-VERSION.dmg` from [Releases](https://github.com/badsoorat/orecut/releases/latest).
2. Drag OreCut onto Applications and open it.
3. macOS says it can't check OreCut the first time, because it isn't notarized by Apple: open System Settings ▸
   Privacy & Security, scroll down and click **Open Anyway**. Once per Mac; updates don't ask again.

The DMG's SHA-256 is next to it in the release (`.sha256`).

## How it is built

A Swift app (AppKit) with one web view. The interface is plain HTML, CSS and JavaScript in `web/`, with no
frameworks and no network access; the app serves it and the clips at `orecut://app/…`, and does what a web page
can't: picking folders, reading clips from disk with byte ranges, and writing `orecut.json` into the folder.

| Path | What it is |
|---|---|
| `Sources/OreCut/` | The app: window and menus, the bridge the page calls, the file server, folder scanning, updates |
| `web/` | The interface: `index.html`, `app.css`, `app.js` |
| `resources/` | The icon (drawn by `scripts/make-icon.swift`), the DMG window's background (`scripts/make-dmg-background.swift`), and the Read Me that Help ▸ OreCut Help opens |
| `build.sh`, `package.sh`, `release.sh` | Build the app, pack the DMG, make a release |
| `release-notes/` | One file per version, plus a short list shown once after the update |

## Build it yourself

Needs Swift (Xcode's Command Line Tools are enough) on an Apple silicon Mac.

```bash
./build.sh                 # dist.noindex/OreCut.app (fetches Sparkle 2.10.1 once and checks its SHA-256)
SIGN_IDENTITY=- ./build.sh # signed ad hoc, if you don't have the release certificate
./package.sh --no-build    # dist.noindex/OreCut-1.0.0.dmg (Finder lays out its window: allow Terminal to control Finder once)
```

A copy you build has no updater unless `PUBLIC_ED_KEY` in `build.sh` is set and you hold the matching private key.
While working on the interface, `ORECUT_WEB=$PWD/web dist.noindex/OreCut.app/Contents/MacOS/orecut` serves `web/`
from the repo, so a change needs only a reload (enable `defaults write io.github.badsoorat.orecut WebInspector -bool
true` for Safari's Web Inspector).

## Releases

`./release.sh 1.0.1` prepares a release on this Mac: checks, build, DMG, the update ZIP signed with the update key,
and `appcast.xml`. Nothing leaves the Mac. `./release.sh 1.0.1 --publish` then tags the commit, pushes, and creates
the GitHub release with those files. Every installed copy reads the newest release's `appcast.xml`.

Release Mac setup, once: `bash scripts/create-signing-identity.sh` (the signing certificate) and Sparkle's
`generate_keys --account orecut` (the update key; its public half goes in `build.sh`). Back both up.

## Licence

MIT, see [LICENSE](LICENSE). Sparkle and one adapted script are credited in [NOTICE.md](NOTICE.md).
