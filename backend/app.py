"""Radio DhunWave backend API (Flask + SQLite).

Runs on 127.0.0.1:BACKEND_PORT (default 5050). In development, Express (`npm start`)
starts this process and proxies /api/* to it, so the browser only talks to localhost:3000.
"""
import os
import re
import sqlite3
import uuid
from pathlib import Path

from flask import Flask, g, jsonify, request

ROOT = Path(__file__).resolve().parent.parent
SCHEMA = Path(__file__).resolve().parent / "schema.sql"
COOKIE = "rc_listener"
COOKIE_MAX_AGE = 2 * 365 * 24 * 3600
RATING_VALUES = {"up": 1, "down": -1}
RATING_NAMES = {1: "up", -1: "down"}
MAX_FIELD_LEN = 500


def _valid_uuid(value):
    try:
        return str(uuid.UUID(value)) == value
    except (ValueError, TypeError, AttributeError):
        return False


def _song_from(source):
    """Extract and validate {artist, title} from a dict; return (artist, title, key) or None."""
    artist = str(source.get("artist") or "").strip()
    title = str(source.get("title") or "").strip()
    if not artist or not title or len(artist) > MAX_FIELD_LEN or len(title) > MAX_FIELD_LEN:
        return None
    norm = lambda s: re.sub(r"\s+", " ", s).casefold()
    return artist, title, norm(artist) + "\n" + norm(title)


def create_app(db_path=None):
    app = Flask(__name__)
    app.config["DB_PATH"] = str(db_path or os.environ.get("DB_PATH") or ROOT / "data" / "radio.db")

    Path(app.config["DB_PATH"]).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(app.config["DB_PATH"])
    conn.execute("PRAGMA journal_mode = WAL")
    conn.executescript(SCHEMA.read_text())
    conn.close()

    def db():
        if "db" not in g:
            g.db = sqlite3.connect(app.config["DB_PATH"], timeout=5)
            g.db.row_factory = sqlite3.Row
            g.db.execute("PRAGMA foreign_keys = ON")
        return g.db

    @app.teardown_appcontext
    def close_db(_exc):
        conn = g.pop("db", None)
        if conn is not None:
            conn.close()

    # ---- Anonymous listener identity --------------------------------------
    @app.before_request
    def identify_listener():
        cookie = request.cookies.get(COOKIE)
        g.new_listener = not _valid_uuid(cookie)
        g.listener_id = str(uuid.uuid4()) if g.new_listener else cookie

    @app.after_request
    def set_listener_cookie(resp):
        if g.get("new_listener"):
            resp.set_cookie(COOKIE, g.listener_id, max_age=COOKIE_MAX_AGE,
                            httponly=True, samesite="Lax")
        return resp

    def summary(song_key):
        row = db().execute(
            """SELECT COALESCE(SUM(r.rating = 1), 0)  AS up,
                      COALESCE(SUM(r.rating = -1), 0) AS down,
                      MAX(CASE WHEN r.listener_id = ? THEN r.rating END) AS mine
                 FROM songs s LEFT JOIN ratings r ON r.song_id = s.id
                WHERE s.song_key = ?""",
            (g.listener_id, song_key),
        ).fetchone()
        return {"up": row["up"], "down": row["down"], "mine": RATING_NAMES.get(row["mine"])}

    # ---- Routes ------------------------------------------------------------
    @app.get("/api/health")
    def health():
        version = db().execute("SELECT sqlite_version()").fetchone()[0]
        return jsonify(ok=True, backend="flask", sqlite=version)

    @app.get("/api/ratings")
    def get_ratings():
        song = _song_from(request.args)
        if not song:
            return jsonify(error="artist and title are required"), 400
        return jsonify(summary(song[2]))

    @app.post("/api/ratings")
    def post_rating():
        data = request.get_json(silent=True) or {}
        song = _song_from(data)
        value = RATING_VALUES.get(data.get("rating"))
        if not song or value is None:
            return jsonify(error="artist, title and rating ('up' or 'down') are required"), 400

        artist, title, key = song
        conn = db()
        conn.execute(
            "INSERT INTO songs (song_key, artist, title) VALUES (?, ?, ?) "
            "ON CONFLICT (song_key) DO NOTHING",
            (key, artist, title),
        )
        try:
            conn.execute(
                "INSERT INTO ratings (song_id, listener_id, rating) "
                "SELECT id, ?, ? FROM songs WHERE song_key = ?",
                (g.listener_id, value, key),
            )
            conn.commit()
        except sqlite3.IntegrityError:          # UNIQUE (song_id, listener_id): already rated
            conn.rollback()
            return jsonify(error="You have already rated this song.", **summary(key)), 409
        return jsonify(summary(key)), 201

    return app


if __name__ == "__main__":
    port = int(os.environ.get("BACKEND_PORT", 5050))
    create_app().run(host="127.0.0.1", port=port)
