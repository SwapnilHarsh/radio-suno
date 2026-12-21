// Wiring test: boots the real public/app.js against the page in jsdom, with fake fetch and timers,
// and checks that now-playing metadata drives the ratings widget. Node runs each test file in its
// own process, so the globals set here don't leak into other test files.
import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { API, loadPage, fakeFetch, flush } from './helpers.js';

const ENGLISH_META = { artist: API.song.artist, title: API.song.title, album: 'Too-Rye-Ay',
                       prev_artist_1: 'Sting', prev_title_1: 'Fragile' };
const HINDI_META = { now_playing: { song: { artist: 'Arijit Singh', title: 'Kesariya' } }, song_history: [] };

let dom, doc, fetch;

before(async () => {
  dom = loadPage();
  doc = dom.window.document;
  fetch = fakeFetch(url => {
    if (url.includes('metadatav2.json')) return { status: 200, body: ENGLISH_META };
    if (url.includes('new_hits.json')) return { status: 200, body: HINDI_META };
    if (url.startsWith('/api/ratings')) return API.get_unrated;
    throw new Error('unexpected fetch ' + url);
  });
  const set = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  set('window', dom.window);
  set('document', doc);
  set('localStorage', dom.window.localStorage);
  set('fetch', fetch);
  mock.timers.enable({ apis: ['setInterval'] });   // keep the 10 s poll from running for real
  await import('../../public/app.js');
  await flush();
});

after(() => mock.timers.reset());

const text = id => doc.getElementById(id).textContent;
const rateBtns = () => [...doc.querySelectorAll('.rate-btn')];

test('boot: loads now-playing, then ratings for that song', () => {
  assert.equal(text('artist'), ENGLISH_META.artist);
  const ratingCalls = fetch.calls.filter(c => c.url.startsWith('/api/ratings'));
  assert.equal(ratingCalls.length, 1);
  assert.equal(ratingCalls[0].url, '/api/ratings?' + new URLSearchParams(API.song));
  assert.equal(text('upCount'), '0');
  assert.deepEqual(rateBtns().map(b => b.disabled), [false, false]);
  assert.equal(doc.getElementById('rating').hidden, false);
});

test('each poll refreshes ratings so other listeners\' votes show up', async () => {
  const before = fetch.calls.filter(c => c.url.startsWith('/api/ratings')).length;
  mock.timers.tick(10000);
  await flush();
  assert.equal(fetch.calls.filter(c => c.url.startsWith('/api/ratings')).length, before + 1);
});

test('switching station resets ratings and loads them for the new song', async () => {
  doc.querySelector('.station-btn[data-station="hindi"]').click();
  assert.equal(text('upCount'), '–', 'reset immediately');
  await flush();
  assert.equal(text('artist'), 'Arijit Singh');
  const last = fetch.calls.at(-1);
  assert.equal(last.url, '/api/ratings?' + new URLSearchParams({ artist: 'Arijit Singh', title: 'Kesariya' }));
  assert.equal(text('upCount'), '0');
});
