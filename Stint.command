#!/bin/zsh -l
# Finder launches this in Terminal; keep the server attached to that window.
cd -- "${0:A:h}" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null || ! command -v npm >/dev/null; then
  print 'Install Node.js 22.16 or newer, then open Stint.command again.'
  read '?Press Return to close.'
  exit 1
fi
node scripts/launch.mjs
result=$?
if (( result != 0 )); then
  read '?Stint could not start. Press Return to close.'
fi
exit $result
