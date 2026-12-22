// Forwarder on the session port. AgentCore speaks cleartext HTTP/2 to it for normal calls (asked
// for by CloudFront, because the session endpoint breaks streamed responses over HTTP/1.1); those
// are forwarded to OpenCode over HTTP/1.1. Every other connection (WebSocket) is passed through
// untouched. While OpenCode is still starting, calls wait instead of failing.
import fs from 'node:fs';
import http from 'node:http';
import http2 from 'node:http2';
import net from 'node:net';

function environment() {
  const UPSTREAM_PORT = Number(process.env.UPSTREAM_PORT);
  const PORT = Number(process.env.PORT);
  const ACTIVITY_FILE = process.env.ACTIVITY_FILE; // its modification time is the last activity
  if (!UPSTREAM_PORT || !PORT || !ACTIVITY_FILE)
    throw new Error('PORT, UPSTREAM_PORT and ACTIVITY_FILE are required');
  return { UPSTREAM_PORT, PORT, ACTIVITY_FILE };
}
const { UPSTREAM_PORT, PORT, ACTIVITY_FILE } = environment();

const HTTP2_PORT = PORT + 1000; // internal listener for the HTTP/2 connections
const HTTP2_PREFACE = 'PRI ';
const HOP_BY_HOP = [
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'proxy-connection',
];
const START_WAIT_MS = 50_000; // below CloudFront's 60-second origin timeout
const RETRY_MS = 250;

let upstreamSeen = false;

/** Resolves once OpenCode accepts connections; rejects when it does not within the start wait. */
function upstreamReady() {
  if (upstreamSeen) return Promise.resolve();
  const startedAt = Date.now();
  return new Promise<void>((resolve, reject) => {
    const attempt = () => {
      const probe = net.connect(UPSTREAM_PORT, '127.0.0.1');
      probe.once('connect', () => {
        probe.destroy();
        upstreamSeen = true;
        resolve();
      });
      probe.once('error', () => {
        if (Date.now() - startedAt > START_WAIT_MS)
          reject(new Error('OpenCode is not running'));
        else setTimeout(attempt, RETRY_MS);
      });
    };
    attempt();
  });
}

function forward(
  request: http2.Http2ServerRequest,
  response: http2.Http2ServerResponse,
) {
  const headers: http.OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(request.headers)) {
    if (!name.startsWith(':') && !HOP_BY_HOP.includes(name))
      headers[name] = value;
  }
  headers.host = request.headers[':authority'] ?? `127.0.0.1:${UPSTREAM_PORT}`;
  const upstream = http.request(
    {
      host: '127.0.0.1',
      port: UPSTREAM_PORT,
      method: request.method,
      path: request.url,
      headers,
    },
    (answer) => {
      const answerHeaders = { ...answer.headers };
      for (const name of HOP_BY_HOP) delete answerHeaders[name];
      // A response always has a status code; the type also serves incoming requests.
      response.writeHead(answer.statusCode as number, answerHeaders);
      answer.pipe(response);
    },
  );
  upstream.on('error', (error) => {
    console.log(
      JSON.stringify({
        event: 'forward-failed',
        path: request.url,
        message: error.message,
      }),
    );
    if (!response.headersSent) response.writeHead(502);
    response.end();
  });
  response.on('close', () => upstream.destroy());
  request.pipe(upstream);
}

/** Requests that change something (a prompt, an answer) count as the user's activity. */
function noteActivity(method: string) {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;
  fs.writeFileSync(ACTIVITY_FILE, '');
}

http2
  .createServer((request, response) => {
    noteActivity(request.method);
    upstreamReady().then(
      () => forward(request, response),
      (error: Error) => {
        response.writeHead(503, { 'content-type': 'text/plain' });
        response.end(error.message);
      },
    );
  })
  .listen(HTTP2_PORT, '127.0.0.1');

net
  .createServer((socket) => {
    socket.once('data', (first) => {
      socket.pause();
      const isHttp2 =
        first.subarray(0, HTTP2_PREFACE.length).toString() === HTTP2_PREFACE;
      const target = net.connect(
        isHttp2 ? HTTP2_PORT : UPSTREAM_PORT,
        '127.0.0.1',
      );
      target.on('connect', () => {
        target.write(first);
        socket.pipe(target).pipe(socket);
        socket.resume();
      });
      target.on('error', () => socket.destroy());
      socket.on('error', () => target.destroy());
    });
  })
  .listen(PORT, '0.0.0.0', () =>
    console.log(
      JSON.stringify({
        event: 'forwarder-listening',
        port: PORT,
        upstream: UPSTREAM_PORT,
      }),
    ),
  );
