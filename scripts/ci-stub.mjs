import { createServer } from 'node:http';
import worker from '../worker/index.js';
const stored = new Map();
const env = { MEDIA_URL: 'https://media.craft.wiki', MEDIA: { put: async (key, bytes) => stored.set(key, bytes.length) } };
createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const r = await worker.fetch(new Request(`http://x${req.url}`, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined }), env);
  console.log(req.method, req.url, r.status, [...stored]);
  res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(await r.text());
}).listen(8797);
