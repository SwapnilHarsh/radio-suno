"""Vercel entrypoint: exposes the Flask app as a module-level `app`.

Vercel's Flask runtime looks for `app` in api/index.py. The real app is built by
backend/app.py's create_app() factory; this file only wires it up for serverless.
Static files in public/ are served by Vercel's CDN, not by Flask.
"""
import os
import sys
from pathlib import Path

from flask import send_from_directory

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))

from app import create_app  # noqa: E402  (backend/app.py)

# The deployment filesystem is read-only except /tmp. Note: /tmp is per-instance and
# wiped on cold starts, so ratings stored there do not persist. Set DB_PATH (or move to a
# hosted database) for real persistence.
if os.environ.get("VERCEL") and not os.environ.get("DB_PATH"):
    os.environ["DB_PATH"] = "/tmp/radio.db"

app = create_app()


@app.get("/")
def index():
    # Fallback in case "/" reaches the function instead of the CDN's public/index.html.
    return send_from_directory(ROOT / "public", "index.html")
