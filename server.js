// Development webserver: serves the static site and proxies /api/* to the Flask backend,
// which it starts as a child process. Start everything with `npm start`.
import express from 'express';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = import.meta.dirname;
const PORT = process.env.PORT ?? 3000;
const BACKEND_PORT = process.env.BACKEND_PORT ?? 5050;

// ---- Flask backend (child process) -------------------------------------------
const python = join(ROOT, '.venv', 'bin', 'python');
let backend = null;
if (existsSync(python)) {
  backend = spawn(python, [join(ROOT, 'backend', 'app.py')], {
    cwd: ROOT, stdio: 'inherit', env: { ...process.env, BACKEND_PORT: String(BACKEND_PORT) },
  });
  backend.on('exit', code => { backend = null; console.log(`Flask backend exited (code ${code})`); });
} else {
  console.warn('Flask backend not installed: run "npm run setup" first. /api requests will fail.');
}
const stopBackend = () => backend?.kill();
process.on('exit', stopBackend);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stopBackend(); process.exit(0); });

// ---- Express ----------------------------------------------------------------
const app = express();

// Proxy /api/* to Flask, passing method, body and headers (incl. cookies) straight through.
app.use('/api', (req, res) => {
  const upstream = http.request({
    host: '127.0.0.1', port: BACKEND_PORT, path: req.originalUrl, method: req.method,
    headers: { ...req.headers, host: `127.0.0.1:${BACKEND_PORT}` },
  }, up => { res.writeHead(up.statusCode, up.headers); up.pipe(res); });
  upstream.on('error', () => {
    if (!res.headersSent) res.status(502).json({ error: 'Backend unavailable' });
    else res.end();
  });
  req.pipe(upstream);
});

app.use(express.static(join(ROOT, 'public')));

app.listen(PORT, '127.0.0.1', () => {
  console.log(`Server running at http://localhost:${PORT} (API → Flask on :${BACKEND_PORT})`);
});
