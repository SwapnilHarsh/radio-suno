// Stations.
//   type:  'hls' (played via hls.js / native HLS) or 'progressive' (plain <audio src>, e.g. Shoutcast/Icecast)
//   meta:  optional now-playing JSON URL; `parse` turns it into
//          { artist, title, album, date?, srcQuality?, cover?, history: [{ artist, title }] }.
//          Stations without `meta` show static station info, with ratings and history turned off.
const STATIONS = {
  english: {
    type: 'hls',
    url:   'https://d3d4yli4hf5bmh.cloudfront.net/hls/live.m3u8',
    meta:  'https://d3d4yli4hf5bmh.cloudfront.net/metadatav2.json',
    lossless: true,
    liveTag: 'Live · Lossless',
    quality: 'FLAC / HLS Lossless',
    parse: m => ({
      artist: m.artist, title: m.title, album: m.album, date: m.date,
      srcQuality: m.bit_depth && m.sample_rate
        ? `${m.bit_depth}-bit ${(m.sample_rate / 1000).toFixed(1).replace(/\.0$/, '')}kHz` : null,
      cover: 'https://d3d4yli4hf5bmh.cloudfront.net/cover.jpg?t=' + Date.now(),
      history: [1, 2, 3, 4, 5].filter(i => m['prev_artist_' + i])
        .map(i => ({ artist: m['prev_artist_' + i], title: m['prev_title_' + i] })),
    }),
  },
  hindi: {
    type: 'progressive',
    url:  'https://server.mixify.in/listen/new_hits/radio.mp3',       // Shoutcast, AAC 64 kbps
    meta: 'https://server.mixify.in/api/nowplaying_static/new_hits.json', // AzuraCast now-playing API
    lossless: false,
    liveTag: 'Live · Hindi',
    quality: 'AAC 64 kbps stream',
    heading: 'Mixify Hindi Hits',
    subheading: 'हिन्दी रेडियो',
    detail: 'Live broadcast',
    parse: d => {
      const s = d.now_playing?.song ?? {};
      return {
        artist: s.artist, title: s.title, album: s.album, cover: s.art,
        history: (d.song_history ?? []).slice(0, 5)
          .map(h => ({ artist: h.song?.artist, title: h.song?.title })),
      };
    },
  },
};
let station = STATIONS.english;

const $ = id => document.getElementById(id);
const audio = $('audio'), playBtn = $('play'), vol = $('volume'), statusEl = $('status');
const ICON_PLAY  = '<path d="M8 5v14l11-7z"/>';
const ICON_PAUSE = '<path d="M7 5h4v14H7zM13 5h4v14h-4z"/>';

// ---- Playback engine -------------------------------------------------
// Prefer hls.js (MSE) when the browser can decode FLAC-in-MP4 so we can lock to the lossless
// variant; otherwise use native HLS (Safari/iOS); otherwise hls.js with whatever plays (AAC).
const mseFlac = !!window.MediaSource && MediaSource.isTypeSupported('audio/mp4; codecs="flac"');
const nativeHls = audio.canPlayType('application/vnd.apple.mpegurl') !== '';
let hls = null, wantPlaying = false;

function setStatus(msg) { statusEl.textContent = msg || ''; }

function startStream() {
  setStatus('');
  if (station.type === 'progressive') {    // direct stream: no HLS needed
    if (hls) { hls.destroy(); hls = null; }
    audio.src = station.url;
    return true;
  }
  if (window.Hls && Hls.isSupported() && (mseFlac || !nativeHls)) {
    if (hls) hls.destroy();
    hls = new Hls({ lowLatencyMode: false, backBufferLength: 30 });
    hls.on(Hls.Events.MANIFEST_PARSED, (_, data) => {
      if (!station.lossless || !mseFlac) return;
      const flacIdx = data.levels.findIndex(l => /flac/i.test(l.audioCodec || l.codecSet || ''));
      if (flacIdx >= 0) hls.currentLevel = flacIdx;   // lock to lossless, disables ABR
    });
    hls.on(Hls.Events.LEVEL_SWITCHED, (_, { level }) => {
      const l = hls.levels[level];
      if (/flac/i.test(l?.audioCodec || l?.codecSet || '')) showStreamQuality('flac');
      else showStreamQuality('aac', l?.bitrate);
    });
    hls.on(Hls.Events.ERROR, (_, err) => {
      if (!err.fatal) return;
      if (err.type === Hls.ErrorTypes.NETWORK_ERROR) { setStatus('Connection hiccup — reconnecting…'); hls.startLoad(); }
      else if (err.type === Hls.ErrorTypes.MEDIA_ERROR) { hls.recoverMediaError(); }
      else { setStatus('Playback failed. Please try again.'); stop(); }
    });
    hls.loadSource(station.url);
    hls.attachMedia(audio);
  } else if (nativeHls) {
    audio.src = station.url;               // browser picks the variant (Safari supports FLAC HLS)
    showStreamQuality('native');
  } else {
    setStatus('Sorry, this browser cannot play HLS streams.');
    return false;
  }
  return true;
}

