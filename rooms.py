"""Online team game. The host (this PC) plays the music; players join on their phones over the same Wi-Fi.

The phones talk to a second small server that only exists while a room is open. It serves the phone page and the
join / guess calls, and nothing else: no files, no admin tools."""
import atexit
import http.server
import json
import math
import os
import random
import re
import secrets
import socket
import subprocess
import threading
import time
import unicodedata
from collections import deque
from urllib.parse import parse_qs, urlparse

import qr

ROOT = os.path.dirname(os.path.abspath(__file__))
PHONE_PORT = 5174
PTS = [100, 80, 60, 40, 25, 15, 10]     # same as js/config.js
MAX_PLAYERS = 30
LIVES, KO_TIME, KO_LAST_STEP = 3, 30, 3  # knockout: lives each, seconds per clip, clips are KO_STEPS in js/config.js
AWAY_AFTER = 12                          # seconds without hearing from a phone
AVATAR = re.compile(r"\d{1,2}(-\d{1,2}){5}")   # six choices; js/avatar.js draws them

# Knockout CPU players: chance of getting it on each clip, and how many seconds after the clip they answer.
# The names players see for these four levels are in js/online.js.
CPU = {"easy": ((.05, .15, .25, .40), (10, 25)), "medium": ((.15, .30, .50, .65), (7, 20)),
       "hard": ((.30, .50, .70, .85), (4, 14)), "expert": ((.55, .75, .85, .95), (2, 9))}
CPU_NAMES = [f"{n} (CPU)" for n in ("Max", "Ruby", "Jazz", "Nova", "Echo", "Rex", "Pip")]
CPU_LOOKS = ["0-1-5-0-4-3", "1-3-4-1-2-0", "0-2-2-4-3-0", "1-4-5-2-5-3", "0-4-2-3-4-3", "0-3-0-2-2-2", "1-1-3-0-3-2"]

lock = threading.RLock()
room = None
server = None


def _norm(text):
    text = unicodedata.normalize("NFKD", str(text).lower())
    return "".join(c for c in text if c.isalnum())


def _base(title):
    return _norm(re.sub(r"\s+-\s.*$|\s*[(\[][^)\]]*[)\]]\s*$", "", str(title))) or _norm(title)


def _right(guess_title, guess_artist, answer):
    a, b = _norm(guess_artist), _norm(answer["artist"])
    return _base(guess_title) == _base(answer["title"]) and bool(a and b and (a in b or b in a))


def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))       # sends nothing; just asks which network card would be used
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


# ---- the public link ----
# Friends who are not on this Wi-Fi join through a free tunnel: a long-running ssh connection to localhost.run, which
# hands back a public https address and forwards it to the phone server (port 5174) on this PC, and nothing else.
tunnel = {"proc": None, "state": "off", "url": "", "qr": None}
CLOUD_URL = os.environ.get("BLIP_PUBLIC_URL", "").rstrip("/")   # set on the website (cloud.py), empty on this PC
TUNNEL_WAIT = 30      # seconds to wait for the address before giving up


def start_tunnel():
    stop_tunnel()
    tunnel.update(state="starting", url="", qr=None)
    known = os.path.join(ROOT, "tools", "known_hosts")
    cmd = ["ssh", "-T", "-o", "StrictHostKeyChecking=accept-new", "-o", f"UserKnownHostsFile={known}",
           "-o", "ServerAliveInterval=30", "-o", "ExitOnForwardFailure=yes", "-o", "BatchMode=yes",
           "-R", f"80:127.0.0.1:{PHONE_PORT}", "nokey@localhost.run"]
    try:
        proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except OSError:
        tunnel["state"] = "failed"
        return
    tunnel["proc"] = proc

    def watch():
        for line in proc.stdout:
            found = re.search(r"https://[a-z0-9.-]+\.lhr\.life", line)
            if found and tunnel["proc"] is proc and tunnel["state"] == "starting":
                tunnel["url"] = found.group(0)
                tunnel["state"] = "up"
        if tunnel["proc"] is proc:
            tunnel["state"] = "failed" if tunnel["state"] == "starting" else "ended"

    def give_up():
        if tunnel["proc"] is proc and tunnel["state"] == "starting":
            tunnel["state"] = "failed"
            stop_tunnel(keep_state=True)

    threading.Thread(target=watch, daemon=True).start()
    timer = threading.Timer(TUNNEL_WAIT, give_up)
    timer.daemon = True
    timer.start()


