#!/usr/bin/env bash
set -euo pipefail
# Only the generated CI simulator demo project is changed. Xcode embeds these
# simulator entitlements while linking; a post-build device-style signature
# does not replace that step. No Apple account or device profile is used here.
name="${1:-ApisenseDemo}"
bundle="${2:-com.apisense.demo}"
NAME="$name" BUNDLE="$bundle" python3 - <<'PY'
import os
import plistlib
from pathlib import Path
path = Path('ios') / os.environ['NAME'] / (os.environ['NAME'] + '.entitlements')
with path.open('rb') as source:
    entitlements = plistlib.load(source)
entitlements.update({
    'application-identifier': os.environ['BUNDLE'],
    'keychain-access-groups': [os.environ['BUNDLE']],
})
with path.open('wb') as target:
    plistlib.dump(entitlements, target)
PY
