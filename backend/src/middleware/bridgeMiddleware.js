/**
 * Middleware: verify X-Bridge-Secret header for internal SDK bridge endpoints.
 */
exports.requireBridgeSecret = (req, res, next) => {
  const secret = process.env.BRIDGE_SECRET;
  if (!secret) return res.status(500).json({ message: 'BRIDGE_SECRET not configured' });
  if (req.headers['x-bridge-secret'] !== secret) {
    return res.status(401).json({ message: 'Unauthorized' });
  }
  next();
};
