// Shared helpers for frontend tests (run with: npm run test:frontend).
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const ROOT = new URL('../../', import.meta.url);

export const API = JSON.parse(readFileSync(new URL('tests/fixtures/ratings_api.json', ROOT)));

// The real page markup, parsed but with no scripts run.
export function loadPage() {
  const html = readFileSync(new URL('public/index.html', ROOT), 'utf8');
  return new JSDOM(html, { url: 'http://localhost:3000/' });
}

export const respond = ({ status, body }) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// Let pending promise callbacks (fetch → json → render) run.
export const flush = () => new Promise(r => setTimeout(r, 0));

// A fake fetch. Each call is recorded and answered by `handler(url, init)`, which returns
// a fixture ({status, body}), a Response, or a Promise of either; throwing simulates a network error.
export function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? 'GET', body: init.body && JSON.parse(init.body) });
    const out = await handler(String(url), init);
    return out instanceof Response ? out : respond(out);
  };
  fn.calls = calls;
  return fn;
}

// A promise you resolve later: for holding a request open to test races.
export function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
