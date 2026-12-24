#!/bin/zsh
set -eu
unsetopt BG_NICE
cd -- "${0:A:h}"
url=http://127.0.0.1:8765
if /usr/bin/curl -fsS --max-time 1 "$url/api/health" 2>/dev/null | /usr/bin/grep -q '"app": "task-inbox"'; then
  /usr/bin/open "$url"
  exit
fi
python3 inbox.py serve &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || true' EXIT
for attempt in {1..30}; do
  if /usr/bin/curl -fsS --max-time 1 "$url/api/health" 2>/dev/null | /usr/bin/grep -q '"app": "task-inbox"'; then
    /usr/bin/open "$url"
    wait "$server_pid"
    exit
  fi
  kill -0 "$server_pid" 2>/dev/null || exit 1
  sleep 0.1
done
print -u2 'Task Inbox could not start.'
exit 1
