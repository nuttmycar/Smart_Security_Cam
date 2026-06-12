/**
 * Database Migration: Add Search Index Columns
 * Adds search_caption, search_tags, and search_indexed_at to detection_events and lpr_events tables
 * 
 * Usage: Run manually on database or execute via migration tool
 */

const logger = require('../utils/logger');

async function runMigration(sequelize) {
  const queryInterface = sequelize.getQueryInterface();

  try {
    logger.info('Starting migration: Add search index columns...');

    // Add columns to detection_events table
    logger.info('Adding columns to detection_events table...');
    
    const tableInfo = await queryInterface.describeTable('detection_events');
    
    if (!tableInfo.search_caption) {
      await queryInterface.addColumn('detection_events', 'search_caption', {
        type: 'VARCHAR(500)',
        allowNull: true,
        comment: 'AI-generated caption for search'
      });
      logger.info('✓ Added search_caption to detection_events');
    }

    if (!tableInfo.search_tags) {
      await queryInterface.addColumn('detection_events', 'search_tags', {
        type: 'JSON',
        allowNull: true,
        comment: 'Extracted attributes {color, cloth_type, vehicle_type, etc}'
      });
      logger.info('✓ Added search_tags to detection_events');
    }

    if (!tableInfo.search_indexed_at) {
      await queryInterface.addColumn('detection_events', 'search_indexed_at', {
        type: 'DATETIME(3)',
        allowNull: true,
        comment: 'Timestamp when indexed to Qdrant'
      });
      logger.info('✓ Added search_indexed_at to detection_events');
      
      // Create index on search_indexed_at for query optimization
      await queryInterface.addIndex('detection_events', ['search_indexed_at'], {
        name: 'idx_detection_search_indexed_at'
      });
      logger.info('✓ Created index on search_indexed_at');
    }

    // Add columns to lpr_events table
    logger.info('Adding columns to lpr_events table...');
    
    const lprTableInfo = await queryInterface.describeTable('lpr_events');

    if (!lprTableInfo.search_caption) {
      await queryInterface.addColumn('lpr_events', 'search_caption', {
        type: 'VARCHAR(500)',
        allowNull: true,
        comment: 'AI-generated caption for search'
      });
      logger.info('✓ Added search_caption to lpr_events');
    }

    if (!lprTableInfo.search_tags) {
      await queryInterface.addColumn('lpr_events', 'search_tags', {
        type: 'JSON',
        allowNull: true,
        comment: 'Extracted attributes {color, vehicle_type, etc}'
      });
      logger.info('✓ Added search_tags to lpr_events');
    }

    if (!lprTableInfo.search_indexed_at) {
      await queryInterface.addColumn('lpr_events', 'search_indexed_at', {
        type: 'DATETIME(3)',
        allowNull: true,
        comment: 'Timestamp when indexed to Qdrant'
      });
      logger.info('✓ Added search_indexed_at to lpr_events');
      
      // Create index on search_indexed_at for query optimization
      await queryInterface.addIndex('lpr_events', ['search_indexed_at'], {
        name: 'idx_lpr_search_indexed_at'
      });
      logger.info('✓ Created index on search_indexed_at');
    }

    logger.info('✓ Migration completed successfully!');
    return { success: true, message: 'Migration completed' };
  } catch (error) {
    logger.error('Migration failed:', error.message);
    throw error;
  }
}

module.exports = { runMigration };
