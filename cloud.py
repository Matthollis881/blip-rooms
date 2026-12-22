"""Blip's game rooms on the web. Run this on a host (see CLOUD-SETUP.md), not on your PC.

Phones open the host's address and play. Your PC's Blip is the host screen: it plays the music and sends
the room's commands here, signed with a secret key only you know (BLIP_HOST_KEY).

Settings (environment variables):
  BLIP_PUBLIC_URL  the website's address, e.g. https://blip-rooms.onrender.com
  BLIP_HOST_KEY    a long random secret, also saved in cloud.json on your PC
  PORT             set by the host; defaults to 8080
"""
import hmac
import http.server
import json
import os

import rooms

KEY = os.environ.get("BLIP_HOST_KEY", "")
PORT = int(os.environ.get("PORT", "8080"))
if not rooms.CLOUD_URL or len(KEY) < 24:
    raise SystemExit("Set BLIP_PUBLIC_URL and a BLIP_HOST_KEY of at least 24 characters.")


class Handler(rooms.PhoneHandler):
    def _is_host(self):
        return hmac.compare_digest(self.headers.get("X-Host-Key", "").encode(), KEY.encode())

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/healthz":
            return self.send({"ok": True})
        if path == "/host/state":
            return self.send(rooms.host_state()) if self._is_host() else self.send({"error": "no"}, status=403)
        return super().do_GET()

    def do_POST(self):
        if self.path != "/host/action":
            return super().do_POST()
        if not self._is_host():
            return self.send({"error": "no"}, status=403)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 2_000_000:
                raise ValueError("size")
            data = json.loads(self.rfile.read(length))
            result = rooms.host_action(data)
        except Exception:
            return self.send({"error": "bad request"}, status=400)
        self.send(result)


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 128


print(f"Blip rooms on port {PORT}, public address {rooms.CLOUD_URL}")
Server(("0.0.0.0", PORT), Handler).serve_forever()
