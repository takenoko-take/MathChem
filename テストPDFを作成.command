#!/bin/zsh
# テストPDFを作成.command
# ダブルクリックすると、保存済みの testpdf-job-*.json を選んで
# LuaLaTeX でテストPDFを組み、PDFを開きます（サーバ・ネット接続不要）。
#
# 使い方:
#   1. ブラウザのテストPDF設定で「LuaLaTeX用JSONを保存」を押す
#   2. このファイルをダブルクリック
#   3. JSON を選ぶと PDF が完成して開く
#
# このファイルは「入試問題ライブラリ」フォルダに置いたまま使ってください。

set -u

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

# Finder から起動すると PATH が最小限になるため、TeX と Python の場所を明示。
export PATH="/Library/TeX/texbin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:${PATH:-}"

PYTHON=""
for candidate in \
  "/Library/Frameworks/Python.framework/Versions/3.14/bin/python3" \
  "/Library/Frameworks/Python.framework/Versions/3.13/bin/python3" \
  "/Library/Frameworks/Python.framework/Versions/3.12/bin/python3" \
  "/Library/Frameworks/Python.framework/Versions/3.11/bin/python3" \
  "/opt/homebrew/bin/python3" \
  "/usr/local/bin/python3" \
  "/usr/bin/python3"
do
  if [ -x "$candidate" ]; then
    if "$candidate" -c 'import pymupdf' >/dev/null 2>&1 || "$candidate" -c 'import fitz' >/dev/null 2>&1; then
      PYTHON="$candidate"
      break
    fi
    if [ -z "$PYTHON" ]; then
      PYTHON="$candidate"
    fi
  fi
done
if [ -z "$PYTHON" ]; then
  PYTHON="$(command -v python3 2>/dev/null || true)"
fi

show_error() {
  local msg="$1"
  echo "$msg" >&2
  if [ -x /usr/bin/osascript ]; then
    /usr/bin/osascript - "$msg" <<'OSA' >/dev/null 2>&1 || true
on run argv
  display alert "テストPDFを作成できませんでした" message (item 1 of argv) as critical buttons {"OK"} default button "OK"
end run
OSA
  fi
}

if [ -z "$PYTHON" ]; then
  show_error "Python 3 が見つかりません。Python 3（PyMuPDF入り）をインストールしてください。"
  exit 1
fi

BUILDER="$SCRIPT_DIR/scripts/lualatex_testpdf.py"
if [ ! -f "$BUILDER" ]; then
  show_error "scripts/lualatex_testpdf.py が見つかりません。フォルダ構成を確認してください。"
  exit 1
fi

# 引数なし（ダブルクリック）: 最新JSONまたはファイル選択のダイアログを出す。
# 引数あり: そのままスクリプトへ渡す（--no-dialog なども利用可）。
"$PYTHON" "$BUILDER" "$@"
status=$?

# 失敗時、ターミナルから起動された場合は表示を残す。
if [ $status -ne 0 ] && [ -t 0 ] && [ $# -eq 0 ]; then
  echo ""
  read -r "?Enter キーを押すと閉じます..." _
fi
exit $status
