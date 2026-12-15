#!/bin/bash
# Double-click to open the 4orth Space website and portals on this Mac.
# Keep the Terminal window open while you use them; close it to stop.
cd "$(dirname "$0")" || exit 1
PORT=3334

if lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then
  echo "4orth Space is already running."
else
  # A small web server that tells the browser to always load the newest files.
  python3 -c '
import http.server, functools, sys
class H(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, must-revalidate")
        super().end_headers()
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
' $PORT >/dev/null 2>&1 &
  SERVER=$!
  trap 'kill $SERVER 2>/dev/null' EXIT
  sleep 1
fi

open "http://localhost:$PORT/index.html"
echo ""
echo "  4orth Space is open at http://localhost:$PORT"
echo "  Members Portal: http://localhost:$PORT/member.html"
echo "  Staff portal:   http://localhost:$PORT/staff.html"
echo ""
echo "  Keep this window open while you use it. Close it to stop."
wait