def stop_tunnel(keep_state=False):
    proc, tunnel["proc"] = tunnel["proc"], None
    if proc and proc.poll() is None:
        proc.terminate()                 # only the connection this server started
    if not keep_state:
        tunnel.update(state="off", url="", qr=None)


atexit.register(stop_tunnel)


def _link():
    """What the host screen shows: the public link once it exists, else the Wi-Fi one."""
    state = tunnel["state"]
    if CLOUD_URL and room and room["url"]:
        if not tunnel["qr"]:
            tunnel["qr"] = qr.matrix(room["url"])
        return {"state": "up", "url": room["url"], "qr": tunnel["qr"], "cloud": True}
    if state == "up":
        if not tunnel["qr"]:
            tunnel["qr"] = qr.matrix(f'{tunnel["url"]}/?c={room["code"]}')
        return {"state": "up", "url": f'{tunnel["url"]}/?c={room["code"]}', "qr": tunnel["qr"]}
    return {"state": state, "url": "", "qr": None}


JOINS = deque()         # when people joined or tried to, to slow down anyone guessing codes from the internet


def _too_many_joins():
    now = time.time()
    while JOINS and now - JOINS[0] > 60:
        JOINS.popleft()
    if len(JOINS) >= 40:
        return True
    JOINS.append(now)
    return False


def _fresh_turn(player):
    player.update(step_done=-1, correct=False, gained=0, last="", lost=False, at=None)


def _here(player):
    # CPU players and the person playing on this screen are always here.
    return bool(player.get("bot") or player.get("local")) or time.time() - player["seen"] < AWAY_AFTER


def _new_player(name, avatar, lives, **extra):
    player = {"name": name, "avatar": avatar, "score": 0, "seen": time.time(), "lives": lives, "out_round": -1, **extra}
    _fresh_turn(player)
    return player


def _plan_bots():
    """When the clip ends, each CPU player decides when it will answer and whether it knows the song."""
    for p in _alive():
        if p.get("bot") and not p["correct"]:
            chances, (soonest, latest) = CPU[p["bot"]]
            p["at"] = time.time() + random.uniform(soonest, latest)
            p["knows"] = random.random() < chances[min(room["step"], len(chances) - 1)]


def _run_bots(now=False):
    """Let CPU players answer once their moment arrives (or straight away if the answer is about to be shown)."""
    if not room or room["phase"] != "playing":
        return
    for p in _alive():
        if p.get("bot") and p["at"] is not None and (now or time.time() >= p["at"]):
            p["at"], p["step_done"] = None, room["step"]
            if p["knows"]:
                p["correct"], p["gained"] = True, PTS[min(room["step"], len(PTS) - 1)]
                p["score"] += p["gained"]
                p["last"] = ""
            else:
                p["last"] = "Not that one"


def _left():
    """Whole seconds left to guess, or None while the clip is still playing."""
    if room["ends"] is None:
        return None
    return max(0, math.ceil(room["ends"] - time.time()))


def _alive():
    return [p for p in room["players"].values() if not room["ko"] or p["lives"] > 0]


def _board():
    if room["ko"]:     # most lives first, then whoever lasted longest
        order = lambda p: (-p["lives"], -p["out_round"], -p["score"], p["name"].lower())
    else:
        order = lambda p: (-p["score"], p["name"].lower())
    players = sorted(room["players"].values(), key=order)
    seats = list(map(id, room["players"].values()))
    return [{"seat": seats.index(id(p)), "name": p["name"], "avatar": p["avatar"], "score": p["score"], "gained": p["gained"] if room["phase"] == "reveal" else 0,
             "correct": p["correct"], "wrong": p["last"].startswith("Not "), "locked": p["step_done"] >= room["step"], "away": not _here(p),
             "lives": p["lives"], "lost": p["lost"] and room["phase"] == "reveal", "bot": p.get("bot", ""), "local": bool(p.get("local"))}
            for p in players]


def host_state():
    with lock:
        if not room:
            return {"open": False}
        _run_bots()
        me = next((p for p in room["players"].values() if p.get("local")), None)
        here = [p for p in _alive() if _here(p)]
        return {
            "open": True, "code": room["code"], "url": room["url"], "phase": room["phase"],
            "round": room["round"], "step": room["step"], "players": _board(),
            "allAnswered": bool(here) and all(p["correct"] or p["step_done"] >= room["step"] for p in here),
            "allCorrect": bool(here) and all(p["correct"] for p in here),
            "got": sum(p["correct"] for p in _alive()), "alive": len(_alive()), "left": _left(),
            "humans": sum(not p.get("bot") for p in _alive()),
            "link": _link(),
            "me": me and {"correct": me["correct"], "locked": me["step_done"] >= room["step"], "last": me["last"],
                          "lives": me["lives"], "lost": me["lost"]},
        }


