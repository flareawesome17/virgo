/** What the balancer tests run in place of the API and the workers. */
import http from 'node:http';

let open = 0;
let sent = 0;
const taken = [];

http
  .createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/open') return res.end(String(open));
    if (url.pathname === '/sent') return res.end(String(sent));
    if (url.pathname === '/taken') return res.end(JSON.stringify(taken));
    res.setHeader('X-Who', process.env.WHO);
    const asked = (name) => url.searchParams.has(name);
    if (asked('echo')) {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString();
        res.end(JSON.stringify({ url: req.url, method: req.method, headers: req.headers, body }));
      });
      return;
    }
    // Takes the request, and answers only if it is still there to.
    if (asked('slow')) {
      taken.push(url.searchParams.get('slow'));
      return setTimeout(() => res.end('ok'), 3000);
    }
    if (asked('status')) {
      const status = Number(url.searchParams.get('status'));
      if (status === 302) res.setHeader('Location', 'https://storage.test/signed?x=1');
      if (status === 503) res.setHeader('Retry-After', '3');
      res.statusCode = status;
      return res.end();
    }
    if (asked('hold')) {
      open += 1;
      res.on('close', () => (open -= 1));
      return res.write('first bytes');
    }
    if (asked('die')) {
      res.write('first bytes');
      return setTimeout(() => res.destroy(), 200);
    }
    if (asked('endless')) {
      const more = () => {
        while (!res.destroyed) {
          const chunk = Buffer.alloc(64 * 1024);
          sent += chunk.length;
          if (!res.write(chunk)) return res.once('drain', more);
        }
      };
      return more();
    }
    res.end('ok');
  })
  .listen(3000);