function stopStream() {
  if (hls) { hls.destroy(); hls = null; }
  audio.removeAttribute('src'); audio.load();
}

function showStreamQuality(kind, bitrate) {
  const kbps = bitrate ? ` ${Math.round(bitrate / 1000)} kbps` : '';
  $('streamQuality').textContent =
    kind === 'flac'    ? '48kHz FLAC / HLS Lossless' :
    !station.lossless  ? `${station.quality.replace(' / HLS', '')}${kbps} / HLS` :
    kind === 'aac'     ? 'AAC / HLS (lossless not supported in this browser)' :
                         'HLS (lossless where supported)';
}

async function play() {
  wantPlaying = true;
  render();
  playBtn.disabled = true;
  // Always (re)join at the live edge rather than resuming stale buffered audio.
  if (!startStream()) { playBtn.disabled = false; wantPlaying = false; return; }
  try { await audio.play(); }
  catch (e) { if (e.name !== 'AbortError') { setStatus('Press play again to start audio.'); stop(); } }
  finally { playBtn.disabled = false; }
}

function stop() { wantPlaying = false; audio.pause(); stopStream(); setStatus(''); render(); }

playBtn.onclick = () => (wantPlaying ? stop() : play());

// ---- UI state ----------------------------------------------------------
let listened = 0, lastT = null;
function fmt(s) { s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0'); }

audio.addEventListener('timeupdate', () => {
  if (lastT !== null) { const d = audio.currentTime - lastT; if (d > 0 && d < 2) listened += d; }
  lastT = audio.currentTime;
  $('time').textContent = fmt(listened) + ' / Live';
});
audio.addEventListener('waiting', () => wantPlaying && setStatus('Buffering…'));
audio.addEventListener('error', () => {   // hls.js reports its own errors; this covers direct streams
  if (wantPlaying && station.type === 'progressive' && audio.getAttribute('src')) {
    stop(); setStatus('This station is unavailable right now. Please try again later.');
  }
});
['playing', 'pause', 'emptied'].forEach(ev => audio.addEventListener(ev, () => {
  if (ev === 'playing') setStatus('');
  if (ev !== 'playing') lastT = null;
  render();
}));

function render() {
  const on = wantPlaying && !audio.paused;
  $('playIcon').innerHTML = wantPlaying ? ICON_PAUSE : ICON_PLAY;
  playBtn.setAttribute('aria-label', wantPlaying ? 'Pause' : 'Play');
  $('liveTag').classList.toggle('on', on);
}

// Volume + mute (remembered between visits)
function applyVolume() {
  audio.volume = +vol.value;
  vol.style.setProperty('--fill', (audio.muted ? 0 : vol.value * 100) + '%');
  $('waves').style.display = audio.muted || +vol.value === 0 ? 'none' : '';
  $('mute').setAttribute('aria-label', audio.muted ? 'Unmute' : 'Mute');
  localStorage.setItem('rc-volume', vol.value);
}
vol.value = localStorage.getItem('rc-volume') ?? 0.8;
vol.oninput = () => { audio.muted = false; applyVolume(); };
$('mute').onclick = () => { audio.muted = !audio.muted; applyVolume(); };
applyVolume();

// ---- Now playing metadata ---------------------------------------------
let currentKey = '', metaSeq = 0;
async function loadMeta() {
  if (!station.meta) return;
  const seq = ++metaSeq, st = station;
  try {
    const r = await fetch(st.meta + '?t=' + Date.now(), { cache: 'no-store' });
    const raw = await r.json();
    if (seq !== metaSeq || st !== station) return;   // station switched or newer poll in flight
    const m = st.parse(raw);
    if (!m.artist || !m.title) throw new Error('no track info');
    const key = m.artist + '|' + m.title;
    $('artist').textContent = m.artist;
    $('title').textContent  = m.title + (m.date ? ` (${m.date})` : '');
    $('album').textContent  = m.album || '';
    $('srcQuality').textContent = m.srcQuality || '—';
    $('srcLine').hidden = !m.srcQuality;

    const list = m.history.filter(h => h.artist && h.title).map(h => {
      const li = document.createElement('li');
      li.append(h.artist + ': ');
      li.append(Object.assign(document.createElement('i'), { textContent: h.title }));
      return li;
    });
    $('history').replaceChildren(...(list.length ? list : [listItem('No previous tracks yet.')]));

    if (key !== currentKey) {
      currentKey = key;
      currentSong = { artist: m.artist, title: m.title };
      showRatings(null);
      const img = $('cover');
      img.classList.remove('loaded');
      img.onload = () => img.classList.add('loaded');
      img.onerror = () => img.classList.remove('loaded');   // fall back to the logo
      if (m.cover) img.src = m.cover; else img.removeAttribute('src');
      img.alt = `Album art: ${m.album || m.title} by ${m.artist}`;
      document.title = `${m.artist} – ${m.title} · Radio DhunWave`;
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: m.title, artist: m.artist, album: m.album,
          artwork: [{ src: img.src, sizes: '600x600', type: 'image/jpeg' }],
        });
      }
    }
    loadRatings();   // refresh totals on every poll so other listeners' votes show up
  } catch {
    /* keep last known metadata; try again on next poll */
  }
}

