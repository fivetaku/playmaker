# start.sh와 codex.sh가 함께 쓰는 것: 이 골 폴더에 이미 떠 있는 서버를 찾고, 새 서버가 뜨면 그것으로 바꾼다.

# place <키>: F에 주소 파일의 자리를 적는다. 맥의 TMPDIR은 나만 여는 폴더다. TMPDIR이 없으면(리눅스 대부분) 누구나 쓰는 /tmp가 아니라 내 폴더에 둔다.
# /tmp에서는 같은 컴퓨터를 쓰는 다른 사람이 그 이름의 파일을 먼저 만들어 둘 수 있다. 집 폴더를 여러 컴퓨터가 함께 쓰기도 하므로 컴퓨터마다 폴더를 나눈다.
# WAS: 0.3.2까지 /tmp에 적어 둔 내 주소 파일. 그 서버도 찾아보고, 아직 옛 판으로 도는 대화가 새 보드를 찾게 swap이 새 주소를 여기에도 적는다
place() {
  O="playmaker-web-$1.url"; F="${TMPDIR:-/tmp}/$O"; WAS=""
  [ -n "$TMPDIR" ] && [ -w "$TMPDIR" ] && return 0
  C="${XDG_CACHE_HOME:-${HOME:-/nonexistent}/.cache}/playmaker/$(uname -n)"
  (umask 077; mkdir -p "$C") 2>/dev/null
  [ -O "$C" ] && [ -w "$C" ] || return 0
  own "$F" && own "$F.token" && WAS="$F"
  F="$C/$O"
}
own() { [ ! -h "$1" ] && { [ ! -e "$1" ] || { [ -f "$1" ] && [ -O "$1" ]; }; }; } # 아직 없거나 내가 만든 보통 파일인가

# 서버는 .ts 판독기를 그대로 불러 쓴다
need_node() {
  command -v node >/dev/null 2>&1 || { echo "ERR node를 찾지 못했습니다 (Node 22.18 이상 필요)"; exit 1; }
  node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 18) ? 0 : 1)' || { echo "ERR Node 22.18 이상이 필요합니다 (지금 $(node -v))"; exit 1; }
}

# look <골 폴더> <플러그인 루트> <주소 파일>: U 주소 · T 토큰 · H 상태 · MINE 이 골의 서버 · SAME 그중 그대로 쓸 서버.
# 이 판이거나 더 새 판이면 그대로 쓴다(판이 다른 두 대화가 번갈아 바꿔치우지 않게). 답을 건네는 중이거나 기다리는 보드도 바꾸지 않는다(바꾸면 답을 보낸 것을 잊어 같은 부탁에 또 답하게 된다)
look() { look_at "$1" "$2" "$3"; [ -n "$MINE" ] || [ -z "$WAS" ] || look_at "$1" "$2" "$WAS"; }
look_at() {
  U=""; T=""; H=""; MINE=""; SAME=""
  # 내가 만든 파일이고 포트 번호가 적혀 있을 때만 읽는다. 남이 적어 둔 글이 curl의 옵션이 되지 않게
  [ -s "$3" ] && [ -O "$3" ] || return 0
  P=$(cat "$3"); P=${P#http://127.0.0.1:}; P=${P%/}
  case "$P" in ''|*[!0-9]*) return 0 ;; esac
  U="http://127.0.0.1:$P/"; [ -s "$3.token" ] && T=$(cat "$3.token")
  ask_health || return 0
  health '"app":"playmaker"' && health "\"dir\":\"$(printf %s "$1" | sed 's/[\\"]/\\&/g')\"" || return 0
  MINE=1
  V=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$2/.claude-plugin/plugin.json" | head -1)
  W=$(printf '%s' "$H" | sed -n 's/.*"v":"\([^"]*\)".*/\1/p')
  { health '"busy":true' || awk -v a="$W" -v b="$V" 'BEGIN { split(a, x, "."); split(b, y, "."); for (i = 1; i < 4; i++) if (x[i] + 0 != y[i] + 0) exit x[i] + 0 < y[i] + 0 }'; } && SAME=1
  return 0
}

