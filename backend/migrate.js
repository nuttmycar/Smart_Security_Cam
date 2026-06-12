#!/usr/bin/env node
/**
 * Database Migration Runner
 * Apply pending migrations to the database
 */

require('dotenv').config();
const sequelize = require('./src/config/db');
const { runMigration: addSearchColumns } = require('./src/migrations/addSearchColumns');

async function runMigrations() {
  try {
    console.log('🔄 Running database migrations...');
    
    // Check database connection
    await sequelize.authenticate();
    console.log('✓ Database connection established');

    // Run add search columns migration
    await addSearchColumns(sequelize);

    console.log('✓ All migrations completed successfully!');
    process.exit(0);
  } catch (error) {
    console.error('✗ Migration failed:', error.message);
    process.exit(1);
  }
}

runMigrations();
