#!/bin/sh
# playmaker 웹 보드 켜기: 이 골 폴더의 서버가 같은 판이고 글을 받을 곳도 맞으면 그 주소를, 아니면 새로 띄우고 옛 서버를 끈 뒤 새 주소를 출력한다.
# 사용: sh start.sh <골 폴더> <플러그인 루트> <키> [Paseo 에이전트 ID] [paseo CLI] [에이전트 cwd] [auto|explicit]
# Codex는 codex.sh를 쓴다.
D="$1"; R="$2"; AGENT="$4"; CLI="$5"; PROJ="$6"; MODE="${7:-auto}"
IN_PASEO=""; [ -n "$AGENT" ] && [ -n "$CLI" ] && IN_PASEO=1
. "$R/web/old.sh"
need_node
place "$3"; N="$F.new.$$"

# 한 골에 한 번에 하나만 켠다. 세션 시작과 /playmaker가 겹쳐 둘 다 새로 띄우면 잠금이 따로 도는 보드가 둘이 된다.
# 켜는 중인 것이 살아 있으면 15초 남짓 기다린다(옛 보드에 받는 대화를 묻느라 10초까지 걸리기도 한다. 패널은 30초까지 기다린다). 켜다 죽은 자국이면 6초 뒤 한 곳만 넘겨받는다
i=0
until mkdir "$F.lock" 2>/dev/null; do
  i=$((i + 1)); who=$(cat "$F.lock/pid" 2>/dev/null)
  [ $i -ge 150 ] && break
  [ $i -ge 60 ] && { [ -z "$who" ] || ! kill -0 "$who" 2>/dev/null; } && mkdir "$F.lock/after-$who" 2>/dev/null && break
  sleep 0.1
done
echo $$ >"$F.lock/pid"
KID=""
trap '[ "$(cat "$F.lock/pid" 2>/dev/null)" = $$ ] && rm -rf "$F.lock"' EXIT
trap '[ -n "$KID" ] && kill "$KID" 2>/dev/null; exit 1' HUP INT TERM

# 떠 있는 서버를 그대로 쓴다: 이 세션으로 연결을 알린다 (auto면 기존 연결이 살아 있을 때 서버가 무시)
reuse() {
  [ -n "$AGENT" ] && post "$U" "$T" api/link "{\"agentId\":\"$AGENT\",\"mode\":\"$MODE\"}"
  echo "URL $U reused"; exit 0
}

look "$D" "$R" "$F"
# L: 옛 판의 보드가 지금 글을 보내는 Paseo 대화. 0.3.2까지는 상태에 적혀 있지 않아 보드에서 읽는다(그 서버는 Paseo의 답을 8초까지 기다린다).
# 그 대화가 한 시간 넘게 쉬어 닫혔으면 0.3.2는 연결이 없다고 말한다. 그때는 그 보드를 연 대화로 본다
L=""
if [ -n "$MINE" ] && [ -z "$SAME" ]; then
  if health '"to":"'; then L=$(printf '%s' "$H" | sed -n 's/.*"to":"\([^"]*\)".*/\1/p')
  else L=$(curl --noproxy '*' -fsS --max-time 10 "${U}api/board" 2>/dev/null | sed -n 's/.*"link":{"id":"\([^"]*\)".*/\1/p'); [ -n "$L" ] || L=$(started_with agent "$D" "$F"); fi
fi
# 그런 보드를 Paseo 밖에서 부르면 새 보드도 그 대화로 보내게 한다. Paseo를 부르는 길은 옛 서버를 켤 때 준 값에서 읽고, 알 수 없으면 옛 보드를 그대로 쓴다. 답을 보낼 곳이 없는 보드로 바꾸지 않게
if [ -n "$L" ] && [ -z "$IN_PASEO" ]; then
  CLI=$(started_with paseo "$D" "$F"); PROJ=$(started_with project "$D" "$F")
  [ -x "$CLI" ] || SAME=1
fi
# Paseo 세션인데 Paseo 없이 켜진 서버면 답을 보낼 수 없으므로 새로 띄운다
[ -n "$SAME" ] && { [ -z "$IN_PASEO" ] || health '"host":"paseo"'; } && reuse

set -- node "$R/web/server.mjs" --dir "$D" --port-file "$N" --saved "$F"
[ -n "$CLI" ] && set -- "$@" --paseo "$CLI"
[ -n "$PROJ" ] && set -- "$@" --project "$PROJ"
[ -n "$AGENT" ] && set -- "$@" --agent "$AGENT"
# 세션이 시작되며 저절로 켰거나 Paseo 밖에서 켠 것이면 옛 보드가 글을 보내던 대화를 이어받는다. 방금 연 상관없는 대화가 답을 받게 되지 않게
[ -n "$L" ] && { [ -z "$IN_PASEO" ] || [ "$MODE" = auto ]; } && set -- "$@" --link "$L"
nohup "$@" >"$F.log" 2>&1 </dev/null &
KID=$!; i=0
while [ $i -lt 50 ] && [ ! -s "$N" ] && kill -0 $KID 2>/dev/null; do sleep 0.1; i=$((i + 1)); done
if [ -s "$N" ]; then
  NEW=$(cat "$N")
  swap "$D" "$F" "$N" && { KID=""; echo "URL $NEW started"; exit 0; }
  # 켜는 사이에 옛 보드에서 답을 보냈다. 바꾸면 보낸 것을 잊으므로 새 서버를 물리고 옛 보드를 그대로 쓴다
  kill $KID 2>/dev/null; rm -f "$N" "$N.token"; reuse
fi
kill $KID 2>/dev/null
echo "ERR 서버가 뜨지 않았습니다"; grep -m 1 'Error' "$F.log" || tail -5 "$F.log"; exit 1
