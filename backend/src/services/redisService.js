const Redis = require('ioredis');

const redis = new Redis({
  host: process.env.REDIS_HOST || 'redis',
  port: parseInt(process.env.REDIS_PORT, 10) || 6379,
  lazyConnect: true,
});

redis.on('error', (err) => console.warn('[Redis]', err.message));

module.exports = redis;
