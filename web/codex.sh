#!/bin/sh
# Codex용 웹 보드 켜기: 이 골 폴더의 보드가 같은 판이고 이 스레드로 떠 있으면 주소만 알리고 끝난다.
# 아니면 이 명령 자체가 서버가 되어 끝나지 않는다. Codex는 끝난 명령이 남긴 자식 프로세스를 정리하므로 떼어 내지 않는다.
# 사용: sh codex.sh <골 폴더>   (샌드박스 밖 권한으로 — 답을 보낼 때 이 서버가 `codex queue`를 부른다)
R=$(cd "$(dirname "$0")/.." && pwd)
D=$(CDPATH= cd -- "$1" 2>/dev/null && pwd) || { echo "ERR 골 폴더를 찾지 못했습니다: $1"; exit 1; }
[ -f "$D/PLAN.md" ] && [ -f "$D/PROGRESS.md" ] || { echo "ERR PLAN.md와 PROGRESS.md가 있는 폴더가 아닙니다: $D"; exit 1; }
. "$R/web/old.sh"
need_node
F="${TMPDIR:-/tmp}/playmaker-web-$(printf %s "$D" | shasum | cut -c1-8).url"; N="$F.new.$$"
look "$D" "$R" "$F"
if [ -n "$SAME" ] && health "\"thread\":\"$CODEX_THREAD_ID\""; then echo "URL $U reused"; exit 0; fi
# 새 서버가 뜨면(이 셸의 번호를 이어받는다) 옛 서버를 끈다. 옛 스레드로 켠 보드를 그대로 두면 답이 옛 대화로 간다
( while [ ! -s "$N" ] && kill -0 $$ 2>/dev/null; do sleep 0.1; done; [ -s "$N" ] && swap "$D" "$F" "$N" ) >/dev/null 2>&1 &
exec node "$R/web/server.mjs" --dir "$D" --port-file "$N" --saved "$F" --codex "$(command -v codex)" --thread "$CODEX_THREAD_ID"
