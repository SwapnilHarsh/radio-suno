// Unit tests for public/ratings.js. Run with: npm run test:frontend
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createRatings, ratingView, MESSAGES } from '../../public/ratings.js';
import { API, loadPage, fakeFetch, flush, deferred } from './helpers.js';

const SONG = API.song;
const OTHER = { artist: 'Sting', title: 'Fragile' };

// Build the widget on the real page markup with a fake fetch.
function setup(handler = () => API.get_unrated) {
  const doc = loadPage().window.document;
  const fetch = fakeFetch(handler);
  const ratings = createRatings({ doc, fetch });
  const [up, down] = doc.querySelectorAll('.rate-btn');
  const ui = () => ({
    up: doc.getElementById('upCount').textContent,
    down: doc.getElementById('downCount').textContent,
    msg: doc.getElementById('rateMsg').textContent,
    upPressed: up.getAttribute('aria-pressed'),
    downPressed: down.getAttribute('aria-pressed'),
    disabled: [up.disabled, down.disabled],
  });
  return { doc, fetch, ratings, up, down, ui };
}

const posts = fetch => fetch.calls.filter(c => c.method === 'POST');

describe('ratingView (pure)', () => {
  test('unknown totals: dashes, buttons disabled, no message', () => {
    assert.deepEqual(ratingView(null), {
      up: '–', down: '–', pressed: { up: false, down: false }, disabled: true, title: '', msg: '',
    });
  });

  test('not yet rated: counts shown, buttons enabled', () => {
    const v = ratingView(API.get_unrated.body);
    assert.equal(v.up, '0');
    assert.equal(v.disabled, false);
    assert.equal(v.msg, '');
  });

  test('already rated: own vote pressed, locked, thanks message', () => {
    const v = ratingView(API.get_rated.body);
    assert.deepEqual(v.pressed, { up: true, down: false });
    assert.equal(v.disabled, true);
    assert.equal(v.title, MESSAGES.alreadyRatedTitle);
    assert.equal(v.msg, MESSAGES.thanks);
  });

  test('explicit message overrides the default one', () => {
    assert.equal(ratingView(API.get_rated.body, 'custom').msg, 'custom');
    assert.equal(ratingView(null, MESSAGES.unavailable).msg, MESSAGES.unavailable);
  });
});

