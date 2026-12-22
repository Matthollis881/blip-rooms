"""Blip on the web: the game page, the song list and the game rooms, all from one small server.

Run on the host (see CLOUD-SETUP.md), not on your PC. A host opens the address, logs in with their own Spotify
Premium account and plays the music in their own browser. Friends join on their phones with the game code.

Settings (environment variables):
  BLIP_PUBLIC_URL  the website's address, e.g. https://blip-rooms.onrender.com   (required)
  BLIP_HOSTS       optional, comma separated Spotify user names allowed to host; empty = anyone who can log in
  BLIP_DATA        a folder that survives restarts, for the overall leaderboard (Render disk: /data)
  PORT             set by the host; defaults to 8080
"""
import datetime
import http.server
import json
import mimetypes
import os
import threading
import time
import urllib.request

import rooms

ROOT = os.path.dirname(os.path.abspath(__file__))
PORT = int(os.environ.get("PORT", "8080"))
HOSTS = {h.strip() for h in os.environ.get("BLIP_HOSTS", "").split(",") if h.strip()}
DATA = os.environ.get("BLIP_DATA", os.path.join(ROOT, "data"))
SCORES = os.path.join(DATA, "scores.json")
IDLE_TAKEOVER = 30 * 60          # seconds without the host's screen before someone else may start a game
if not rooms.CLOUD_URL:
    raise SystemExit("Set BLIP_PUBLIC_URL to the website's address first.")
try:
    os.makedirs(DATA, exist_ok=True)
except OSError:
    pass

# Only these files are ever served. Nothing else in the folder can be fetched.
PAGES = {"/": "index.html", "/callback": "index.html", "/index.html": "index.html", "/styles.css": "styles.css",
         "/library.json": "library.json", "/offsets.json": "offsets.json", "/excluded.json": "excluded.json",
         "/approved.json": "approved.json", "/extra-songs.csv": "extra-songs.csv"}
LOCK = threading.Lock()
tokens = {}                      # Spotify token -> (user, valid until): so Spotify is asked once, not every second
owner = {"user": None, "seen": 0.0}


def spotify_user(token):
    """The Spotify user name this token belongs to, or None. Only a logged in Spotify user can host."""
    now = time.time()
    hit = tokens.get(token)
    if hit and hit[1] > now:
        return hit[0]
    try:
        req = urllib.request.Request("https://api.spotify.com/v1/me", headers={"Authorization": "Bearer " + token})
        with urllib.request.urlopen(req, timeout=8) as r:
            user = str(json.loads(r.read())["id"])
    except Exception:
        return None
    if HOSTS and user not in HOSTS:
        return None
    for k in [k for k, v in tokens.items() if v[1] <= now]:
        del tokens[k]
    tokens[token] = (user, now + 300)
    return user


class Handler(rooms.PhoneHandler):
    def host(self):
        auth = self.headers.get("Authorization", "")
        return spotify_user(auth[7:]) if auth.startswith("Bearer ") and len(auth) < 600 else None

    def file(self, name):
        path = os.path.join(ROOT, name)
        if not os.path.isfile(path):
            return self.send({"error": "not found"}, status=404)
        kind = {".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".json": "application/json",
                ".csv": "text/csv"}.get(os.path.splitext(name)[1], mimetypes.guess_type(name)[0] or "application/octet-stream")
        with open(path, "rb") as f:
            self.send(f.read(), kind + "; charset=utf-8" if kind.startswith("text") else kind)

    def do_GET(self):
        path, _, query = self.path.partition("?")
        if path == "/healthz":
            return self.send({"ok": True})
        if path == "/" and "c=" in query:               # a friend's link, with the game code: the phone page
            return super().do_GET()
        if path in PAGES:
            return self.file(PAGES[path])
        if path.startswith("/js/") and path.endswith(".js") and ".." not in path and "\\" not in path:
            return self.file(path[1:])
        if path == "/scores.json":
            try:
                with open(SCORES, "rb") as f:
                    return self.send(f.read())
            except OSError:
                return self.send({"scores": []})
        if path == "/api/room":
            user = self.host()
            if not user:
                return self.send({"error": "Log in with Spotify to host."}, status=401)
            with LOCK:
                if rooms.room and rooms.room.get("owner") == user:
                    owner["seen"] = time.time()
                    return self.send(rooms.host_state())
            return self.send({"open": False})
        return super().do_GET()

    def do_POST(self):
        if self.path == "/api/room":
            return self.room_action()
        if self.path == "/api/scores":
            return self.save_score()
        if self.path in ("/api/library", "/api/offsets"):   # the website's song list is fixed; nothing to save
            return self.send({"ok": True})
        return super().do_POST()

    def body(self, limit):
        length = int(self.headers.get("Content-Length", "0"))
        if not 0 < length <= limit:
            raise ValueError("size")
        data = json.loads(self.rfile.read(length))
        if not isinstance(data, dict):
            raise ValueError("shape")
        return data

    def room_action(self):
        user = self.host()
        if not user:
            return self.send({"error": "Log in with Spotify to host."}, status=401)
        try:
            data = self.body(2_000_000)
            with LOCK:
                now = time.time()
                mine = rooms.room and rooms.room.get("owner") == user
                if data.get("action") == "create":
                    if rooms.room and not mine and now - owner["seen"] < IDLE_TAKEOVER:
                        return self.send({"error": "Someone else is hosting a game right now. Try again in a little while."}, status=409)
                    result = rooms.host_action(data)
                    rooms.room["owner"] = user
                elif mine:
                    result = rooms.host_action(data)
                else:
                    return self.send({"error": "That game is not yours, or it has ended."}, status=403)
                owner["user"], owner["seen"] = user, now
        except Exception:
            return self.send({"error": "bad request"}, status=400)
        self.send(result)

    def save_score(self):
        """One finished solo game, for the overall leaderboard."""
        if not self.host():
            return self.send({"error": "Log in with Spotify."}, status=401)
        try:
            data = self.body(2000)
            name = " ".join(str(data["name"]).split())[:20] or "Player"
            mode, n, score = str(data["mode"]), int(data["n"]), int(data["score"])
            if mode not in ("intro", "preview") or n not in (5, 10, 15, 25, 50) or not (0 <= score <= n * 100):
                raise ValueError("range")
        except Exception:
            return self.send({"error": "bad request"}, status=400)
        entry = {"name": name, "mode": mode, "n": n, "score": score, "date": datetime.date.today().isoformat(), "t": int(time.time())}
        with LOCK:
            try:
                with open(SCORES, encoding="utf-8") as f:
                    scores = json.load(f).get("scores", [])
            except Exception:
                scores = []
            scores.append(entry)
            try:
                with open(SCORES, "w", encoding="utf-8") as f:
                    json.dump({"scores": scores[-5000:]}, f)
            except OSError:
                pass
        self.send({"ok": True})


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 128


print(f"Blip on port {PORT}, public address {rooms.CLOUD_URL}, hosts: {', '.join(sorted(HOSTS)) or 'any Spotify user'}")
Server(("0.0.0.0", PORT), Handler).serve_forever()
