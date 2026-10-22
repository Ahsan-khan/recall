'use strict';

const http = require('node:http');
const path = require('node:path');
const express = require('express');
const { WebSocketServer } = require('ws');
const config = require('./config');
const logger = require('./logger');
const adminRoutes = require('./routes/admin');
const telephonyRoutes = require('./routes/telephony');
const { handleMediaStream } = require('./realtime/media-stream');

/**
 * The Express app: Twilio webhooks, the admin API for the hotel dashboard, and rendered audio.
 * @returns {import('express').Express}
 */
function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.urlencoded({ extended: false })); // Twilio posts form bodies
  app.use(express.json());

  app.get('/healthz', (req, res) => res.json({ ok: true }));
  app.use('/voice', telephonyRoutes);
  app.use('/admin', adminRoutes);
  app.use('/media', express.static(path.resolve(config.mediaDir), { maxAge: '1h' }));

  app.use((error, req, res, _next) => {
    logger.error({ err: error, path: req.path }, 'request failed');
    res.status(500).json({ error: 'internal error' });
  });
  return app;
}

/**
 * Starts the HTTP server and the /media-stream WebSocket endpoint Twilio connects calls to.
 * @returns {http.Server}
 */
function start() {
  const server = http.createServer(createApp());
  const mediaStreams = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const { pathname } = new URL(request.url, `http://${request.headers.host}`);
    if (pathname !== '/media-stream') {
      socket.destroy();
      return;
    }
    mediaStreams.handleUpgrade(request, socket, head, (ws) => handleMediaStream(ws));
  });

  server.listen(config.port, () => logger.info({ port: config.port }, 'voice concierge listening'));
  return server;
}

if (require.main === module) start();

module.exports = { createApp, start };
