/**
 * Search Controller
 * Handles AI semantic search requests
 */

const searchService = require('../services/searchService');
const models = require('../models');
const logger = require('../utils/logger');

/**
 * AI semantic search endpoint
 * GET /api/search/ai?query=...&from=...&to=...&camera_id=...&type=...
 */
exports.aiSearch = async (req, res) => {
  try {
    const { query, from, to, camera_id, type } = req.query;

    if (!query || query.trim().length === 0) {
      return res.status(400).json({
        error: 'Query parameter is required',
        message: 'Provide a search query (e.g., "person wearing white shirt")'
      });
    }

    // Build filters from query parameters
    const filters = {};
    if (from) filters.from_date = from;
    if (to) filters.to_date = to;
    if (camera_id) filters.camera_id = parseInt(camera_id);
    if (type) filters.object_type = type;

    // Perform hybrid search
    const searchResult = await searchService.hybridSearch(models, query.trim(), filters);

    // Enrich results with full detection data
    const enrichedResults = [];
    for (const result of searchResult.results) {
      try {
        let detection;

        // If we have detection data from text search, use it
        if (result.detection) {
          detection = result.detection;
        } else if (result.payload && result.payload.detection_id) {
          // Fetch from DB if we only have Qdrant payload
          detection = await models.DetectionEvent.findByPk(result.payload.detection_id, {
            include: [
              { model: models.Camera, as: 'camera', attributes: ['id', 'name'] },
              { model: models.Person, as: 'person', attributes: ['id', 'name', 'employee_id', 'department'] }
            ]
          });
        }

        if (detection) {
          enrichedResults.push({
            detection_id: detection.id,
            score: result.combined_score || (result.vector_score + result.text_score) / 2,
            match_reasons: result.match_reasons,
            detection: {
              id: detection.id,
              object_type: detection.object_type,
              object_subtype: detection.object_subtype,
              display_label: detection.display_label,
              confidence: detection.confidence,
              search_caption: detection.search_caption,
              captured_at: detection.captured_at,
              camera: detection.camera ? {
                id: detection.camera.id,
                name: detection.camera.name
              } : null,
              person: detection.person ? {
                id: detection.person.id,
                name: detection.person.name,
                employee_id: detection.person.employee_id,
                department: detection.person.department
              } : null,
              image_crop: detection.image_crop,
              image_scene: detection.image_scene
            }
          });
        }
      } catch (error) {
        logger.error(`Failed to enrich result ${result.id}:`, error.message);
      }
    }

    res.json({
      query: query.trim(),
      query_parsed: {
        detected_type: searchResult.query_info.object_type,
        detected_color: searchResult.query_info.attributes.color
      },
      results: enrichedResults,
      total: enrichedResults.length,
      filters_applied: filters,
      took_ms: searchResult.took_ms
    });
  } catch (error) {
    logger.error('Search endpoint error:', error.message);
    res.status(500).json({
      error: 'Search failed',
      message: error.message
    });
  }
};

/**
 * Simple text search (backup to AI search)
 * GET /api/search/text?q=...&camera_id=...&limit=...
 */
exports.textSearch = async (req, res) => {
  try {
    const { q, camera_id, limit = 50 } = req.query;

    if (!q || q.trim().length === 0) {
      return res.status(400).json({ error: 'Query parameter "q" is required' });
    }

    const filters = {};
    if (camera_id) filters.camera_id = parseInt(camera_id);

    const results = await searchService.textSearch(models, q.trim(), filters, Math.min(parseInt(limit) || 50, 200));

    res.json({
      query: q.trim(),
      results: results.map(detection => ({
        id: detection.id,
        display_label: detection.display_label,
        object_type: detection.object_type,
        object_subtype: detection.object_subtype,
        confidence: detection.confidence,
        captured_at: detection.captured_at,
        camera: detection.Camera,
        person: detection.Person,
        image_crop: detection.image_crop,
        image_scene: detection.image_scene
      })),
      total: results.length
    });
  } catch (error) {
    logger.error('Text search error:', error.message);
    res.status(500).json({ error: 'Search failed', message: error.message });
  }
};

/**
 * Get search suggestions based on recent queries/detections
 * GET /api/search/suggestions
 */
exports.getSearchSuggestions = async (req, res) => {
  try {
    const { Op } = require('sequelize');
    // Get recent detection labels and captions
    const recentDetections = await models.DetectionEvent.findAll({
      attributes: ['display_label', 'search_caption', 'object_type'],
      where: {
        display_label: { [Op.ne]: null }
      },
      order: [['captured_at', 'DESC']],
      limit: 100,
      raw: true,
      subQuery: false
    });

    // Extract unique suggestions
    const suggestions = new Set();
    
    recentDetections.forEach(d => {
      if (d.display_label) suggestions.add(d.display_label);
      if (d.search_caption) suggestions.add(d.search_caption);
    });

    // Add common search patterns
    suggestions.add('person wearing white');
    suggestions.add('white vehicle');
    suggestions.add('red car');
    suggestions.add('person with backpack');

    res.json({
      suggestions: Array.from(suggestions).slice(0, 20)
    });
  } catch (error) {
    logger.error('Suggestions error:', error.message);
    res.status(500).json({ error: 'Failed to get suggestions' });
  }
};

/**
 * Trigger manual re-index of unindexed detections
 * POST /api/search/reindex
 */
exports.reindex = async (req, res) => {
  try {
    const detectionIndexer = require('../services/detectionIndexer');
    const limit = Math.min(parseInt(req.body?.limit || 500), 5000);
    // Run async, respond immediately with job accepted
    detectionIndexer.batchIndex(models, limit)
      .then(r => logger.info('[Reindex] Completed:', r))
      .catch(e => logger.error('[Reindex] Failed:', e.message));
    res.json({ message: 'Indexing started', limit });
  } catch (error) {
    logger.error('Reindex error:', error.message);
    res.status(500).json({ error: 'Reindex failed', message: error.message });
  }
};

/**
 * Get search index statistics
 * GET /api/search/stats
 */
exports.getSearchStats = async (req, res) => {
  try {
    const { Op } = require('sequelize');
    // Count indexed vs non-indexed detections
    const totalDetections = await models.DetectionEvent.count();
    const indexedDetections = await models.DetectionEvent.count({
      where: { search_indexed_at: { [Op.ne]: null } }
    });

    // Get Qdrant collection info
    let qdrantStats = { count: 0 };
    try {
      const collectionInfo = await searchService.qdrantClient.getCollection(searchService.QDRANT_COLLECTION);
      qdrantStats = {
        count: collectionInfo.points_count || 0,
        vector_size: collectionInfo.config?.params?.vectors?.semantic?.size || 768
      };
    } catch (error) {
      logger.warn('Could not get Qdrant stats:', error.message);
    }

    res.json({
      database: {
        total_detections: totalDetections,
        indexed_detections: indexedDetections,
        pending_indexing: totalDetections - indexedDetections,
        indexing_percentage: totalDetections > 0 ? Math.round((indexedDetections / totalDetections) * 100) : 0
      },
      qdrant: qdrantStats
    });
  } catch (error) {
    logger.error('Stats error:', error.message);
    res.status(500).json({ error: 'Failed to get stats' });
  }
};
