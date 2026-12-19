// Forwards a second public address (the websites-only address, PGHL_SITES_URL) to the HyperLevel app over the private network.
// Railway gives each service one *.up.railway.app name; this tiny service is the second one. It keeps the Host header, so the
// app knows the request came in on the websites address (core/domains.ts) – no logins there, only website paths, no sandbox.
// No dependencies: node proxy.mjs, with TARGET_HOST (e.g. hyperlevel.railway.internal) and TARGET_PORT (the app's PORT).
import http from 'node:http';
import net from 'node:net';

const TARGET_HOST = process.env.TARGET_HOST;
const TARGET_PORT = Number(process.env.TARGET_PORT || 4700);
const PORT = Number(process.env.PORT || 8080);
if (!TARGET_HOST) {
  console.error('TARGET_HOST is missing');
  process.exit(1);
}

const server = http.createServer((req, res) => {
  if (req.url === '/proxy_healthz') return void res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
  // The headers go on unchanged: Railway's edge already appended the visitor's address to X-Forwarded-For.
  const up = http.request({ host: TARGET_HOST, port: TARGET_PORT, method: req.method, path: req.url, headers: req.headers, timeout: 300_000 }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
    res.on('close', () => r.destroy());
  });
  up.on('timeout', () => up.destroy(new Error('timeout')));
  up.on('error', (e) => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' }).end('The app is not reachable right now.');
    else res.destroy();
    console.error('[proxy]', e.message);
  });
  req.pipe(up);
});

// WebSockets (the website chat's realtime voice): pass the handshake through and then the raw bytes both ways.
server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => undefined);
  const up = net.connect({ host: TARGET_HOST, port: TARGET_PORT }, () => {
    const lines = [`${req.method} ${req.url} HTTP/1.1`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    up.write(lines.join('\r\n') + '\r\n\r\n');
    if (head?.length) up.write(head);
    up.pipe(socket);
    socket.pipe(up);
  });
  up.on('error', () => socket.destroy());
  socket.on('close', () => up.destroy());
  up.on('close', () => socket.destroy());
});

server.headersTimeout = 20_000;
server.requestTimeout = 300_000;
server.keepAliveTimeout = 65_000;
// '::' takes IPv6 and IPv4 where the machine has IPv6; elsewhere IPv4 only.
server.once('listening', () => console.log(`sites proxy on :${PORT} -> ${TARGET_HOST}:${TARGET_PORT}`));
server.once('error', (e) => {
  if (e.code !== 'EAFNOSUPPORT') throw e;
  server.listen(PORT, '0.0.0.0');
});
server.listen(PORT, '::');
