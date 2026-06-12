require('dotenv').config();
const http    = require('http');
const { Server } = require('socket.io');
const app     = require('./app');
const { sequelize } = require('./models');
const socketSvc = require('./services/socketService');
const redis     = require('./services/redisService');
const retention = require('./services/retentionJob');
const faceEmbeddingWorker = require('./services/faceEmbeddingWorker');
const detectionIndexer = require('./services/detectionIndexer');
const dedup           = require('./utils/deduplication');
const runMigrations   = require('./utils/runMigrations');

// ─── Startup environment validation ──────────────────────────────────────────
const REQUIRED_ENV = ['JWT_SECRET', 'DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASS', 'BRIDGE_SECRET'];
const missing = REQUIRED_ENV.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`[Server] Missing required environment variables: ${missing.join(', ')}`);
  process.exit(1);
}

if (!process.env.FACE_EMBEDDING_PROVIDER_URL) {
  console.warn('[Server] FACE_EMBEDDING_PROVIDER_URL not set — face search will use hash-based fallback (reduced accuracy)');
}

const PORT = parseInt(process.env.API_PORT || process.env.PORT || '3000', 10);

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
});

socketSvc.init(io);

io.on('connection', (socket) => {
  console.log(`[WS] Client connected: ${socket.id}`);
  socket.on('disconnect', () => console.log(`[WS] Client disconnected: ${socket.id}`));
});

// Subscribe to Redis channel from SDK Bridge
const subscriber = redis.duplicate();
subscriber.subscribe('ssc:events', (err) => {
  if (err) console.warn('[Redis] Subscribe error:', err.message);
  else console.log('[Redis] Subscribed to ssc:events');
});
subscriber.on('message', (_channel, message) => {
  try {
    const { event, payload } = JSON.parse(message);
    io.emit(event, payload);
  } catch { /* ignore malformed */ }
});

(async () => {
  try {
    await sequelize.authenticate();
    console.log('[DB] Connected to MySQL');
    // Run idempotent schema migrations (adds new columns/tables for v2)
    await runMigrations();
    // Sync only in dev; use schema.sql in production
    if (process.env.NODE_ENV !== 'production') {
      await sequelize.sync({ alter: false });
    }
    server.listen(PORT, () => {
      console.log(`[Server] Running on port ${PORT}`);
      retention.start();
      faceEmbeddingWorker.start();
      // Start detection image indexer (colour extraction + search_caption)
      const { DetectionEvent } = require('./models');
      detectionIndexer.start(require('./models')).catch(() => {});
      // Seed dedup window from DB setting
      const { AppSetting } = require('./models');
      AppSetting.findByPk('face_dedup_seconds').then(row => {
        if (row) {
          dedup.setDedupSeconds(parseInt(row.value, 10) || 5);
          console.log(`[Dedup] Loaded face_dedup_seconds = ${row.value}s from DB`);
        }
      }).catch(() => {});
    });
  } catch (err) {
    console.error('[Server] Startup failed:', err.message);
    process.exit(1);
  }
})();
