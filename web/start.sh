#!/bin/sh
# playmaker 웹 보드 켜기: 이 골 폴더의 서버가 같은 판이고 글을 받을 곳도 맞으면 그 주소를, 아니면 새로 띄우고 옛 서버를 끈 뒤 새 주소를 출력한다.
# 사용: sh start.sh <골 폴더> <플러그인 루트> <키> [Paseo 에이전트 ID] [paseo CLI] [에이전트 cwd] [auto|explicit]
# Codex는 codex.sh를 쓴다.
D="$1"; R="$2"; F="${TMPDIR:-/tmp}/playmaker-web-$3.url"; N="$F.new.$$"
AGENT="$4"; CLI="$5"; PROJ="$6"; MODE="${7:-auto}"
. "$R/web/old.sh"
need_node
# 한 골에 한 번에 하나만 켠다. 세션 시작과 /playmaker가 겹쳐 둘 다 새로 띄우면 잠금이 따로 도는 보드가 둘이 된다.
# 6초가 지나도 안 비키면 켜다 죽은 자국으로 보고 넘겨받는다
i=0; until mkdir "$F.lock" 2>/dev/null; do i=$((i + 1)); [ $i -ge 60 ] && break; sleep 0.1; done
trap 'rmdir "$F.lock" 2>/dev/null' EXIT
trap 'exit 1' HUP INT TERM
look "$D" "$R" "$F"
# Paseo 세션인데 Paseo 없이 켜진 서버면 답을 보낼 수 없으므로 새로 띄운다
if [ -n "$SAME" ] && { [ -z "$AGENT" ] || [ -z "$CLI" ] || health '"host":"paseo"'; }; then
  # 살아 있는 서버: 이 세션으로 연결을 알린다 (auto면 기존 연결이 살아 있을 때 서버가 무시)
  [ -n "$AGENT" ] && post "$U" "$T" api/link "{\"agentId\":\"$AGENT\",\"mode\":\"$MODE\"}"
  echo "URL $U reused"; exit 0
fi
set -- node "$R/web/server.mjs" --dir "$D" --port-file "$N" --saved "$F"
[ -n "$CLI" ] && set -- "$@" --paseo "$CLI"
[ -n "$PROJ" ] && set -- "$@" --project "$PROJ"
[ -n "$AGENT" ] && set -- "$@" --agent "$AGENT"
# 세션이 시작되며 저절로 켠 것이면 옛 보드가 글을 보내던 대화를 이어받는다. 방금 연 상관없는 대화가 답을 받게 되지 않게
[ -n "$MINE" ] && [ -n "$AGENT" ] && [ "$MODE" = auto ] && L=$(curl --noproxy '*' -fsS --max-time 8 "${U}api/board" 2>/dev/null | sed -n 's/.*"link":{"id":"\([^"]*\)".*/\1/p') && [ -n "$L" ] && set -- "$@" --link "$L"
nohup "$@" >"$F.log" 2>&1 </dev/null &
i=0
while [ $i -lt 50 ] && [ ! -s "$N" ] && kill -0 $! 2>/dev/null; do sleep 0.1; i=$((i + 1)); done
[ -s "$N" ] && { swap "$D" "$F" "$N"; echo "URL $(cat "$F") started"; exit 0; }
kill $! 2>/dev/null
echo "ERR 서버가 뜨지 않았습니다"; grep -m 1 'Error' "$F.log" || tail -5 "$F.log"; exit 1
