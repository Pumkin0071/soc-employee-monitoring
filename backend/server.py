"""
Employee Monitor - FastAPI Backend v3
======================================
- WebSocket hub: receives from agents, broadcasts to dashboards
- HTTP REST endpoints for all data
- PostgreSQL via SQLAlchemy
- Real-time event log in DB

Install:
    pip install fastapi uvicorn sqlalchemy psycopg2-binary python-dotenv websockets

Run:
    uvicorn server:app --host 0.0.0.0 --port 8000 --reload
"""

from fastapi import FastAPI, Depends, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import create_engine, Column, String, Integer, DateTime, JSON, Date, Text
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker, Session
from pydantic import BaseModel
from datetime import datetime, date, timedelta
from typing import Optional, Dict, List
from collections import defaultdict
import os
import json
from dotenv import load_dotenv

load_dotenv()

# ── DATABASE ──────────────────────────────────────────────────────────────────
DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./employee_monitor.db")

engine_kwargs = {}
if DATABASE_URL.startswith("sqlite"):
    engine_kwargs["connect_args"] = {"check_same_thread": False}

engine       = create_engine(DATABASE_URL, **engine_kwargs)
SessionLocal = sessionmaker(bind=engine)
Base         = declarative_base()


# ── MODELS ────────────────────────────────────────────────────────────────────

class ActivityLog(Base):
    """One row per employee per day — updated on every heartbeat."""
    __tablename__ = "activity_logs"
    id             = Column(Integer, primary_key=True, index=True)
    user           = Column(String, index=True)
    date           = Column(Date,   index=True)
    status         = Column(String)                    # ACTIVE / IDLE / LOGOUT
    login_time     = Column(String)                    # real Windows logon time
    logout_time    = Column(String)                    # last seen / shutdown time
    window         = Column(String)                    # current active window
    apps           = Column(JSON)                      # {"Chrome": 360, ...} seconds
    window_history = Column(JSON,    default=[])       # list of window switch events
    idle_seconds   = Column(Integer, default=0)
    alerts         = Column(JSON,    default=[])
    updated_at     = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class SiteVisit(Base):
    """One row per website visit — populated by Chrome extension."""
    __tablename__ = "site_visits"
    id         = Column(Integer, primary_key=True, index=True)
    user       = Column(String, index=True)
    domain     = Column(String)
    url        = Column(Text)
    visited_at = Column(DateTime, default=datetime.utcnow, index=True)


class RealtimeEvent(Base):
    """Log of all real-time WebSocket events (window changes, logins, etc.)."""
    __tablename__ = "realtime_events"
    id         = Column(Integer, primary_key=True, index=True)
    user       = Column(String, index=True)
    event_type = Column(String)                        # window_change, register, logout
    data       = Column(JSON)
    created_at = Column(DateTime, default=datetime.utcnow, index=True)


Base.metadata.create_all(bind=engine)


# ── PYDANTIC SCHEMAS ──────────────────────────────────────────────────────────

class ActivityPayload(BaseModel):
    user:           str
    status:         str
    login_time:     str
    logout_time:    str
    current_time:   str
    date:           str
    window:         str
    apps:           Dict[str, int]
    window_history: List[Dict]  = []
    idle_seconds:   int
    alerts:         List[str]   = []


class SitePayload(BaseModel):
    user:      str
    domain:    str
    url:       str
    timestamp: str


# ── WEBSOCKET CONNECTION MANAGER ──────────────────────────────────────────────

class WSManager:
    """
    Manages two types of WebSocket connections:
    - agents:     employee laptops (push events to server)
    - dashboards: admin browser tabs (receive broadcast events)
    """
    def __init__(self):
        self.agents:     Dict[str, WebSocket] = {}   # username → ws
        self.dashboards: List[WebSocket]      = []   # list of admin connections

    def get_online(self) -> List[str]:
        return list(self.agents.keys())

    async def broadcast(self, message: dict):
        """Send a message to all connected dashboard viewers."""
        dead = []
        for ws in self.dashboards:
            try:
                await ws.send_json(message)
            except Exception:
                dead.append(ws)
        for ws in dead:
            if ws in self.dashboards:
                self.dashboards.remove(ws)


mgr = WSManager()


# ── APP SETUP ─────────────────────────────────────────────────────────────────

app = FastAPI(title="Employee Monitor API v3")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# ══════════════════════════════════════════════════════════════════════════════
#  WEBSOCKET ENDPOINTS
# ══════════════════════════════════════════════════════════════════════════════

