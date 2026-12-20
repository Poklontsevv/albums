// Local static server. Bind strictly to loopback, including in shared previews.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 5085;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2', '.mp4': 'video/mp4',
  '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8',
};
const DENY = /(^|\/)(\.[^/]*|internal|tools|i18n-guides|supabase|node_modules|Design|wrangler\.jsonc|worker|src|dist|build\.mjs|serve\.js|README\.md|_config\.yml|package(-lock)?\.json)(\/|$)/i;

http.createServer((req, res) => {
  if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end();
  let p;
  try { p = decodeURIComponent(req.url.split('?')[0]); }
  catch { return res.writeHead(400).end(); }
  if (!p.startsWith('/') || /[\\\0]/.test(p) || DENY.test(p)) return res.writeHead(403).end();
  let file = path.join(ROOT, p);
  if (p.endsWith('/')) file += 'index.html';
  else if (!path.extname(p)) {
    if (fs.existsSync(file + '.html')) file += '.html';
    else file = path.join(file, 'index.html');
  }
  fs.realpath(file, (err, real) => {
    if (err || !real.startsWith(ROOT + path.sep) || DENY.test(path.relative(ROOT, real))) return res.writeHead(404).end();
    fs.readFile(real, (error, buf) => {
      if (error) return res.writeHead(404).end();
      res.writeHead(200, {
        'Content-Type': TYPES[path.extname(real).toLowerCase()] || 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
      res.end(buf);
    });
  });
}).listen(PORT, '127.0.0.1', () => console.log(`Albums dev server: http://localhost:${PORT}`));
