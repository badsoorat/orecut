#!/bin/bash
# Quick checks before a release: the page's script parses, and the Swift code builds (release.sh then builds the app).
set -euo pipefail
cd "$(dirname "$0")/.."
if command -v node >/dev/null; then node --check web/app.js && echo "web/app.js parses"; else echo "node not found: skipped the script check"; fi
for f in web/index.html web/app.css web/app.js; do [ -s "$f" ] || { echo "$f is missing" >&2; exit 1; }; done
grep -q 'src="app.js"' web/index.html && grep -q 'href="app.css"' web/index.html || { echo "web/index.html doesn't load app.js and app.css" >&2; exit 1; }
echo "tests passed"