@app.websocket("/ws")
async def ws_agent(ws: WebSocket):
    """
    Agent connects here.
    First message must be: {"type": "register", "user": "...", "login": "..."}
    Subsequent messages are events forwarded to all dashboards.
    """
    user = "unknown"
    try:
        await ws.accept()

        # First message = registration
        raw  = await ws.receive_text()
        data = json.loads(raw)

        if data.get("type") == "register":
            user = data.get("user", "unknown")
            mgr.agents[user] = ws
            print(f"[WS] Agent online: {user} (login: {data.get('login', '?')})")

            # Notify all dashboards
            await mgr.broadcast({
                "type":  "agent_online",
                "user":  user,
                "login": data.get("login", "?"),
                "time":  datetime.now().strftime("%H:%M:%S")
            })

            # Save to DB
            db = SessionLocal()
            try:
                db.add(RealtimeEvent(
                    user=user, event_type="register",
                    data=data, created_at=datetime.now()
                ))
                db.commit()
            finally:
                db.close()

        # Listen for subsequent events
        while True:
            raw  = await ws.receive_text()
            data = json.loads(raw)
            event_type = data.get("type", "unknown")

            # Save every event to DB
            db = SessionLocal()
            try:
                db.add(RealtimeEvent(
                    user=user, event_type=event_type,
                    data=data, created_at=datetime.now()
                ))
                db.commit()
            finally:
                db.close()

            # Broadcast to all dashboards immediately
            await mgr.broadcast({
                **data,
                "user":        user,
                "server_time": datetime.now().strftime("%H:%M:%S")
            })

    except WebSocketDisconnect:
        mgr.agents.pop(user, None)
        print(f"[WS] Agent offline: {user}")
        await mgr.broadcast({
            "type": "agent_offline",
            "user": user,
            "time": datetime.now().strftime("%H:%M:%S")
        })
    except Exception as e:
        mgr.agents.pop(user, None)
        print(f"[WS Error] {user}: {e}")


@app.websocket("/ws/dashboard")
async def ws_dashboard(ws: WebSocket):
    """
    Admin dashboard connects here to receive live broadcast events.
    Immediately sends current online user list on connection.
    """
    await ws.accept()
    mgr.dashboards.append(ws)
    print(f"[WS] Dashboard connected ({len(mgr.dashboards)} viewers)")

    try:
        # Send current state immediately on connect
        await ws.send_json({
            "type":  "online_users",
            "users": mgr.get_online(),
            "time":  datetime.now().strftime("%H:%M:%S")
        })

        # Keep connection alive — wait for pings from client
        while True:
            await ws.receive_text()

    except WebSocketDisconnect:
        if ws in mgr.dashboards:
            mgr.dashboards.remove(ws)
        print(f"[WS] Dashboard disconnected ({len(mgr.dashboards)} remaining)")


# ══════════════════════════════════════════════════════════════════════════════
#  REST ENDPOINTS
# ══════════════════════════════════════════════════════════════════════════════

@app.get("/")
def root():
    return {
        "status":        "ok",
        "service":       "Employee Monitor v3",
        "online_agents": mgr.get_online(),
        "time":          datetime.now().strftime("%H:%M:%S")
    }


@app.get("/online")
def online():
    """Returns which employees are currently connected via WebSocket."""
    return {
        "online": mgr.get_online(),
        "count":  len(mgr.get_online()),
        "time":   datetime.now().strftime("%H:%M:%S")
    }


@app.post("/activity")
def activity(payload: ActivityPayload, db: Session = Depends(get_db)):
    """
    Receives heartbeat from agent every 60 seconds.
    Upserts today's record — creates new or updates existing.
    """
    today  = date.fromisoformat(payload.date)
    record = db.query(ActivityLog).filter(
        ActivityLog.user == payload.user,
        ActivityLog.date == today
    ).first()

    if record:
        # Update existing record
        record.status      = payload.status
        record.logout_time = payload.logout_time
        record.window      = payload.window
        record.idle_seconds = payload.idle_seconds
        record.alerts      = payload.alerts

        # Agent payload app totals are already cumulative for the day.
        # Keep the latest/highest total per app instead of summing again.
        merged = dict(record.apps or {})
        for app_name, secs in payload.apps.items():
            merged[app_name] = max(int(merged.get(app_name, 0) or 0), int(secs or 0))
        record.apps = merged

        # Append new window history entries
        wh = list(record.window_history or [])
        wh.extend(payload.window_history)
        record.window_history = wh[-100:]  # keep last 100 switches
    else:
        # First heartbeat of the day — create new record
        record = ActivityLog(
            user           = payload.user,
            date           = today,
            status         = payload.status,
            login_time     = payload.login_time,
            logout_time    = payload.logout_time,
            window         = payload.window,
            apps           = payload.apps,
            window_history = payload.window_history,
            idle_seconds   = payload.idle_seconds,
            alerts         = payload.alerts
        )
        db.add(record)

    db.commit()
    return {"message": "ok", "status": payload.status}


@app.post("/site-visit")
def site_visit(payload: SitePayload, db: Session = Depends(get_db)):
    """Receives a browser visit from the Chrome extension."""
    db.add(SiteVisit(
        user       = payload.user,
        domain     = payload.domain,
        url        = payload.url,
        visited_at = datetime.fromisoformat(payload.timestamp.replace("Z", "+00:00"))
    ))
    db.commit()
    return {"message": "ok"}


