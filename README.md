<p align="center">
  <img src="public/assets/dhunwave-logo.png" alt="Radio DhunWave logo" width="160">
</p>

<h1 align="center">Radio DhunWave</h1>

<p align="center">
  A web radio player for live English and Hindi stations, with now-playing details, album art and listener ratings.
</p>

---

## Features

- **Two live stations, one player.** Switch between English and Hindi at any time, even mid-song; playback continues on the new station.
  - **English:** lossless **FLAC over HLS** (48 kHz), locked to the lossless variant wherever the browser supports it.
  - **Hindi:** a direct **AAC 64 kbps** Shoutcast stream (Bollywood hits).
- **Now playing.** Artist, title, album and album art, refreshed every 10 seconds, plus the last five tracks.
- **Thumbs up / thumbs down ratings.** Totals from all listeners are shown for the current song. Each listener can rate a song **once**, and the database enforces it.
- **Listener-friendly player.** Play/pause that always rejoins the live broadcast, a listening timer, volume and mute (remembered between visits), automatic reconnects, and lock-screen / media-key controls through the Media Session API.
- **Responsive layout** that follows the brand style guide in [`design/`](design/).

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | Plain HTML, CSS and JavaScript (no build step), [hls.js](https://github.com/video-dev/hls.js) for HLS playback |
| Dev web server | [Express](https://expressjs.com/) (Node.js): serves the site and proxies `/api` to the backend |
| Backend API | [Flask](https://flask.palletsprojects.com/) (Python) |
| Database | SQLite |

## Getting started

### Prerequisites

- **Node.js 20.11+** to run the site; **22.22+, 24.15+ or 26+** to run the frontend tests (jsdom's requirement). Developed on Node 26.
- **Python 3.9+** with `venv` (developed on Python 3.14)
- Optional: the `sqlite3` command-line tool, for `npm run db`

The setup script uses `.venv/bin/…` paths, so it targets macOS and Linux. On Windows, use WSL.

### Install and run

```bash
git clone https://github.com/SwapnilHarsh/radio-suno.git
cd radio-suno
npm install        # Express (and jsdom, for the frontend tests)
npm run setup      # creates .venv and installs Flask
npm start          # http://localhost:3000
```

`npm start` launches Express **and** the Flask backend together, so this one command starts everything. Press `Ctrl+C` to stop both.

## Scripts

| Command | What it does |
|---|---|
| `npm start` | Starts the site on http://localhost:3000 plus the Flask API on port 5050 |
| `npm run dev` | Same as `start`, but restarts when `server.js` changes |
| `npm test` | Runs the backend and frontend test suites |
| `npm run test:backend` | Backend tests only (Python `unittest`) |
| `npm run test:frontend` | Frontend tests only (Node's test runner + jsdom) |
| `npm run setup` | Creates the Python virtual environment and installs dependencies |
| `npm run db` | Opens the SQLite database (`data/radio.db`) in the `sqlite3` shell |

### Tests

- **Backend** (`backend/test_app.py`): the ratings API, song matching, the listener cookie, and the database rules (one vote per listener per song, votes are +1 or −1).
- **Frontend** (`tests/frontend/`): the rating widget runs against the real page markup with a fake server. This covers voting, "already rated", errors, double clicks and track changes mid-request. Another test starts the whole `app.js` and checks that now-playing updates drive the ratings.
- **Shared contract** (`tests/fixtures/ratings_api.json`): example API responses. The backend tests check that the real API returns exactly these, and the frontend tests use them as their fake server replies, so a response-format change on one side fails a test.

Run one test by name: `node --test --test-name-pattern="409" tests/frontend/`, or `.venv/bin/python -m unittest discover -s backend -k test_health`.

### Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Express (website) port |
| `BACKEND_PORT` | `5050` | Flask API port |
| `DB_PATH` | `data/radio.db` | SQLite database file |

## How it works

```
Browser ──► Express :3000 ──► static files (public/)
                │
                └── /api/* ──► Flask :5050 ──► SQLite (data/radio.db)

Browser ──► station streams and now-playing APIs (fetched directly)
```

- **Streams and track info** are loaded by the browser straight from each station's servers. Stations are configured in the `STATIONS` object in [`public/app.js`](public/app.js); each one has a stream type (`hls` or `progressive`), a stream URL, and an optional now-playing URL with a `parse` function. Adding a station only takes a few lines there.
- **Ratings** go through our own backend. Listeners are anonymous: on first visit Flask sets an `rc_listener` cookie containing a random ID, and a `UNIQUE (song_id, listener_id)` constraint allows one rating per listener per song. Songs are matched by artist and title, ignoring case and extra spaces.

### API

| Method | Endpoint | Body / query | Response |
|---|---|---|---|
| `GET` | `/api/ratings` | `?artist=…&title=…` | `{ "up": 3, "down": 1, "mine": "up" \| "down" \| null }` |
| `POST` | `/api/ratings` | `{ "artist", "title", "rating": "up" \| "down" }` | `201` with totals, or `409` if this listener already rated the song |
| `GET` | `/api/health` | | `{ "ok": true, "backend": "flask", "sqlite": "…" }` |

## Project structure

```
server.js              Express dev server: serves public/, starts Flask, proxies /api
backend/
  app.py               Flask API: listener cookie and ratings endpoints
  schema.sql           SQLite schema (songs, ratings), applied on every start
  test_app.py          Backend tests
public/
  index.html           Page markup
  app.js               Stations, playback, now-playing updates (entry module)
  ratings.js           Thumbs up/down widget
  styles.css           Styles (brand colours as CSS variables)
  assets/              Logo
tests/
  fixtures/            API contract shared by backend and frontend tests
  frontend/            Frontend tests (node:test + jsdom)
design/                Style guide, layout mockup and brand assets
data/                  SQLite database, created at runtime (git-ignored)
```

## Known limitations

- **One vote per browser, not per person.** Without accounts, a listener who clears cookies or switches browsers can vote again.
- **Votes can't be changed** once cast.
- **Ratings aren't checked against what's on air.** The API accepts any artist and title.
- **Development setup only.** Flask runs on its built-in development server; use a production WSGI server (e.g. Gunicorn) behind a proper web server before deploying.

## Credits

- Streams and now-playing data come from third-party stations; this project isn't affiliated with them.
- The layout and style guide in `design/` are based on the "Radio Calico" design assets.
- Built with help from [Claude Code](https://claude.com/claude-code).
