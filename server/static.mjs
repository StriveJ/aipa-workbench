import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};
const ALLOWED = new Set(['/index.html', '/app.js', '/style.css', '/decide.html', '/decide.js', '/decide.css', '/login.html', '/login.js', '/setup.html', '/setup.js', '/dash.html', '/dash.js', '/dash.css', '/inbox.html', '/inbox.js', '/task.html', '/task.js', '/tasks.html', '/tasks.js', '/executors.html', '/executors.js', '/risks.html', '/risks.js', '/debt.html', '/debt.js']);

export function serveStatic({ webDir }) {
  return function tryServe(req, res) {
    if (req.method !== 'GET') return false;
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname === '/' ? '/dash.html'
      : url.pathname === '/legacy' ? '/index.html'
      : url.pathname === '/decide' ? '/decide.html'
      : url.pathname === '/login' ? '/login.html'
      : url.pathname === '/setup' ? '/setup.html'
      : url.pathname === '/dash' ? '/dash.html'
      : url.pathname === '/inbox' ? '/inbox.html'
      : url.pathname === '/task' ? '/task.html'
      : url.pathname === '/tasks' ? '/tasks.html'
      : url.pathname === '/executors' ? '/executors.html'
      : url.pathname === '/debt-review' ? '/debt.html'
      : url.pathname === '/risk-sentinel' ? '/risks.html'
      : url.pathname;
    if (!ALLOWED.has(path)) return false;
    try {
      const body = readFileSync(join(webDir, path.slice(1)));
      res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream', 'content-length': body.length });
      res.end(body);
      return true;
    } catch {
      return false;
    }
  };
}
