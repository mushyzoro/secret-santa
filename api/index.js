// Vercel entry point. Pages in public/ are served by Vercel itself; this answers /api/*.
import { createHandler } from '../server.js';
import { supabaseStore } from '../store.js';

const url = process.env.SUPABASE_URL;
const secret = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;

export default createHandler(url && secret ? supabaseStore(url, secret) : null);
