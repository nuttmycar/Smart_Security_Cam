/**
 * Image Indexer Worker
 * Extracts semantic metadata from detection/LPR images for search indexing
 */

const fs = require('fs');
const path = require('path');
const axios = require('axios');

const logger = require('../utils/logger');

// Configuration
const EMBEDDING_SERVICE_URL = process.env.EMBEDDING_SERVICE_URL || 'http://embedding:5000';
const CONFIDENCE_THRESHOLD = 0.6;

/**
 * Analyze image and extract caption + tags
 * @param {string} imagePath - Full path to image file
 * @param {string} eventType - 'human' | 'vehicle' | 'animal' | 'lpr'
 * @returns {Promise<{caption: string, tags: object, embedding: number[]}>}
 */
async function analyzeImage(imagePath, eventType) {
  try {
    if (!fs.existsSync(imagePath)) {
      logger.warn(`Image not found: ${imagePath}`);
      return { caption: '', tags: {}, embedding: null };
    }

    const fileBuffer = fs.readFileSync(imagePath);
    const base64Image = fileBuffer.toString('base64');

    // Call embedding service for image analysis
    const response = await axios.post(`${EMBEDDING_SERVICE_URL}/analyze`, {
      image_base64: base64Image,
      event_type: eventType,
      threshold: CONFIDENCE_THRESHOLD
    }, {
      timeout: 30000,
      headers: { 'Content-Type': 'application/json' }
    });

    const { caption, tags, embedding } = response.data;

    return {
      caption: caption || generateFallbackCaption(eventType, tags),
      tags: tags || {},
      embedding: embedding || null
    };
  } catch (error) {
    logger.error(`Image analysis failed for ${imagePath}:`, error.message);
    return {
      caption: generateFallbackCaption(eventType, {}),
      tags: {},
      embedding: null
    };
  }
}

/**
 * Generate fallback caption if AI analysis fails
 */
function generateFallbackCaption(eventType, tags = {}) {
  const typeLabel = {
    human: 'Person',
    vehicle: 'Vehicle',
    animal: 'Animal',
    lpr: 'License Plate'
  }[eventType] || 'Object';

  const attributes = [];
  if (tags.color) attributes.push(`${tags.color}`);
  if (tags.cloth_type) attributes.push(tags.cloth_type);
  if (tags.vehicle_type) attributes.push(tags.vehicle_type);

  return attributes.length > 0 
    ? `${typeLabel}: ${attributes.join(', ')}`
    : `Detected ${typeLabel}`;
}

/**
 * Create embedding vector for a detection record
 * Used for semantic similarity search
 * @param {object} detection - Detection record from DB
 * @returns {Promise<number[]>}
 */
async function generateEmbedding(detection) {
  try {
    const response = await axios.post(`${EMBEDDING_SERVICE_URL}/embed`, {
      text: detection.display_label || generateFallbackCaption(detection.object_type, {})
    }, {
      timeout: 10000,
      headers: { 'Content-Type': 'application/json' }
    });

    return response.data.embedding || null;
  } catch (error) {
    logger.error('Embedding generation failed:', error.message);
    return null;
  }
}

/**
 * Index a detection/LPR event to Qdrant
 * @param {object} client - Qdrant client instance
 * @param {string} collectionName - Collection name in Qdrant
 * @param {object} detection - Detection record with caption + tags + embedding
 */
async function indexToQdrant(client, collectionName, detection) {
  try {
    if (!detection.search_embedding) {
      logger.warn(`No embedding for detection ${detection.id}, skipping Qdrant index`);
      return false;
    }

    const point = {
      id: detection.id,
      vector: detection.search_embedding,
      payload: {
        detection_id: detection.id,
        event_type: detection.object_type,
        caption: detection.search_caption,
        tags: detection.search_tags || {},
        camera_id: detection.camera_id,
        captured_at: detection.captured_at.toISOString(),
        object_subtype: detection.object_subtype,
        confidence: detection.confidence
      }
    };

    await client.upsert(collectionName, {
      points: [point]
    });

    return true;
  } catch (error) {
    logger.error(`Qdrant indexing failed for detection ${detection.id}:`, error.message);
    return false;
  }
}

/**
 * Index batch of detections
 * @param {object} client - Qdrant client
 * @param {string} collectionName - Qdrant collection name
 * @param {array} detections - Array of detection records
 * @returns {Promise<{success: number, failed: number}>}
 */
async function indexBatch(client, collectionName, detections) {
  let success = 0;
  let failed = 0;

  for (const detection of detections) {
    if (!detection.search_embedding) {
      failed++;
      continue;
    }

    try {
      const indexed = await indexToQdrant(client, collectionName, detection);
      if (indexed) success++;
      else failed++;
    } catch (error) {
      logger.error(`Batch indexing failed for ${detection.id}:`, error.message);
      failed++;
    }
  }

  return { success, failed };
}

module.exports = {
  analyzeImage,
  generateEmbedding,
  indexToQdrant,
  indexBatch,
  generateFallbackCaption
};
