// Song ratings widget: thumbs up/down, one rating per listener per song (enforced by the backend).
// Kept free of page globals so it can be unit-tested: pass in the document and, in tests, a fake fetch.

export const MESSAGES = {
  thanks: 'Thanks for rating!',
  alreadyRated: "You've already rated this track.",
  alreadyRatedTitle: 'You already rated this track',
  unavailable: 'Ratings unavailable right now.',
  saveFailed: 'Could not save your rating. Please try again.',
};

// Pure: what the widget should show for an API summary {up, down, mine} (or null = unknown).
export function ratingView(r, msg) {
  return {
    up: r ? String(r.up) : '–',
    down: r ? String(r.down) : '–',
    pressed: { up: !!r && r.mine === 'up', down: !!r && r.mine === 'down' },
    disabled: !r || !!r.mine,
    title: r?.mine ? MESSAGES.alreadyRatedTitle : '',
    msg: msg ?? (r?.mine ? MESSAGES.thanks : ''),
  };
}

export function createRatings({ doc = document, fetch = (...a) => globalThis.fetch(...a) } = {}) {
  const buttons = [...doc.querySelectorAll('.rate-btn')];
  const el = id => doc.getElementById(id);
  let song = null;      // { artist, title } currently on air; compared by identity to drop stale replies
  let saving = false;   // a POST is in flight: background refreshes must not re-enable the buttons

  function show(r, msg) {
    const v = ratingView(r, msg);
    el('upCount').textContent = v.up;
    el('downCount').textContent = v.down;
    for (const b of buttons) {
      b.setAttribute('aria-pressed', String(v.pressed[b.dataset.rating]));
      b.disabled = v.disabled;
      b.title = v.title;
    }
    el('rateMsg').textContent = v.msg;
  }

  // New track on air (or null when there is none): reset the widget.
  function setSong(next) {
    song = next;
    saving = false;
    show(null);
  }

  async function load() {
    const s = song;
    if (!s) return;
    try {
      const res = await fetch('/api/ratings?' + new URLSearchParams(s), { cache: 'no-store' });
      if (!res.ok) throw new Error(res.status);
      const data = await res.json();
      if (s === song && !saving) show(data);
    } catch {
      if (s === song && !saving) show(null, MESSAGES.unavailable);
    }
  }

  async function rate(rating) {
    const s = song;
    if (!s || saving) return;
    saving = true;
    buttons.forEach(b => (b.disabled = true));
    try {
      const res = await fetch('/api/ratings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...s, rating }),
      });
      const data = await res.json();
      if (s !== song) return;                       // track changed while we were saving
      saving = false;
      if (res.status === 201) show(data);
      else if (res.status === 409) show(data, MESSAGES.alreadyRated);
      else throw new Error(data.error);
    } catch {
      if (s !== song) return;
      saving = false;
      await load();
      if (s === song) el('rateMsg').textContent = MESSAGES.saveFailed;
    }
  }

  buttons.forEach(b => b.addEventListener('click', () => rate(b.dataset.rating)));
  show(null);
  return { setSong, load, rate, show };
}
