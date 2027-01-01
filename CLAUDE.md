# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

- Our default webserver for development and testing purpose is express.js. You can start it using `npm start`.
- For the backend, we are using SQLite (database) and Flask (Python backend framework).

## Commands
- First-time setup: `npm run setup` (creates `.venv` and installs `requirements.txt`). Without `.venv`, `npm start` still serves the site but every `/api` call returns 502.
- Run: `npm start` (http://localhost:3000); `npm run dev` restarts on `server.js` changes only (not on `backend/` changes).
- Tests: `npm test` runs both suites; `npm run test:backend` / `npm run test:frontend` run one.
- Single backend test: `.venv/bin/python -m unittest discover -s backend -k test_rate_once_then_rejected` (tests import `app` as a top-level module, so run them via `discover -s backend`, not from the repo root by dotted path).
- Single frontend test: `node --test --test-name-pattern="409" tests/frontend/`. Frontend tests use Node's built-in runner plus jsdom (the only dev dependency); run `npm install` first.
- Database shell: `npm run db` (`data/radio.db`). `data/app.db` is not used by the backend.
- Ports are configurable via `PORT` (Express, default 3000) and `BACKEND_PORT` (Flask, default 5050); `DB_PATH` overrides the database file.

## How it fits together
- `server.js` (Express) serves `public/` and starts the Flask backend (`backend/app.py`) as a child process, proxying `/api/*` to it with method, body and headers (including cookies) passed through. The browser only ever talks to :3000.
- `backend/app.py` uses an app factory, `create_app(db_path)`. On every start it applies `backend/schema.sql`, so the schema must stay idempotent (`CREATE ... IF NOT EXISTS`); there is no migration system. Tests create a fresh app per test against a temp DB, and each Flask `test_client()` is a separate listener (its own cookie jar).
- Listeners are anonymous: Flask assigns an `rc_listener` cookie (UUID). Song ratings are limited to one per listener per song by a UNIQUE constraint; a repeat rating returns 409 along with the current totals. Ratings cannot be changed.
- Songs are identified by `song_key`, a normalized (case-folded, whitespace-collapsed) `artist\ntitle`, so the same song matches across slight metadata differences. Songs are created lazily on first rating.
- Vercel deploys don't use `server.js`: `api/index.py` exposes `app = create_app()` as the Flask entrypoint, and Vercel's CDN serves `public/`. There the DB defaults to `/tmp/radio.db`, which is per-instance and wiped on cold starts, so ratings don't persist (a deliberate demo setup; set `DB_PATH` or move to a hosted DB for real persistence).
- API: `GET /api/ratings?artist=&title=` and `POST /api/ratings {artist, title, rating: "up"|"down"}` both return `{up, down, mine}`; `GET /api/health`.

## Frontend
- `public/index.html` holds only markup; styles are in `public/styles.css` and JS in ES modules with no build step: `public/app.js` (entry, loaded with `type="module"` after the classic hls.js script, so `window.Hls` is available) imports `public/ratings.js`. hls.js is loaded from a CDN.
- Stations are defined in the `STATIONS` object: each has a stream `type` (`hls` or `progressive`), a stream `url`, and an optional now-playing `meta` URL with a `parse` function that normalizes the external JSON into `{artist, title, album, cover, history, ...}`. Stations without `meta` disable ratings and history.
- `ratings.js` owns the rating widget and has no page globals: `createRatings({ doc, fetch })` returns `{ setSong, load, rate }`. `app.js` calls `setSong()` when the track or station changes and `load()` on every poll. Replies for a previous song are dropped (identity check on the song object), and refreshes are ignored while a POST is in flight. Keep it injectable so the tests can drive it.
- Now-playing metadata comes straight from the external station endpoints (polled every 10 s), not from our backend; each poll also refreshes ratings for the current song.
- Playback prefers hls.js when the browser can decode FLAC-in-MP4 (to lock onto the lossless variant), falls back to native HLS (Safari/iOS), then to hls.js with AAC.

## Testing
- `tests/fixtures/ratings_api.json` is the ratings API contract: `backend/test_app.py` (`ContractTest`) asserts the real API returns exactly these responses, and the frontend tests use them as fake server replies. If you change a response shape, update the fixture and both sides.
- `tests/frontend/ratings.test.js` unit-tests `ratings.js` against the real `public/index.html` markup in jsdom with a fake fetch (see `tests/frontend/helpers.js`: `fakeFetch`, `deferred` for holding requests open to test races, `flush`).
- `tests/frontend/app.test.js` boots the real `app.js` in jsdom by setting `window`/`document`/`localStorage`/`fetch` globals and mocking `setInterval`. Node runs each test file in its own process, so those globals don't leak.
- Backend tests also check the SQLite constraints directly (`SchemaTest`), so the one-rating-per-listener rule holds even without the Flask code.

## Design
- `design/RadioDhunWave_Style_Guide.txt` is the brand/UI style guide (palette, Montserrat/Open Sans typography, button and audio-control specs, 8 px baseline). The page keeps its typography and component sizing, but the colors are now a vintage wooden-radio theme (walnut grain, ivory dial panel, brass trim, Bakelite player, amber accents) defined as CSS variables in `public/styles.css`; the wood grain and grille cloth are pure CSS gradients, no images.

### File Structure
```
server.js              # Express dev server: serves public/, spawns Flask, proxies /api/* to it
package.json           # npm scripts: start, dev, test (test:backend, test:frontend), db, setup
requirements.txt       # Python deps (Flask)
api/
  index.py             # Vercel entrypoint: module-level Flask `app` built from create_app()
backend/
  app.py               # Flask API: create_app() factory, listener cookie, ratings routes
  schema.sql           # SQLite schema (songs, ratings), applied on every backend start
  test_app.py          # unittest suite: API, contract, song-key validation, DB constraints
public/
  index.html           # Page markup only
  app.js               # Entry module: STATIONS config, playback, now-playing polling, station switching
  ratings.js           # Rating widget module (createRatings, ratingView); unit-tested
  styles.css           # All page styles; wooden-radio palette as CSS variables in :root
  assets/              # Logo used by the page
tests/
  fixtures/ratings_api.json  # API contract shared by backend and frontend tests
  frontend/                  # node:test + jsdom: ratings.test.js, app.test.js, helpers.js
design/
  RadioDhunWave_Style_Guide.txt    # Brand colors, typography, component specs
  RadioDhunWaveLayout.png          # Reference layout mockup
  stream_URL.txt                   # Lossless HLS stream URL
  *.png, *.zip                     # Logos and style assets
data/                  # Runtime SQLite files (gitignored); radio.db is the live DB
.venv/                 # Python virtualenv created by `npm run setup` (gitignored)
```