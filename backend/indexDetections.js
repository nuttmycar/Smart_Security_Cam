#!/usr/bin/env node
/**
 * Batch Indexing Script
 * Retroactively indexes all existing Detection and LPR records to Qdrant
 * 
 * Usage: npm run index:detections [--from-scratch] [--limit 100]
 * Options:
 *   --from-scratch  : Re-index all records (default: only index missing ones)
 *   --limit N       : Process max N records per batch
 */

require('dotenv').config();
const sequelize = require('./src/config/db');
const imageIndexer = require('./src/workers/imageIndexer');
const searchService = require('./src/services/searchService');
const logger = require('./src/utils/logger');
const fs = require('fs');
const path = require('path');

// Parse CLI arguments
const args = process.argv.slice(2);
const fromScratch = args.includes('--from-scratch');
const limitArg = args.find(a => a.startsWith('--limit'));
const limit = limitArg ? parseInt(limitArg.split('=')[1]) || 100 : 100;

const BATCH_SIZE = 10; // Process 10 records per batch
const IMAGE_BASE_PATH = path.join(__dirname, 'ssc_image');

async function indexDetections() {
  try {
    console.log('🔄 Batch Indexing: Detection Records');
    console.log(`   Mode: ${fromScratch ? 'Full Re-Index' : 'Missing Only'}`);
    console.log(`   Batch Size: ${BATCH_SIZE}`);
    console.log('');

    const models = sequelize.models;
    
    // Build where clause
    let whereClause = {};
    if (!fromScratch) {
      whereClause = { search_indexed_at: { [sequelize.Sequelize.Op.eq]: null } };
    }

    // Get total count
    const totalCount = await models.DetectionEvent.count({ where: whereClause });
    console.log(`📊 Total records to process: ${totalCount}`);

    if (totalCount === 0) {
      console.log('✓ No records to index');
      return { total: 0, indexed: 0, failed: 0 };
    }

    let indexed = 0;
    let failed = 0;
    let processedBatches = 0;

    // Process in batches
    for (let offset = 0; offset < totalCount; offset += BATCH_SIZE) {
      const batch = await models.DetectionEvent.findAll({
        where: whereClause,
        limit: BATCH_SIZE,
        offset,
        include: [
          { model: models.Camera, attributes: ['id', 'name'] },
          { model: models.Person, attributes: ['id', 'name'] }
        ],
        order: [['id', 'DESC']]
      });

      for (const detection of batch) {
        try {
          // Determine image path
          const imagePath = detection.image_crop 
            ? path.join(IMAGE_BASE_PATH, detection.image_crop)
            : null;

          if (!imagePath || !fs.existsSync(imagePath)) {
            logger.warn(`⚠️  Image not found for detection ${detection.id}, using fallback`);
          }

          // Analyze image and generate metadata
          const { caption, tags, embedding } = imagePath && fs.existsSync(imagePath)
            ? await imageIndexer.analyzeImage(imagePath, detection.object_type)
            : { 
                caption: imageIndexer.generateFallbackCaption(detection.object_type, {}),
                tags: {},
                embedding: null
              };

          // If no embedding from analysis, generate one from text
          let finalEmbedding = embedding;
          if (!finalEmbedding) {
            finalEmbedding = await imageIndexer.generateEmbedding(detection);
          }

          if (!finalEmbedding) {
            logger.warn(`⚠️  No embedding for detection ${detection.id}`);
            failed++;
            continue;
          }

          // Update detection record with metadata
          await detection.update({
            search_caption: caption,
            search_tags: tags,
            search_embedding: finalEmbedding,
            search_indexed_at: new Date()
          });

          // Index to Qdrant
          const indexed_success = await searchService.qdrantClient.upsert(
            searchService.QDRANT_COLLECTION,
            {
              points: [{
                id: detection.id,
                vector: finalEmbedding,
                payload: {
                  detection_id: detection.id,
                  event_type: detection.object_type,
                  caption,
                  tags,
                  camera_id: detection.camera_id,
                  captured_at: detection.captured_at.toISOString(),
                  object_subtype: detection.object_subtype,
                  confidence: detection.confidence
                }
              }]
            }
          );

          if (indexed_success) {
            indexed++;
          } else {
            failed++;
          }
        } catch (error) {
          logger.error(`✗ Failed to index detection ${detection.id}: ${error.message}`);
          failed++;
        }
      }

      processedBatches++;
      const processed = Math.min(offset + BATCH_SIZE, totalCount);
      const percent = Math.round((processed / totalCount) * 100);
      console.log(`  ⏳ Batch ${processedBatches}: ${processed}/${totalCount} (${percent}%) - Indexed: ${indexed}, Failed: ${failed}`);
    }

    return { total: totalCount, indexed, failed };
  } catch (error) {
    logger.error('Detection indexing failed:', error.message);
    throw error;
  }
}

