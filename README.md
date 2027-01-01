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

## Testing

There are two test suites, one for each side of the ratings system, plus a shared file that keeps them in agreement. Neither needs the server running.

```bash
npm install          # once: installs jsdom for the frontend tests
npm run setup        # once: creates .venv with Flask for the backend tests
npm test             # runs both suites (backend first, then frontend)
```

A passing run ends with `Ran 24 tests … OK` from the backend and `ℹ pass 20  ℹ fail 0` from the frontend.

| Command | Runs |
|---|---|
| `npm run test:backend` | Backend suite only |
| `npm run test:frontend` | Frontend suite only |
| `.venv/bin/python -m unittest discover -s backend -k test_health` | Backend tests whose name contains `test_health` |
| `node --test --test-name-pattern="409" tests/frontend/` | Frontend tests whose name matches `409` |

Backend tests must be run through `discover -s backend` (as above), because `test_app.py` imports `app` as a top-level module. Frontend tests need Node 22.22+, 24.15+ or 26+ (jsdom's requirement).

### Backend suite (`backend/test_app.py`)

Python `unittest` with Flask's test client. Each test gets a fresh SQLite database in a temporary folder, and each `test_client()` has its own cookie jar, so it acts as a separate anonymous listener.

| Test class | What it checks |
|---|---|
| `RatingsTest` | The API end to end: a new song starts at 0/0 and sets the listener cookie; a listener can rate a song once (a second try gets `409`); totals add up across listeners; matching ignores case and spacing; one listener can rate different songs; bad input gets `400`; a forged cookie is replaced; a returning listener keeps their cookie; the cookie is `HttpOnly` and `SameSite=Lax`; a `409` reply includes the listener's earlier vote and current totals; `/api/health`; restarting on the same database keeps the data |
| `ContractTest` | The real API returns exactly the responses in the shared contract file (see below) |
| `SongFromTest` | How artist and title become a matching key: case and whitespace are ignored, `"A B" + "C"` and `"A" + "B C"` stay distinct, blank or missing fields are rejected, the 500-character limit, numbers are accepted as text |
| `SchemaTest` | The database itself enforces the rules, without going through Flask: votes must be +1 or −1, one vote per listener per song, song keys are unique, a vote must point to an existing song, and deleting a song deletes its votes |

### Frontend suite (`tests/frontend/`)

Node's built-in test runner (`node:test`) with [jsdom](https://github.com/jsdom/jsdom) providing a browser-like page. No real network requests are made: every test supplies a fake `fetch`.

**`ratings.test.js`** tests the rating widget in `public/ratings.js` against the real `public/index.html` markup.

| Group | What it checks |
|---|---|
| `ratingView` | The display rules on their own: dashes and disabled buttons when totals are unknown; counts and enabled buttons before voting; your vote pressed, buttons locked and "Thanks for rating!" after voting; an explicit message overrides the default |
| `ratings widget` | Starting state; loading totals, including a song you already rated; "Ratings unavailable" when the server or network fails; a successful vote (`201`); "already rated" (`409`); save failures (`400`, `500`, network) reload the totals, say the vote wasn't saved and let you try again; a double click sends only one vote; a late reply for the previous track is ignored (for both loading and voting); the 10-second poll landing mid-save doesn't re-enable the buttons; a new track resets the widget |

**`app.test.js`** starts the whole `public/app.js` with fake station metadata and checks the wiring: on load, now-playing info triggers a ratings request for that song; each 10-second poll refreshes the totals; switching station resets the widget and loads ratings for the new station's song. It replaces `window`, `document`, `localStorage` and `fetch` with test versions and fakes `setInterval`. Node runs each test file in its own process, so these replacements don't affect the other tests.

**`helpers.js`** provides the shared tools:

| Helper | Purpose |
|---|---|
| `loadPage()` | Parses the real `index.html` into a jsdom page (its scripts don't run) |
| `fakeFetch(handler)` | A `fetch` replacement. `handler(url, init)` returns a contract entry, a `Response` or a promise; throwing simulates a network error. Every call is recorded in `.calls` |
| `deferred()` | A promise you resolve later, to hold a request open and test what happens meanwhile |
| `flush()` | Waits for pending promise callbacks, so the page has updated before you check it |
| `API` | The parsed contract file |

### Shared contract (`tests/fixtures/ratings_api.json`)

Example responses for each API case: a song not yet rated, a vote accepted, a song already rated, a repeat vote and invalid requests. The backend's `ContractTest` checks the real API returns exactly these, and the frontend tests use the same entries as their fake server replies. If the response format changes on only one side, a test fails.

To change an API response, update this file first, then fix whichever suite fails.

### Adding a test

- **Backend:** add a `test_…` method to the matching class in `backend/test_app.py`. In `RatingsTest`, use `self.listener()` for a new listener and `self.rate(client, "up")` to vote.
- **Frontend widget:** add a `test(...)` to `tests/frontend/ratings.test.js`. `setup(handler)` returns the page, the fake `fetch`, the widget and a `ui()` snapshot:

  ```js
  test('shows totals from the server', async () => {
    const { ratings, ui } = setup(() => API.get_rated);
    ratings.setSong(API.song);
    await ratings.load();
    assert.equal(ui().up, '1');
  });
  ```

### Not covered

- Audio playback and HLS streams (jsdom can't play audio). Check these by hand in a browser.
- Hiding the rating section for a station with no now-playing info, because no current station lacks it.
- Real browser runs. There are no end-to-end tests (for example with Playwright).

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
- The layout and style guide in `design/` are based on the "Radio DhunWave" design assets.
- Built with help from [Claude Code](https://claude.com/claude-code).
