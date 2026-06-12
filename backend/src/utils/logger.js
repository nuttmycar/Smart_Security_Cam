/**
 * Logger Utility
 * Simple logging helper for backend services
 */

const isDev = process.env.NODE_ENV !== 'production';

function log(level, message, data) {
  const timestamp = new Date().toISOString();
  const prefix = `[${timestamp}] [${level}]`;
  
  if (data) {
    console.log(`${prefix}`, message, data);
  } else {
    console.log(`${prefix}`, message);
  }
}

module.exports = {
  info: (msg, data) => log('INFO', msg, data),
  warn: (msg, data) => log('WARN', msg, data),
  error: (msg, data) => log('ERROR', msg, data),
  debug: (msg, data) => isDev && log('DEBUG', msg, data)
};
