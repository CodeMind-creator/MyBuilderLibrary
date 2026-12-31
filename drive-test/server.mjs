// Serves only the two page files, to this computer only.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
const files = { '/': ['index.html', 'text/html'], '/drive.mjs': ['drive.mjs', 'text/javascript'] };
createServer(async (req, res) => {
  const hit = files[new URL(req.url, 'http://localhost').pathname];
  if (!hit) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': hit[1] + '; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(await readFile(new URL(hit[0], import.meta.url)));
}).listen(5173, 'localhost', () => console.log('Open http://localhost:5173'));
