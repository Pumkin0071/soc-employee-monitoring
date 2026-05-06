# SOC-Based Employee Activity Monitoring System

A real-time endpoint monitoring system that simulates 
SOC workflows — built for insider threat detection and 
employee activity analysis.

## Architecture
- **Agent** (Python) → runs on employee Windows machines
- **Server** (FastAPI) → WebSocket hub + REST API
- **Extension** (Chrome) → tracks browser activity
- **Dashboard** (Next.js) → real-time SOC-style interface

## Features
- ✅ Real Windows session login time detection
- ✅ Active window tracking every 2 seconds
- ✅ Idle time detection
- ✅ Real-time WebSocket push to dashboard
- ✅ Browser history tracking via Chrome extension
- ✅ Suspicious domain detection
- ✅ Shutdown/logoff detection with final logout sync
- ✅ PostgreSQL or SQLite database support
- 🚧 Alert notification system (in progress)

## Tech Stack
Python · FastAPI · WebSockets · SQLAlchemy · 
Next.js · PostgreSQL · Chrome Extensions API

## How to Run

### Backend
pip install -r requirements.txt
uvicorn server:app --host 0.0.0.0 --port 8000 --reload

### Agent (on Windows machine)
pip install -r requirements.txt
python agent.py

### Chrome Extension
1. Open Chrome → chrome://extensions
2. Enable Developer Mode
3. Click Load Unpacked → select /extension folder

### Dashboard
cd dashboard
npm install
npm run dev

## Status
🚧 Work in Progress — core monitoring pipeline complete