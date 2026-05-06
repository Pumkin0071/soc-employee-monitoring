"""
Employee Monitor Agent v3
=========================
- Real Windows session login time (from WTSQuerySessionInformation)
- Shutdown / logoff detection (sends logout before Windows closes)
- Window tracking every 2 seconds (real-time)
- WebSocket push to server on every window change (instant)
- HTTP heartbeat every 60 seconds (fallback + DB sync)
- Browser history via Chrome extension

Install deps:
    pip install psutil pywin32 requests schedule websocket-client

Auto-start (Task Scheduler):
    Trigger  : At logon
    Action   : python C:\\path\\to\\agent.py
    Run as   : current user (needs desktop session for window detection)
"""

import os
import sys
import time
import json
import signal
import getpass
import schedule
import requests
import threading
from datetime import datetime

# ── CONFIG — change SERVER_URL to your server's IP when deploying ─────────────
SERVER_URL        = "http://localhost:8000"
WS_URL            = "ws://localhost:8000/ws"
SEND_INTERVAL     = 60          # HTTP heartbeat every 60 seconds
TRACK_INTERVAL    = 2           # window check every 2 seconds
OFFICE_START_HOUR = 9           # 9 AM
OFFICE_END_HOUR   = 23          # set to 23 for testing, 18 for production
EMPLOYEE_NAME     = getpass.getuser()

# ── GLOBAL STATE ──────────────────────────────────────────────────────────────
app_usage       = {}            # {"Chrome": 360, "VS Code": 120, ...} seconds
current_window  = None          # currently focused app
window_history  = []            # list of {window, start, end, duration_secs}
session_start   = None          # real Windows login datetime
ws_conn         = None          # active WebSocket connection
running         = True          # main loop flag
_win_start_time = None          # when current window became active

# ── OPTIONAL IMPORTS ──────────────────────────────────────────────────────────
try:
    import win32gui
    import win32api
    import win32con
    import ctypes
    import ctypes.wintypes
    WINDOWS_OK = True
except ImportError:
    WINDOWS_OK = False
    print("[WARN] pywin32 not installed - window tracking disabled")
    print("       Run: pip install pywin32")

try:
    import websocket
    WS_OK = True
except ImportError:
    WS_OK = False
    print("[WARN] websocket-client not installed - real-time push disabled")
    print("       Run: pip install websocket-client")

try:
    import psutil
    PSUTIL_OK = True
except ImportError:
    PSUTIL_OK = False
    print("[WARN] psutil not installed")
    print("       Run: pip install psutil")


# ══════════════════════════════════════════════════════════════════════════════
#  WINDOWS SESSION TIME
# ══════════════════════════════════════════════════════════════════════════════

def get_windows_login_time():
    """
    Returns the real Windows session logon time for the current user.
    Falls back to system boot time, then datetime.now().
    """
    # Method 1: WTS session info (most accurate — actual logon time)
    try:
        import win32ts
        sessions = win32ts.WTSEnumerateSessions(win32ts.WTS_CURRENT_SERVER_HANDLE)
        for s in sessions:
            if s['State'] == win32ts.WTSActive:
                info = win32ts.WTSQuerySessionInformation(
                    win32ts.WTS_CURRENT_SERVER_HANDLE,
                    s['SessionId'],
                    win32ts.WTSSessionInfo
                )
                if hasattr(info, 'LogonTime') and info.LogonTime:
                    lt = info.LogonTime
                    return datetime.fromtimestamp(lt.timestamp())
    except Exception as e:
        print(f"[WARN] WTS session time failed: {e}")

    # Method 2: System boot time via psutil
    if PSUTIL_OK:
        try:
            return datetime.fromtimestamp(psutil.boot_time())
        except Exception:
            pass

    # Method 3: fallback
    return datetime.now()


# ══════════════════════════════════════════════════════════════════════════════
#  WINDOW / IDLE DETECTION
# ══════════════════════════════════════════════════════════════════════════════

def get_active_window():
    """Return the name of the currently focused application."""
    if not WINDOWS_OK:
        return "Unknown"
    try:
        hwnd  = win32gui.GetForegroundWindow()
        title = win32gui.GetWindowText(hwnd)
        if not title:
            return "Desktop"
        # Extract app name from "Document - AppName" style titles
        return title.split(" - ")[-1].strip() if " - " in title else title
    except Exception:
        return "Unknown"