def host_action(data):
    """Calls from the host screen (this PC only)."""
    global room
    action = data.get("action")
    with lock:
        if action == "create":
            songs = [[str(t)[:200], str(a)[:200]] for t, a in data["songs"][:6000]]
            code = f"{secrets.randbelow(9000) + 1000}"
            solo = bool(data.get("solo"))    # one person on this screen against the CPU: nothing on the network
            if solo:
                stop_phone_server()
                stop_tunnel()
                url = ""
            elif CLOUD_URL:      # running on the website: phones already reach this server
                url = f"{CLOUD_URL}/?c={code}"
            else:
                start_phone_server()
                if os.environ.get("BLIP_TUNNEL"):    # the free tunnel is off unless asked for: security tools often block it
                    start_tunnel()
                url = f"http://{lan_ip()}:{PHONE_PORT}/?c={code}"
            tunnel["qr"] = None
            room = {"code": code, "url": url, "songs": songs, "total": int(data["total"]), "phase": "lobby",
                    "round": 0, "step": 0, "answer": None, "players": {},
                    "ko": bool(data.get("ko")), "ends": None}
            if solo:
                name = " ".join(str(data.get("name", "")).split())[:16] or "You"
                room["players"]["local"] = _new_player(name, "1-2-1-3-4-1", LIVES, local=True)
                room["players"]["bot-0"] = _new_player(CPU_NAMES[0], CPU_LOOKS[0], LIVES, bot="medium")
            return {"ok": True, "code": code, "url": url, "qr": qr.matrix(url) if url else None}
        if not room:
            raise ValueError("no room")
        if action == "addcpu":
            used = {p["name"] for p in room["players"].values()}
            free = [i for i, n in enumerate(CPU_NAMES) if n not in used]
            level = data.get("level")
            if room["phase"] == "lobby" and free and level in CPU:
                room["players"][f"bot-{free[0]}"] = _new_player(CPU_NAMES[free[0]], CPU_LOOKS[free[0]], LIVES, bot=level)
        elif action == "removecpu":
            bots = [k for k, p in room["players"].items() if p.get("bot")]
            if room["phase"] == "lobby" and bots:
                del room["players"][bots[-1]]
        elif action == "look":
            me = room["players"].get("local")
            if me and AVATAR.fullmatch(str(data.get("avatar", ""))):
                me["avatar"] = data["avatar"]
        elif action == "guess":
            return player_guess({**data, "pid": "local"})
        elif action == "round":
            room.update(phase="playing", round=int(data["round"]), step=0, ends=None,
                        answer={"title": str(data["title"]), "artist": str(data["artist"]),
                                "cover": str(data.get("cover", "")) if str(data.get("cover", "")).startswith("https://") else ""})
            for p in room["players"].values():
                _fresh_turn(p)
        elif action == "step":
            if not (room["ko"] and any(p["correct"] for p in _alive())):   # someone has it: no more clips
                last = KO_LAST_STEP if room["ko"] else len(PTS) - 1
                room.update(step=max(0, min(int(data["step"]), last)), ends=None)
                for p in room["players"].values():
                    p["at"] = None
        elif action == "timer":
            if room["ko"] and room["phase"] == "playing" and room["ends"] is None:
                room["ends"] = time.time() + KO_TIME
                _plan_bots()
        elif action in ("reveal", "final"):
            _run_bots(now=True)
            # Knockout: if anyone got it, everyone still in who didn't loses a life.
            if action == "reveal" and room["ko"] and room["phase"] == "playing" and any(p["correct"] for p in _alive()):
                for p in _alive():
                    if not p["correct"]:
                        p["lives"] -= 1
                        p["lost"] = True
                        if not p["lives"]:
                            p["out_round"] = room["round"]
            room["phase"] = action
        elif action == "restart":
            room.update(phase="lobby", round=0, step=0, answer=None, ends=None)
            for p in room["players"].values():
                p.update(score=0, lives=LIVES, out_round=-1)
                _fresh_turn(p)
        elif action == "close":
            room = None
            stop_phone_server()
            stop_tunnel()
        else:
            raise ValueError("unknown action")
    return {"ok": True}


