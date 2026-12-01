#!/bin/sh
set -eu
if [ "${CONFIGURATION:-Debug}" != "Release" ]; then exit 0; fi
if [ -f "$SRCROOT/.xcode.env" ]; then . "$SRCROOT/.xcode.env"; fi
if [ -f "$SRCROOT/.xcode.env.local" ]; then . "$SRCROOT/.xcode.env.local"; fi
NODE_BINARY="${NODE_BINARY:-node}"
"$NODE_BINARY" "$SRCROOT/../scripts/check-ios-iap-release.cjs"
