import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import api from './routes.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.disable('x-powered-by');
app.use(express.json({ limit: '50kb' }));

// very small per-IP rate limit so a public demo link can't be hammered.
// per instance only, which is fine for this purpose.
const hits = new Map();
app.use('/api', (req, res, next) => {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const now = Date.now();
  const h = hits.get(ip) || { n: 0, start: now };
  if (now - h.start > 60000) {
    h.n = 0;
    h.start = now;
  }
  h.n++;
  hits.set(ip, h);
  if (hits.size > 5000) hits.clear();
  if (h.n > 240) return res.status(429).json({ error: 'Too many requests, slow down a bit' });
  next();
});

app.use('/api', api);
// on Vercel static files are served by the CDN from /public; this is for local runs
app.use(express.static(path.join(here, '..', 'public')));

export default app;