async function indexLprEvents() {
  try {
    console.log('');
    console.log('🔄 Batch Indexing: LPR Records');
    console.log(`   Mode: ${fromScratch ? 'Full Re-Index' : 'Missing Only'}`);
    console.log('');

    const models = sequelize.models;

    // Build where clause
    let whereClause = {};
    if (!fromScratch) {
      whereClause = { search_indexed_at: { [sequelize.Sequelize.Op.eq]: null } };
    }

    // Get total count
    const totalCount = await models.LprEvent.count({ where: whereClause });
    console.log(`📊 Total LPR records to process: ${totalCount}`);

    if (totalCount === 0) {
      console.log('✓ No LPR records to index');
      return { total: 0, indexed: 0, failed: 0 };
    }

    let indexed = 0;
    let failed = 0;
    let processedBatches = 0;

    // Process in batches
    for (let offset = 0; offset < totalCount; offset += BATCH_SIZE) {
      const batch = await models.LprEvent.findAll({
        where: whereClause,
        limit: BATCH_SIZE,
        offset,
        include: [
          { model: models.Camera, attributes: ['id', 'name'] }
        ],
        order: [['id', 'DESC']]
      });

      for (const lprEvent of batch) {
        try {
          // LPR caption is plate number + vehicle info
          const caption = `License plate: ${lprEvent.plate_number}`;
          const tags = { plate: lprEvent.plate_number };

          // Generate embedding from plate text
          let finalEmbedding = await imageIndexer.generateEmbedding(lprEvent);

          if (!finalEmbedding) {
            logger.warn(`⚠️  No embedding for LPR event ${lprEvent.id}`);
            failed++;
            continue;
          }

          // Update LPR record
          await lprEvent.update({
            search_caption: caption,
            search_tags: tags,
            search_embedding: finalEmbedding,
            search_indexed_at: new Date()
          });

          // Index to Qdrant
          const indexed_success = await searchService.qdrantClient.upsert(
            searchService.QDRANT_COLLECTION,
            {
              points: [{
                id: lprEvent.id,
                vector: finalEmbedding,
                payload: {
                  detection_id: lprEvent.id,
                  event_type: 'lpr',
                  caption,
                  tags,
                  camera_id: lprEvent.camera_id,
                  captured_at: lprEvent.captured_at.toISOString(),
                  confidence: lprEvent.confidence
                }
              }]
            }
          );

          if (indexed_success) {
            indexed++;
          } else {
            failed++;
          }
        } catch (error) {
          logger.error(`✗ Failed to index LPR event ${lprEvent.id}: ${error.message}`);
          failed++;
        }
      }

      processedBatches++;
      const processed = Math.min(offset + BATCH_SIZE, totalCount);
      const percent = Math.round((processed / totalCount) * 100);
      console.log(`  ⏳ Batch ${processedBatches}: ${processed}/${totalCount} (${percent}%) - Indexed: ${indexed}, Failed: ${failed}`);
    }

    return { total: totalCount, indexed, failed };
  } catch (error) {
    logger.error('LPR indexing failed:', error.message);
    throw error;
  }
}

async function runIndexing() {
  try {
    console.log('═══════════════════════════════════════════════════════════');
    console.log('  🤖 Smart Security Cam - Batch Indexing Script');
    console.log('═══════════════════════════════════════════════════════════');
    console.log('');

    // Connect to database
    await sequelize.authenticate();
    logger.info('✓ Database connected');

    // Index detection events
    const detectionResults = await indexDetections();

    // Index LPR events
    const lprResults = await indexLprEvents();

    // Summary
    console.log('');
    console.log('═══════════════════════════════════════════════════════════');
    console.log('  📊 Indexing Summary');
    console.log('═══════════════════════════════════════════════════════════');
    console.log(`Detection Events:`);
    console.log(`  Total:   ${detectionResults.total}`);
    console.log(`  Indexed: ${detectionResults.indexed} ✓`);
    console.log(`  Failed:  ${detectionResults.failed} ✗`);
    console.log('');
    console.log(`LPR Events:`);
    console.log(`  Total:   ${lprResults.total}`);
    console.log(`  Indexed: ${lprResults.indexed} ✓`);
    console.log(`  Failed:  ${lprResults.failed} ✗`);
    console.log('');
    console.log(`Overall: ${detectionResults.indexed + lprResults.indexed} records indexed successfully`);
    console.log('═══════════════════════════════════════════════════════════');

    process.exit(0);
  } catch (error) {
    logger.error('Indexing failed:', error.message);
    console.error(error);
    process.exit(1);
  }
}

runIndexing();
