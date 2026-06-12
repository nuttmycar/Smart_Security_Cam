require('dotenv').config();
const express     = require('express');
const cors        = require('cors');
const helmet      = require('helmet');
const rateLimit   = require('express-rate-limit');
const path        = require('path');

const authRoutes       = require('./routes/authRoutes');
const cameraRoutes     = require('./routes/cameraRoutes');
const lprRoutes        = require('./routes/lprRoutes');
const faceRoutes       = require('./routes/faceRoutes');
const detectionRoutes  = require('./routes/detectionRoutes');
const settingsRoutes   = require('./routes/settingsRoutes');
const internalRoutes   = require('./routes/internalRoutes');
const searchRoutes     = require('./routes/searchRoutes');
const alertRoutes      = require('./routes/alertRoutes');
const userRoutes       = require('./routes/userRoutes');
const locationRoutes   = require('./routes/locationRoutes');
const plateRoutes      = require('./routes/plateRoutes');
const analyticsRoutes  = require('./routes/analyticsRoutes');

const app = express();

app.use(helmet());
app.use(cors({ origin: '*' }));
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true }));

// Serve stored images from the new ssc_image root.
// Keep /uploads for backward compatibility with older DB records.
app.use('/ssc_image', express.static(path.join(__dirname, '..', 'ssc_image')));
app.use('/uploads', express.static(path.join(__dirname, '..', 'ssc_image')));

// Rate limiting
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false }));
app.use('/api', rateLimit({ windowMs: 60 * 1000, max: 600, standardHeaders: true, legacyHeaders: false }));

// Routes
app.use('/api/auth',      authRoutes);
app.use('/api/cameras',   cameraRoutes);
app.use('/api/lpr',       lprRoutes);
app.use('/api/face',      faceRoutes);
app.use('/api/detections', detectionRoutes);
app.use('/api/settings',  settingsRoutes);
app.use('/api/internal',  internalRoutes);
app.use('/api/search',    searchRoutes);
app.use('/api/alerts',    alertRoutes);
app.use('/api/users',     userRoutes);
app.use('/api/locations', locationRoutes);
app.use('/api/plates',    plateRoutes);
app.use('/api/analytics', analyticsRoutes);

// Health check
app.get('/api/health', (req, res) => res.json({ status: 'ok', ts: new Date().toISOString() }));

// 404
app.use((req, res) => res.status(404).json({ message: 'Not found' }));

// Error handler
app.use((err, req, res, _next) => {
  console.error('[App]', err.message);
  res.status(500).json({ message: err.message });
});

module.exports = app;
