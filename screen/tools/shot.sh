#!/bin/bash
# Снимок экрана в файл: screen/tools/shot.sh <имя> "<путь и параметры>" [ширина] [высота]
# Пример: screen/tools/shot.sh graph-light "/?theme=light&shot=1" 1440 900
# Нужен запущенный dev-сервер (npm run dev) и Google Chrome.
set -e
NAME="$1"; URL="$2"; W="${3:-1440}"; H="${4:-900}"
DIR="$(cd "$(dirname "$0")/../data/media" && pwd)"
PNG_OUT="${SHOT_DIR:-$DIR}/$NAME.png"
OUT="$PNG_OUT"
PROFILE="$(mktemp -d "${TMPDIR:-/tmp}/ekran-shot-XXXXXX")"
trap 'rm -rf "$PROFILE"' EXIT
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --use-mock-keychain --password-store=basic --hide-scrollbars --no-first-run \
  --user-data-dir="$PROFILE" --window-size="$W,$H" --force-device-scale-factor="${SCALE:-2}" \
  --virtual-time-budget="${WAIT:-6000}" --screenshot="$PNG_OUT" "http://127.0.0.1:${SCREEN_PORT:-5199}$URL" >/dev/null 2>&1
# По умолчанию снимок сжимается в JPEG: градиенты в PNG весят по 3 МБ. KEEP_PNG=1 оставит PNG.
if [ -z "$KEEP_PNG" ]; then
  OUT="${PNG_OUT%.png}.jpg"
  sips -s format jpeg -s formatOptions 88 "$PNG_OUT" --out "$OUT" >/dev/null && rm -f "$PNG_OUT"
fi
echo "$OUT"
