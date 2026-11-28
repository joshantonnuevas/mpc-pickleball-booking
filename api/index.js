// Vercel entry point. Every /api/* request is routed here (see vercel.json) and
// handled by the same Express app used locally. The React app is served by
// Vercel's CDN from dist/. The database connection pool is created once per
// warm function instance and reused between requests.
import { openDb } from '../server/db/index.js';
import { createApp } from '../server/app.js';

const app = createApp(openDb());
export default app;
