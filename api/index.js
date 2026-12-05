// Vercel entry point. Pages in public/ are served by Vercel itself; this answers /api/*.
import { createHandler } from '../server.js';
import { redisStore } from '../store.js';

const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const secret = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

export default createHandler(url && secret ? redisStore(url, secret) : null);