@app.get("/logs")
def logs(target_date: Optional[str] = None, db: Session = Depends(get_db)):
    """
    Returns all employee activity for a given date.
    Includes screen time calculation, top sites, online status.
    """
    day     = date.fromisoformat(target_date) if target_date else date.today()
    records = db.query(ActivityLog).filter(ActivityLog.date == day).all()
    result  = []

    for r in records:
        # Get top 3 sites for this user today
        site_rows = db.query(SiteVisit).filter(
            SiteVisit.user == r.user,
            SiteVisit.visited_at >= datetime.combine(day, datetime.min.time()),
            SiteVisit.visited_at <  datetime.combine(day + timedelta(days=1), datetime.min.time())
        ).all()
        site_counts = defaultdict(int)
        for s in site_rows:
            site_counts[s.domain] += 1
        top_sites = [s[0] for s in sorted(
            site_counts.items(), key=lambda x: x[1], reverse=True
        )[:3]]

        # Calculate screen time from login → logout minus idle
        try:
            l  = datetime.strptime(r.login_time,  "%H:%M:%S")
            o  = datetime.strptime(r.logout_time, "%H:%M:%S")
            am = max(0, int((o - l).seconds / 60) - r.idle_seconds // 60)
            screen_time = f"{am // 60}h {am % 60}m"
        except Exception:
            screen_time = "—"

        result.append({
            "user":           r.user,
            "status":         r.status,
            "online":         r.user in mgr.get_online(),
            "login_time":     r.login_time,
            "logout_time":    r.logout_time,
            "screen_time":    screen_time,
            "window":         r.window,
            "apps":           r.apps,
            "window_history": r.window_history or [],
            "top_sites":      top_sites,
            "idle_seconds":   r.idle_seconds,
            "alerts":         r.alerts,
            "date":           str(r.date)
        })

    return result


@app.get("/realtime-events")
def realtime_events(
    user:  Optional[str] = None,
    limit: int = 50,
    db:    Session = Depends(get_db)
):
    """Latest real-time events — window changes, logins, logouts."""
    q = db.query(RealtimeEvent)
    if user:
        q = q.filter(RealtimeEvent.user == user)
    rows = q.order_by(RealtimeEvent.created_at.desc()).limit(limit).all()
    return [
        {
            "user":  e.user,
            "type":  e.event_type,
            "data":  e.data,
            "time":  e.created_at.strftime("%H:%M:%S"),
            "date":  e.created_at.strftime("%Y-%m-%d")
        }
        for e in rows
    ]


@app.get("/window-history/{username}")
def window_history(
    username:    str,
    target_date: Optional[str] = None,
    db:          Session = Depends(get_db)
):
    """Full window switch timeline for one employee on a given day."""
    day = date.fromisoformat(target_date) if target_date else date.today()
    r   = db.query(ActivityLog).filter(
        ActivityLog.user == username,
        ActivityLog.date == day
    ).first()
    return r.window_history or [] if r else []


@app.get("/browser-history/{username}")
def browser_history(
    username:    str,
    target_date: Optional[str] = None,
    db:          Session = Depends(get_db)
):
    """Full browser history for one employee on a given day."""
    day    = date.fromisoformat(target_date) if target_date else date.today()
    visits = db.query(SiteVisit).filter(
        SiteVisit.user == username,
        SiteVisit.visited_at >= datetime.combine(day, datetime.min.time()),
        SiteVisit.visited_at <  datetime.combine(day + timedelta(days=1), datetime.min.time())
    ).order_by(SiteVisit.visited_at.asc()).all()
    return [
        {"domain": v.domain, "url": v.url, "visited_at": str(v.visited_at)}
        for v in visits
    ]


@app.get("/report/{username}")
def report(username: str, days: int = 7, db: Session = Depends(get_db)):
    """Weekly activity summary for one employee."""
    since   = date.today() - timedelta(days=days)
    records = db.query(ActivityLog).filter(
        ActivityLog.user == username,
        ActivityLog.date >= since
    ).order_by(ActivityLog.date.desc()).all()
    return [
        {
            "date":         str(r.date),
            "login_time":   r.login_time,
            "logout_time":  r.logout_time,
            "status":       r.status,
            "apps":         r.apps,
            "idle_seconds": r.idle_seconds
        }
        for r in records
    ]


@app.get("/top-sites")
def top_sites(target_date: Optional[str] = None, db: Session = Depends(get_db)):
    """Top domains visited across all employees for a given day."""
    day    = date.fromisoformat(target_date) if target_date else date.today()
    visits = db.query(SiteVisit).filter(
        SiteVisit.visited_at >= datetime.combine(day, datetime.min.time()),
        SiteVisit.visited_at <  datetime.combine(day + timedelta(days=1), datetime.min.time())
    ).all()
    counts = defaultdict(int)
    for v in visits:
        counts[v.domain] += 1
    return [
        {"domain": d, "visits": c}
        for d, c in sorted(counts.items(), key=lambda x: x[1], reverse=True)[:20]
    ]
