#!/bin/bash
# Stand-in for yt-dlp used by the tests. Honours -o, -- URL, --dump-single-json, --version.
if [ "$1" = "--version" ]; then echo "2099.01.01-fake"; exit 0; fi
OUT=""; URL=""; PROBE=0
while [ $# -gt 0 ]; do
  case "$1" in
    -o) OUT="$2"; shift;;
    --dump-single-json) PROBE=1;;
    --) URL="$2"; shift;;
  esac
  shift
done
if [[ "$URL" == *"blocked"* ]]; then echo "ERROR: [Instagram] blocked: login required" >&2; exit 1; fi
CAPTION='Bandaje Falls monsoon trek was unreal \n\nWho is coming next? #Karnataka #trekking #Karnataka #westernghats'
if [ "$PROBE" = 1 ]; then printf '{"description":"%s","duration":21.5}' "$CAPTION"; exit 0; fi
BASE="${OUT%.%(ext)s}"
head -c 200000 /dev/urandom > "$BASE.mp4"
printf '{"description":"%s","duration":21.5}' "$CAPTION" > "$BASE.info.json"