describe('ratings widget', () => {
  test('initial state before any song: dashes and disabled buttons', () => {
    const { ui, fetch } = setup();
    assert.deepEqual(ui(), { up: '–', down: '–', msg: '', upPressed: 'false', downPressed: 'false', disabled: [true, true] });
    assert.equal(fetch.calls.length, 0);
  });

  test('load() does nothing without a song', async () => {
    const { ratings, fetch } = setup();
    await ratings.load();
    assert.equal(fetch.calls.length, 0);
  });

  test('load() fetches totals for the current song and enables voting', async () => {
    const { ratings, fetch, ui } = setup();
    ratings.setSong(SONG);
    await ratings.load();
    assert.equal(fetch.calls[0].url, '/api/ratings?' + new URLSearchParams(SONG));
    assert.deepEqual(ui().disabled, [false, false]);
    assert.equal(ui().up, '0');
  });

  test('load() shows an existing rating as pressed and locked', async () => {
    const { ratings, ui } = setup(() => API.get_rated);
    ratings.setSong(SONG);
    await ratings.load();
    assert.equal(ui().upPressed, 'true');
    assert.deepEqual(ui().disabled, [true, true]);
    assert.equal(ui().msg, MESSAGES.thanks);
  });

  test('load() failure (HTTP error or network) shows "unavailable"', async () => {
    for (const handler of [() => ({ status: 502, body: { error: 'Backend unavailable' } }),
                           () => { throw new TypeError('network down'); }]) {
      const { ratings, ui } = setup(handler);
      ratings.setSong(SONG);
      await ratings.load();
      assert.equal(ui().msg, MESSAGES.unavailable);
      assert.deepEqual(ui().disabled, [true, true]);
    }
  });

  test('clicking a button posts the rating and shows new totals (201)', async () => {
    const { ratings, fetch, up, ui } = setup((url, init) => (init.method === 'POST' ? API.post_created : API.get_unrated));
    ratings.setSong(SONG);
    await ratings.load();
    up.click();
    await flush();
    assert.deepEqual(posts(fetch)[0].body, { ...SONG, rating: 'up' });
    assert.equal(ui().up, '1');
    assert.equal(ui().upPressed, 'true');
    assert.deepEqual(ui().disabled, [true, true]);
    assert.equal(ui().msg, MESSAGES.thanks);
  });

  test('clicking disables both buttons immediately, so a double click sends one POST', async () => {
    const pending = deferred();
    const { ratings, fetch, up, down, ui } = setup((url, init) => (init.method === 'POST' ? pending.promise : API.get_unrated));
    ratings.setSong(SONG);
    await ratings.load();
    up.click();
    assert.deepEqual(ui().disabled, [true, true]);
    await ratings.rate('down');          // bypasses the disabled button: must still be ignored
    down.click();
    pending.resolve(API.post_created);
    await flush();
    assert.equal(posts(fetch).length, 1);
  });

  test('409 already rated: shows server totals and an explanation', async () => {
    const { ratings, ui } = setup((url, init) => (init.method === 'POST' ? API.post_already_rated : API.get_unrated));
    ratings.setSong(SONG);
    await ratings.load();
    await ratings.rate('down');
    assert.equal(ui().upPressed, 'true');   // server says this listener voted up earlier
    assert.equal(ui().msg, MESSAGES.alreadyRated);
    assert.deepEqual(ui().disabled, [true, true]);
  });

  test('save failure (400/500 or network): reloads totals and says it could not save', async () => {
    const failures = [() => API.post_invalid,
                      () => ({ status: 500, body: { error: 'boom' } }),
                      () => { throw new TypeError('network down'); }];
    for (const fail of failures) {
      const { ratings, fetch, ui } = setup((url, init) => (init.method === 'POST' ? fail() : API.get_unrated));
      ratings.setSong(SONG);
      await ratings.load();
      await ratings.rate('up');
      assert.equal(fetch.calls.at(-1).method, 'GET', 'totals reloaded after the failure');
      assert.equal(ui().msg, MESSAGES.saveFailed);
      assert.deepEqual(ui().disabled, [false, false], 'listener can try again');
    }
  });

  test('a reply for a previous track is ignored (GET)', async () => {
    const slow = deferred();
    const { ratings, ui } = setup(url => (url.includes('Dexys') ? slow.promise : API.get_unrated));
    ratings.setSong(SONG);
    const stale = ratings.load();
    ratings.setSong(OTHER);
    await ratings.load();
    slow.resolve(API.get_rated);           // the old song's totals arrive late
    await stale;
    assert.equal(ui().up, '0');
    assert.equal(ui().upPressed, 'false');
  });

  test('a reply for a previous track is ignored (POST)', async () => {
    const slow = deferred();
    const { ratings, ui } = setup((url, init) => (init.method === 'POST' ? slow.promise : API.get_unrated));
    ratings.setSong(SONG);
    await ratings.load();
    const saving = ratings.rate('up');
    ratings.setSong(OTHER);
    await ratings.load();
    slow.resolve(API.post_created);
    await saving;
    assert.equal(ui().up, '0');
    assert.deepEqual(ui().disabled, [false, false]);
  });

  test('a background refresh during a save does not re-enable the buttons', async () => {
    const slow = deferred();
    const { ratings, fetch, ui } = setup((url, init) => (init.method === 'POST' ? slow.promise : API.get_unrated));
    ratings.setSong(SONG);
    await ratings.load();
    const saving = ratings.rate('up');
    await ratings.load();                  // the 10 s now-playing poll lands mid-save
    assert.deepEqual(ui().disabled, [true, true]);
    slow.resolve(API.post_created);
    await saving;
    assert.equal(ui().up, '1');
    assert.equal(posts(fetch).length, 1);
  });

  test('setSong resets the widget for a new track', async () => {
    const { ratings, ui } = setup(() => API.get_rated);
    ratings.setSong(SONG);
    await ratings.load();
    ratings.setSong(OTHER);
    assert.deepEqual(ui(), { up: '–', down: '–', msg: '', upPressed: 'false', downPressed: 'false', disabled: [true, true] });
  });
});