def get_idle_seconds():
    """Returns how many seconds since last mouse/keyboard input."""
    if not WINDOWS_OK:
        return 0
    try:
        class LASTINPUTINFO(ctypes.Structure):
            _fields_ = [("cbSize", ctypes.c_uint), ("dwTime", ctypes.c_uint)]
        lii = LASTINPUTINFO()
        lii.cbSize = ctypes.sizeof(LASTINPUTINFO)
        ctypes.windll.user32.GetLastInputInfo(ctypes.byref(lii))
        return (win32api.GetTickCount() - lii.dwTime) / 1000.0
    except Exception:
        return 0


# ══════════════════════════════════════════════════════════════════════════════
#  WEBSOCKET — real-time push to server
# ══════════════════════════════════════════════════════════════════════════════

def push_ws(event_type, data):
    """Send a real-time event to the server. Silent on failure."""
    global ws_conn
    if not WS_OK or ws_conn is None:
        return
    try:
        ws_conn.send(json.dumps({"type": event_type, **data}))
    except Exception:
        ws_conn = None  # will reconnect automatically


def ws_connect_loop():
    """Background thread — maintains persistent WebSocket connection."""
    global ws_conn, running

    def on_open(ws):
        global ws_conn
        ws_conn = ws
        print(f"[WS] Connected to {WS_URL} - real-time active")
        # Register this agent with the server
        ws.send(json.dumps({
            "type":  "register",
            "user":  EMPLOYEE_NAME,
            "login": session_start.strftime("%H:%M:%S") if session_start else "unknown"
        }))

    def on_close(ws, code, msg):
        global ws_conn
        ws_conn = None
        print("[WS] Disconnected - will retry in 10s")

    def on_error(ws, error):
        pass  # silently handled by on_close

    while running:
        try:
            ws_app = websocket.WebSocketApp(
                WS_URL,
                on_open=on_open,
                on_close=on_close,
                on_error=on_error
            )
            ws_app.run_forever(ping_interval=30, ping_timeout=10)
        except Exception:
            pass
        if running:
            time.sleep(10)  # wait before reconnecting


# ══════════════════════════════════════════════════════════════════════════════
#  WINDOW TRACKING — called every 2 seconds
# ══════════════════════════════════════════════════════════════════════════════

def track_active_window():
    """
    Called every 2 seconds by scheduler.
    - Accumulates time per app
    - Detects window switches and records history
    - Pushes window_change event via WebSocket instantly
    """
    global app_usage, current_window, window_history, _win_start_time

    window = get_active_window()
    idle   = get_idle_seconds()

    # Only track if user is active (not idle for > 60s)
    if idle < 60 and window:
        app_usage[window] = app_usage.get(window, 0) + TRACK_INTERVAL

        # Detect window change
        if window != current_window:
            now = datetime.now()

            # Record the previous window's session
            if current_window and _win_start_time:
                duration = int((now - _win_start_time).total_seconds())
                window_history.append({
                    "window":        current_window,
                    "start":         _win_start_time.strftime("%H:%M:%S"),
                    "end":           now.strftime("%H:%M:%S"),
                    "duration_secs": duration
                })
                # Keep last 100 entries in memory
                if len(window_history) > 100:
                    window_history.pop(0)

            print(f"[{now.strftime('%H:%M:%S')}] {current_window or 'start'} -> {window}")

            current_window  = window
            _win_start_time = now

            # Push to server instantly via WebSocket
            push_ws("window_change", {
                "user":   EMPLOYEE_NAME,
                "window": window,
                "time":   now.strftime("%H:%M:%S")
            })


# ══════════════════════════════════════════════════════════════════════════════
#  HTTP HEARTBEAT — syncs full session data to DB every 60s
# ══════════════════════════════════════════════════════════════════════════════

def send_heartbeat(logout_time=None):
    """
    POST current session data to FastAPI /activity endpoint.
    Called every 60s normally, and once on shutdown with logout_time set.
    """
    now      = datetime.now()
    idle     = get_idle_seconds()
    status   = "LOGOUT" if logout_time else ("IDLE" if idle > 300 else "ACTIVE")

    # Top 10 apps by time spent
    top_apps = dict(
        sorted(app_usage.items(), key=lambda x: x[1], reverse=True)[:10]
    )

    payload = {
        "user":           EMPLOYEE_NAME,
        "status":         status,
        "login_time":     session_start.strftime("%H:%M:%S") if session_start else now.strftime("%H:%M:%S"),
        "logout_time":    logout_time if logout_time else now.strftime("%H:%M:%S"),
        "current_time":   now.strftime("%H:%M:%S"),
        "date":           now.strftime("%Y-%m-%d"),
        "window":         current_window or "None",
        "apps":           top_apps,
        "window_history": window_history[-10:],
        "idle_seconds":   int(idle),
        "alerts":         []
    }

    try:
        resp = requests.post(f"{SERVER_URL}/activity", json=payload, timeout=10)
        if resp.status_code == 200:
            tag = "LOGOUT" if logout_time else "SYNC"
            print(f"[{now.strftime('%H:%M:%S')}] [{tag}] status={status} | window={current_window or 'None'}")
        else:
            print(f"[WARN] Server returned {resp.status_code}")
    except requests.exceptions.ConnectionError:
        print(f"[ERROR] Cannot reach server at {SERVER_URL}")
    except Exception as e:
        print(f"[ERROR] Heartbeat failed: {e}")