def player_join(data):
    with lock:
        if _too_many_joins():
            return {"error": "Too many tries. Wait a minute and try again."}
        if not room or str(data.get("code")) != room["code"]:
            return {"error": "That game code isn't open. Check the big screen."}
        pid = str(data.get("pid") or "")
        if pid in room["players"]:
            return {"pid": pid}
        name = " ".join(str(data.get("name", "")).split())[:16]
        if not name:
            return {"error": "Enter a name."}
        if len(room["players"]) >= MAX_PLAYERS:
            return {"error": "This game is full."}
        taken = {p["name"].lower() for p in room["players"].values()}
        base, n = name, 2
        while name.lower() in taken:
            name, n = f"{base[:13]} {n}", n + 1
        pid = secrets.token_urlsafe(12)
        avatar = str(data.get("avatar", ""))
        if not AVATAR.fullmatch(avatar):
            avatar = "0-0-0-0-0-0"
        # Joining a knockout that has already started means watching until the next game.
        lives = LIVES if room["phase"] == "lobby" or not room["ko"] else 0
        room["players"][pid] = _new_player(name, avatar, lives)
        return {"pid": pid}


def player_state(pid):
    with lock:
        p = room["players"].get(pid) if room else None
        if not p:
            return {"gone": True}
        p["seen"] = time.time()
        out = {"phase": room["phase"], "round": room["round"], "total": room["total"], "step": room["step"],
               "worth": PTS[min(room["step"], len(PTS) - 1)],
               "ko": room["ko"], "left": _left(), "got": sum(p["correct"] for p in _alive()),
               "you": {"name": p["name"], "avatar": p["avatar"], "score": p["score"], "correct": p["correct"], "gained": p["gained"],
                       "locked": p["step_done"] >= room["step"], "last": p["last"], "lives": p["lives"], "lost": p["lost"]}}
        if room["phase"] in ("reveal", "final"):
            out["answer"] = room["answer"]
            out["board"] = _board()
        return out


def player_guess(data):
    with lock:
        p = room["players"].get(str(data.get("pid"))) if room else None
        # A guess sent for an earlier clip or song is ignored rather than counted against the current one.
        if (not p or room["phase"] != "playing" or p["correct"] or p["step_done"] >= room["step"]
                or (room["ko"] and (p["lives"] <= 0 or (room["ends"] is not None and time.time() > room["ends"] + 1)))
                or data.get("round") != room["round"] or data.get("step") != room["step"]):
            return {"ok": False}
        p["seen"] = time.time()
        p["step_done"] = room["step"]
        title, artist = str(data.get("title", ""))[:200], str(data.get("artist", ""))[:200]
        if not title:
            p["last"] = "You passed"
        elif _right(title, artist, room["answer"]):
            p["correct"], p["gained"] = True, PTS[min(room["step"], len(PTS) - 1)]
            p["score"] += p["gained"]
            p["last"] = ""
        else:
            p["last"] = f"Not {title}"
        return {"ok": True, "correct": p["correct"]}


class PhoneHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, body, kind="application/json", status=200):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        url = urlparse(self.path)
        query = parse_qs(url.query)
        if url.path == "/":
            with open(os.path.join(ROOT, "phone.html"), "rb") as f:
                return self.send(f.read(), "text/html; charset=utf-8")
        if url.path == "/avatar.js":
            with open(os.path.join(ROOT, "js", "avatar.js"), "rb") as f:
                return self.send(f.read(), "text/javascript; charset=utf-8")
        if url.path == "/state":
            return self.send(player_state(query.get("pid", [""])[0]))
        if url.path == "/songs":
            with lock:
                ok = room and room["players"].get(query.get("pid", [""])[0])
                return self.send(room["songs"] if ok else [])
        self.send({"error": "not found"}, status=404)

    def do_POST(self):
        action = {"/join": player_join, "/guess": player_guess}.get(self.path)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not action or not 0 < length <= 2000:
                raise ValueError("bad request")
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                raise ValueError("bad shape")
        except Exception:
            return self.send({"error": "bad request"}, status=400)
        self.send(action(data))


class PhoneServer(http.server.ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 128
    allow_reuse_address = False


def start_phone_server():
    global server
    if server:
        return
    server = PhoneServer(("0.0.0.0", PHONE_PORT), PhoneHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()


def stop_phone_server():
    global server
    old, server = server, None
    if old:
        threading.Thread(target=lambda: (old.shutdown(), old.server_close()), daemon=True).start()
