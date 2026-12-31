#!/bin/sh
# Codex용 웹 보드 켜기: 이 골 폴더의 보드가 같은 판이고 이 스레드로 떠 있으면 주소만 알리고 끝난다.
# 아니면 이 명령 자체가 서버가 되어 끝나지 않는다. Codex는 끝난 명령이 남긴 자식 프로세스를 정리하므로 떼어 내지 않는다.
# 사용: sh codex.sh <골 폴더>   (샌드박스 밖 권한으로 — 답을 보낼 때 이 서버가 `codex queue`를 부른다)
R=$(cd "$(dirname "$0")/.." && pwd)
D=$(CDPATH= cd -- "$1" 2>/dev/null && pwd -P) || { echo "ERR 골 폴더를 찾지 못했습니다: $1"; exit 1; }
[ -f "$D/PLAN.md" ] && [ -f "$D/PROGRESS.md" ] || { echo "ERR PLAN.md와 PROGRESS.md가 있는 폴더가 아닙니다: $D"; exit 1; }
. "$R/web/old.sh"
need_node
place "$(printf %s "$D" | { shasum 2>/dev/null || sha1sum 2>/dev/null || cksum; } | cut -c1-8)"; N="$F.new.$$"
look "$D" "$R" "$F"
if [ -n "$SAME" ]; then
  health "\"thread\":\"$CODEX_THREAD_ID\"" && { echo "URL $U reused"; exit 0; }
  # 답을 기다리는 보드는 다른 대화가 불러도 바꾸지 않는다. 바꾸면 보낸 답을 잊어 반대 답이 또 나갈 수 있다
  health '"busy":true' && { echo "URL $U reused"; echo "NOTE 먼저 연 Codex 대화로 보낸 답을 기다리는 중이라 그 보드를 그대로 씁니다. 그 답이 정리된 뒤 다시 켜면 이 대화가 답을 받습니다."; exit 0; }
fi
# 새 서버가 뜨면(이 셸의 번호를 이어받는다) 옛 서버를 끈다. 옛 스레드로 켠 보드를 그대로 두면 답이 옛 대화로 간다
# 30초까지만 기다린다. 못 뜨고 끝났을 때 이 묶음이 출력을 붙들고 있으면, 출력을 끝까지 읽고 나서 정리하는 쪽은 영원히 기다린다
( i=0; while [ ! -s "$N" ] && [ $i -lt 300 ] && kill -0 $$ 2>/dev/null; do sleep 0.1; i=$((i + 1)); done
  [ -s "$N" ] || exit 0
  swap "$D" "$F" "$N" >/dev/null 2>&1 && exit 0
  # 켜는 사이에 먼저 연 보드에서 답을 보냈다. 방금 적은 새 주소는 이제 열리지 않으므로 쓸 주소를 다시 적고 끝낸다
  echo "URL $U reused"; echo "NOTE 켜는 사이에 먼저 연 Codex 대화로 답을 보내 그 보드를 그대로 씁니다. 그 답이 정리된 뒤 다시 켜면 이 대화가 답을 받습니다."
  rm -f "$N" "$N.token"; kill $$ ) 2>/dev/null &
exec node "$R/web/server.mjs" --dir "$D" --port-file "$N" --saved "$F" --codex "$(command -v codex)" --thread "$CODEX_THREAD_ID"
