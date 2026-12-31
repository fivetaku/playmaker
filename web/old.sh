# start.sh와 codex.sh가 함께 쓰는 것: 이 골 폴더에 이미 떠 있는 서버를 찾고, 새 서버가 뜨면 그것으로 바꾼다.

# 서버는 .ts 판독기를 그대로 불러 쓴다
need_node() {
  command -v node >/dev/null 2>&1 || { echo "ERR node를 찾지 못했습니다 (Node 22.18 이상 필요)"; exit 1; }
  node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 18) ? 0 : 1)' || { echo "ERR Node 22.18 이상이 필요합니다 (지금 $(node -v))"; exit 1; }
}

# look <골 폴더> <플러그인 루트> <주소 파일>: U 주소 · T 토큰 · H 상태 · MINE 이 골의 서버 · SAME 그중 그대로 쓸 서버.
# 이 판이거나 더 새 판이면 그대로 쓴다(판이 다른 두 대화가 번갈아 바꿔치우지 않게). 답을 건네는 중이거나 기다리는 보드도 바꾸지 않는다(바꾸면 답을 보낸 것을 잊어 같은 부탁에 또 답하게 된다)
look() {
  U=""; T=""; H=""; MINE=""; SAME=""
  [ -s "$3" ] || return 0
  U=$(cat "$3"); [ -s "$3.token" ] && T=$(cat "$3.token")
  H=$(curl --noproxy '*' -fsS --max-time 1 "${U}api/health" 2>/dev/null) || return 0
  health '"app":"playmaker"' && health "\"dir\":\"$(printf %s "$1" | sed 's/[\\"]/\\&/g')\"" || return 0
  MINE=1
  V=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$2/.claude-plugin/plugin.json" | head -1)
  W=$(printf '%s' "$H" | sed -n 's/.*"v":"\([^"]*\)".*/\1/p')
  { health '"busy":true' || awk -v a="$W" -v b="$V" 'BEGIN { split(a, x, "."); split(b, y, "."); for (i = 1; i < 4; i++) if (x[i] + 0 != y[i] + 0) exit x[i] + 0 < y[i] + 0 }'; } && SAME=1
  return 0
}

health() { printf '%s' "$H" | grep -qF "$1"; }

post() { curl --noproxy '*' -fsS --max-time 2 -X POST -H "content-type: application/json" -H "x-playmaker-token: $2" -d "$4" "$1$3" >/dev/null 2>&1; }

# stop_old <골 폴더>: look이 찾은 옛 서버를 끈다
stop_old() {
  [ -n "$MINE" ] || return 0
  post "$U" "$T" api/quit '{}' && return 0
  # 0.3.2까지는 스스로 끄는 길이 없다. 그 포트를 듣는 것이 이 골 폴더의 playmaker 서버일 때만 끈다
  command -v lsof >/dev/null 2>&1 || return 0
  P=${U##*:}; P=${P%/}
  for pid in $(lsof -nP -tiTCP:"$P" -sTCP:LISTEN 2>/dev/null); do
    LC_ALL=en_US.UTF-8 ps -ww -o command= -p "$pid" 2>/dev/null | grep -F "web/server.mjs" | grep -qF -- "--dir $1" && kill "$pid" 2>/dev/null
  done
  return 0
}

# swap <골 폴더> <주소 파일> <새 주소 파일>: 새 서버가 뜬 뒤에 부른다. 옛 서버를 끄고 주소를 바꾼다.
# 뜨기 전에 주소를 지우면, 못 떴을 때 옛 서버를 다시는 찾지 못한다. 먼저 끄면 새 서버가 같은 주소를 받아 열린 탭이 옛 화면에 머문다
swap() {
  stop_old "$1"
  mv -f "$3.token" "$2.token" && mv -f "$3" "$2"
}