# 꺼진 서버는 바로 거절하므로, 오래 걸리는 것은 떠 있는데 바쁜 서버다
ask_health() { H=$(curl --noproxy '*' -fsS --max-time 5 "${U}api/health" 2>/dev/null); }
health() { printf '%s' "$H" | grep -qF "$1"; }

post() { curl --noproxy '*' -fsS --max-time 2 -X POST -H "content-type: application/json" -H "x-playmaker-token: $2" -d "$4" "$1$3" >/dev/null 2>&1; }

# 지금 도는 내 보드 서버들: "번호 명령과 인자" 한 줄씩. 리눅스는 /proc에서 그대로 읽는다. ps는 그 로캘이 깔려 있지 않으면 한글 폴더 이름을 ?로 바꿔 보여 준다.
# 같은 컴퓨터를 쓰는 다른 사람의 것은 보지 않는다. 그 사람이 인자에 적어 둔 프로그램을 내가 실행하게 된다
servers() {
  if [ -r /proc/self/cmdline ]; then
    for c in $(grep -lF web/server.mjs /proc/[0-9]*/cmdline 2>/dev/null); do c=${c%/cmdline}; [ -O "$c" ] && printf '%s %s\n' "${c#/proc/}" "$(tr '\0' ' ' 2>/dev/null <"$c/cmdline")"; done 2>/dev/null
  else LC_ALL=en_US.UTF-8 ps -ww -xo pid=,command= 2>/dev/null | grep -F web/server.mjs; fi
}

# started_with <이름> <골 폴더> <주소 파일>: 그 골의 옛 서버를 켤 때 준 값(--paseo, --project, --agent). 없으면 빈 글
started_with() {
  servers | while read -r pid cmd; do
    case "$cmd " in *"web/server.mjs --dir $2 --port-file "*"/${3##*/} "*"--$1 "*) X=${cmd#* --"$1" }; printf %s "${X%% --*}"; break ;; esac
  done
}

# swap <골 폴더> <주소 파일> <새 주소 파일>: 새 서버가 뜬 뒤에 부른다. 옛 서버를 끄고 주소를 바꾼다. 그사이 옛 보드에서 답을 보냈으면 바꾸지 않고 실패로 돌아온다.
# 뜨기 전에 주소를 지우면, 못 떴을 때 옛 서버를 다시는 찾지 못한다. 먼저 끄면 새 서버가 같은 주소를 받아 열린 탭이 옛 화면에 머문다
swap() {
  trap '' HUP INT TERM # 옛 보드를 끄고 주소를 바꾸는 사이에 끊기면 보드가 하나도 안 남거나 둘이 남는다. 짧은 일이므로 끝까지 한다
  OLD="$MINE"
  if [ -n "$OLD" ]; then
    if post "$U" "$T" api/quit '{"idle":true}'; then OLD=""; else ask_health; health '"busy":true' && return 1; fi
  fi
  # 주소부터 바꾼다. 옛 서버를 끈 뒤에 이 명령이 죽으면 받는 대화가 누구였는지 알 길이 없어진다
  { mv -f "$3.token" "$2.token" && mv -f "$3" "$2"; } 2>/dev/null
  # 있던 파일에 이어 쓰지 않고 새 파일로 바꿔 놓는다. 그사이 누가 그 이름을 다른 파일로 이어 놓았어도 그 파일을 덮어쓰지 않고, 토큰도 나만 읽는 채로 둔다
  [ -n "$WAS" ] && { cp -p "$2.token" "$2.was" && mv -f "$2.was" "$WAS.token" && cp -p "$2" "$2.was" && mv -f "$2.was" "$WAS"; rm -f "$2.was"; } 2>/dev/null
  [ -n "$OLD" ] || return 0
  # 0.3.2까지는 스스로 끄는 길이 없다. 이 골 폴더와 이 주소 파일로 켠 서버를 찾아 끈다. 방금 켠 서버는 뺀다
  servers | while read -r pid cmd; do
    case "$cmd " in *" --port-file $3 "*) ;; *"web/server.mjs --dir $1 --port-file "*"/${2##*/} "*) kill "$pid" 2>/dev/null ;; esac
  done
  return 0
}