// ---- Ratings (one per listener per song, enforced by the backend) -----
let currentSong = null;
const rateBtns = document.querySelectorAll('.rate-btn');

function showRatings(r, msg) {
  $('upCount').textContent   = r ? r.up : '–';
  $('downCount').textContent = r ? r.down : '–';
  rateBtns.forEach(b => {
    b.setAttribute('aria-pressed', String(!!r && r.mine === b.dataset.rating));
    b.disabled = !r || !!r.mine;
    b.title = r?.mine ? 'You already rated this track' : '';
  });
  $('rateMsg').textContent = msg ?? (r?.mine ? 'Thanks for rating!' : '');
}

async function loadRatings() {
  const song = currentSong;
  if (!song) return;
  try {
    const res = await fetch('/api/ratings?' + new URLSearchParams(song), { cache: 'no-store' });
    if (!res.ok) throw new Error(res.status);
    const data = await res.json();
    if (song === currentSong) showRatings(data);
  } catch {
    if (song === currentSong) showRatings(null, 'Ratings unavailable right now.');
  }
}

rateBtns.forEach(btn => btn.addEventListener('click', async () => {
  const song = currentSong;
  if (!song) return;
  rateBtns.forEach(b => (b.disabled = true));
  try {
    const res = await fetch('/api/ratings', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...song, rating: btn.dataset.rating }),
    });
    const data = await res.json();
    if (song !== currentSong) return;               // track changed while we were saving
    if (res.status === 201) showRatings(data);
    else if (res.status === 409) showRatings(data, "You've already rated this track.");
    else throw new Error(data.error);
  } catch {
    if (song === currentSong) loadRatings().then(() => ($('rateMsg').textContent = 'Could not save your rating. Please try again.'));
  }
}));
if ('mediaSession' in navigator) {
  navigator.mediaSession.setActionHandler('play', play);
  navigator.mediaSession.setActionHandler('pause', stop);
}

// ---- Station switching -------------------------------------------------
const stationBtns = document.querySelectorAll('.station-btn');
const listItem = text => Object.assign(document.createElement('li'), { textContent: text });

function selectStation(id) {
  if (!STATIONS[id]) id = 'english';
  const changed = STATIONS[id] !== station;
  station = STATIONS[id];
  localStorage.setItem('rc-station', id);
  stationBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.station === id)));

  // Reset the now-playing area for the new station
  metaSeq++; currentKey = ''; currentSong = null;
  listened = 0; lastT = null; $('time').textContent = '0:00 / Live';
  const img = $('cover');
  img.classList.remove('loaded'); img.removeAttribute('src'); img.alt = '';
  $('liveTag').textContent = station.liveTag;
  $('streamQuality').textContent = station.quality;
  $('srcLine').hidden = !station.meta;
  $('rating').hidden = !station.meta;
  showRatings(null);

  if (station.meta) {
    $('artist').textContent = 'Radio DhunWave';
    $('title').textContent = 'Loading…';
    $('album').textContent = '';
    $('history').replaceChildren(listItem('Loading…'));
    loadMeta();
  } else {
    $('artist').textContent = station.heading;
    $('title').textContent = station.subheading;
    $('album').textContent = station.detail;
    $('history').replaceChildren(listItem("Track listings aren't available for this station."));
    document.title = `${station.heading} · Radio DhunWave`;
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: station.heading, artist: 'Radio DhunWave',
        artwork: [{ src: '/assets/dhunwave-logo.png', sizes: '512x512', type: 'image/png' }],
      });
    }
  }

  if (changed && wantPlaying) play();   // keep playing, now on the new station
}

stationBtns.forEach(b => b.addEventListener('click', () => selectStation(b.dataset.station)));
selectStation(localStorage.getItem('rc-station') || 'english');
setInterval(loadMeta, 10000);
