#!/bin/zsh
cd "${0:A:h}" || exit 1
export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"
url=http://127.0.0.1:8778
trend_server_ready() {
  curl -fsS "$url/assets/trend/cases.js" 2>/dev/null | grep -qx 'const trendCases = null;'
}
if trend_server_ready; then
  open "$url/trend.html"
  exit 0
fi
node tools/trend_server.js 8778 &
server=$!
trap 'kill "$server" 2>/dev/null' EXIT
for attempt in {1..50}; do
  kill -0 "$server" 2>/dev/null || exit 1
  if trend_server_ready; then
    open "$url/trend.html"
    echo '이 창을 닫으면 전용 서버가 종료됩니다. 진행 상황은 자동 저장됩니다.'
    wait "$server"
    exit
  fi
  sleep 0.1
done
echo '서버를 시작할 수 없습니다. 포트 8778과 Node.js 설치를 확인해 주세요.'
exit 1
