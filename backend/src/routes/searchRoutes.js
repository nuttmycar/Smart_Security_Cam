/**
 * Search Routes
 * AI semantic search, text search, and index management
 */

const express = require('express');
const router = express.Router();
const searchController = require('../controllers/searchController');
const { protect } = require('../middleware/authMiddleware');

/**
 * POST /api/search/ai
 * Perform AI semantic search on detection images
 * Query params: query (required), from, to, camera_id, type
 */
router.get('/ai', protect, searchController.aiSearch);

/**
 * GET /api/search/text
 * Simple text search on captions and labels
 * Query params: q (required), camera_id, limit
 */
router.get('/text', protect, searchController.textSearch);

/**
 * GET /api/search/suggestions
 * Get search suggestions based on recent detections
 */
router.get('/suggestions', protect, searchController.getSearchSuggestions);

/**
 * GET /api/search/stats
 * Get search index statistics
 */
router.get('/stats', protect, searchController.getSearchStats);

/**
 * POST /api/search/reindex
 * Trigger manual re-indexing of unindexed detections
 */
router.post('/reindex', protect, searchController.reindex);

module.exports = router;