# ══════════════════════════════════════════════════════════════════════════════
#  SHUTDOWN DETECTION
# ══════════════════════════════════════════════════════════════════════════════

def on_shutdown(signum=None, frame=None):
    """
    Called when:
    - User presses Ctrl+C
    - SIGTERM received
    - Windows sends WM_QUERYENDSESSION (shutdown/logoff)
    Sends a final logout heartbeat before exiting.
    """
    global running
    running = False
    now = datetime.now()
    print(f"\n[{now.strftime('%H:%M:%S')}] Shutdown detected - sending final logout...")

    # Push logout event via WebSocket
    push_ws("logout", {
        "user": EMPLOYEE_NAME,
        "time": now.strftime("%H:%M:%S")
    })

    # Send final HTTP heartbeat with logout_time
    send_heartbeat(logout_time=now.strftime("%H:%M:%S"))
    sys.exit(0)


def register_shutdown_handler():
    """Register for Ctrl+C, SIGTERM, and Windows shutdown/logoff messages."""
    signal.signal(signal.SIGTERM, on_shutdown)
    signal.signal(signal.SIGINT,  on_shutdown)

    if not WINDOWS_OK:
        return

    # Register a hidden window to receive WM_QUERYENDSESSION
    try:
        def wnd_proc(hwnd, msg, wparam, lparam):
            if msg in (win32con.WM_QUERYENDSESSION, win32con.WM_ENDSESSION):
                on_shutdown()
            return win32gui.DefWindowProc(hwnd, msg, wparam, lparam)

        wc                = win32gui.WNDCLASS()
        wc.lpfnWndProc    = wnd_proc
        wc.lpszClassName  = "MonitorShutdownWatcher"
        wc.hInstance      = win32api.GetModuleHandle(None)
        win32gui.RegisterClass(wc)
        win32gui.CreateWindow(
            wc.lpszClassName, "ShutdownWatcher",
            0, 0, 0, 0, 0, 0, 0, wc.hInstance, None
        )

        # Message pump thread (processes Windows messages)
        def msg_loop():
            while running:
                try:
                    win32gui.PumpWaitingMessages()
                    time.sleep(0.5)
                except Exception:
                    break

        threading.Thread(target=msg_loop, daemon=True).start()
        print("[Monitor] Shutdown watcher active [ok]")
    except Exception as e:
        print(f"[WARN] Shutdown watcher could not start: {e}")


# ══════════════════════════════════════════════════════════════════════════════
#  MAIN
# ══════════════════════════════════════════════════════════════════════════════

def main():
    global session_start

    # Get real Windows login time
    session_start = get_windows_login_time()

    print("=" * 55)
    print(f"  Employee    : {EMPLOYEE_NAME}")
    print(f"  Login time  : {session_start.strftime('%H:%M:%S')}  ({session_start.strftime('%d %b %Y')})")
    print(f"  Server      : {SERVER_URL}")
    print(f"  Real-time   : {'WebSocket [ok]' if WS_OK else 'HTTP only (install websocket-client)'}")
    print(f"  Office hrs  : {OFFICE_START_HOUR}:00 - {OFFICE_END_HOUR}:00")
    print("=" * 55)

    # Register shutdown/logoff handler
    register_shutdown_handler()

    # Start WebSocket connection thread
    if WS_OK:
        threading.Thread(target=ws_connect_loop, daemon=True).start()
        time.sleep(1)  # give WS a moment to connect before first heartbeat

    # Schedule tasks
    schedule.every(TRACK_INTERVAL).seconds.do(track_active_window)
    schedule.every(SEND_INTERVAL).seconds.do(send_heartbeat)

    # Send first heartbeat immediately on startup
    send_heartbeat()

    # Main loop
    while running:
        schedule.run_pending()
        time.sleep(0.5)


if __name__ == "__main__":
    main()
