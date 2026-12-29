#!/usr/bin/env bash
# Keep the Vercel copy of gallery_core.py in sync with the local server core.
set -euo pipefail
cd "$(dirname "$0")/.."
cp gallery_core.py api/gallery_core.py
echo "synced gallery_core.py -> api/gallery_core.py"
