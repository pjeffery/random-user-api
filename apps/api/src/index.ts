import { accountRouter } from './routes/account.js';
import { accountCredentialsRouter } from './routes/account-credentials.js';
import { reconcilePublicRetention } from './services/public-settings.js';
import { parseTrustedProxies } from './services/trusted-proxies.js';
import { jsonErrors } from './middleware/errors.js';
import { generationUsageRouter } from './routes/generation-usage.js';
import { initialiseGenerationUsage } from './services/generation-usage.js';
import { publicUsageRouter } from './routes/public-usage.js';
import { publicRouter } from './routes/public.js';
import { publicSettingsRouter } from './routes/public-settings.js';
import { initialisePublicQuota } from './services/public-quota.js';
import { initialiseLoginThrottle } from './services/login-throttle.js';
import { administratorsRouter } from './routes/administrators.js';
import { initialiseAdministrators } from './services/administrators.js';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import 'dotenv/config';
import {
  securityHeaders,
  protectBrowserOrigin,
  protectAdministratorMutation,
  limitOperatorLogin
} from './middleware/security.js';
import { openapiRouter } from './routes/openapi.js';
import { settingsRouter } from './routes/settings.js';
import express from 'express';
import cookieParser from 'cookie-parser';
import { operatorRouter } from './routes/operator.js';
import { operatorUsersRouter } from './routes/operator-users.js';
import { initialiseSessions } from './services/operator-sessions.js';
import { usersRouter } from './routes/users.js';
import { tokensRouter } from './routes/tokens.js';
import { initialiseTokens } from './services/tokens.js';
import { MongoClient } from 'mongodb';

const app = express();

const trustedProxies = parseTrustedProxies(
  process.env.TRUSTED_PROXY_CIDRS ?? '',
  process.env.NODE_ENV === 'production'
);

app.set(
  'trust proxy',
  trustedProxies.length > 0 ? trustedProxies : false
);
const port = Number(process.env.PORT ?? 3000);
const uri = process.env.MONGODB_URI;

if (!uri) {
  throw new Error('MONGODB_URI is required');
}

if (!process.env.OPERATOR_TOKEN ||
    process.env.OPERATOR_TOKEN.length < 32) {
  throw new Error('A strong OPERATOR_TOKEN is required');
}

if (process.env.NODE_ENV === 'production' &&
    !process.env.ALLOWED_ORIGINS) {
  throw new Error('ALLOWED_ORIGINS is required in production');
}

const publicQuotaSecret = process.env.PUBLIC_QUOTA_SECRET;

if (!publicQuotaSecret || publicQuotaSecret.length < 32) {
  throw new Error('A strong PUBLIC_QUOTA_SECRET is required');
}

const mongo = new MongoClient(uri, {
  serverSelectionTimeoutMS: 5000
});

app.disable('x-powered-by');
app.use(securityHeaders);
app.use(express.json({ limit: '32kb' }));
app.use(cookieParser());
const db = mongo.db(process.env.MONGODB_DATABASE);

await initialiseTokens(db);
await initialiseAdministrators(db);
await initialiseLoginThrottle(db);
await initialisePublicQuota(db);
await initialiseGenerationUsage(db);

await reconcilePublicRetention(db);

let retentionRunning = false;

const retentionTimer = setInterval(async () => {
  if (retentionRunning) return;

  retentionRunning = true;

  try {
    await reconcilePublicRetention(db);
  } catch {
    console.error('Public usage retention reconciliation failed');
  } finally {
    retentionRunning = false;
  }
}, 5 * 60 * 1000);

retentionTimer.unref();


await initialiseSessions(db);
app.use('/api/v1/admin', protectBrowserOrigin);
app.use('/api/v1/admin', protectAdministratorMutation);
app.use('/api/v1/admin/settings', settingsRouter(db));
app.use('/api/v1/admin/public-settings', publicSettingsRouter(db));
app.use('/api/v1/admin/public-usage', publicUsageRouter(db));
app.use('/api/v1/admin/generation-usage', generationUsageRouter(db));





app.post('/api/v1/admin/auth/login', limitOperatorLogin(db, publicQuotaSecret));
app.use('/api/v1/admin/auth', operatorRouter(db));
app.use('/api/v1/admin/administrators', administratorsRouter(db));
app.use('/api/v1/admin/generate', operatorUsersRouter(db));

app.use('/api/v1/openapi.json', openapiRouter());
app.use('/api/v1/users', usersRouter(db));



app.use('/api/v1/public', protectBrowserOrigin);
app.use('/api/v1/public', publicRouter(db, publicQuotaSecret));

app.use('/api/v1/admin/tokens', tokensRouter(db));

app.use(
  '/api/v1/admin/account/credentials',
  accountCredentialsRouter(db)
);

app.use('/api/v1/admin/account', accountRouter(db));


app.get('/health/live', (_req, res) => {
  res.json({ status: 'ok' });
});

app.get('/health/ready', async (_req, res) => {
  try {
    await mongo.db(process.env.MONGODB_DATABASE)
      .command({ ping: 1 });

    res.json({
      status: 'ready',
      database: 'connected'
    });
  } catch {
    res.status(503).json({
      status: 'unavailable',
      database: 'disconnected'
    });
  }
});

// Unknown API routes must never return the frontend.
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

app.use('/health', (_req, res) => {
  res.status(404).json({ error: 'Health endpoint not found' });
});

if (process.env.NODE_ENV === 'production') {
  const webRoot = resolve(
    process.env.WEB_ROOT ?? 'apps/web/dist'
  );

  const indexFile = resolve(webRoot, 'index.html');

  if (!existsSync(indexFile)) {
    throw new Error('Production frontend build is missing');
  }

  app.use(express.static(webRoot, { index: false }));

  app.get(/.*/, (_req, res) => {
    res.sendFile(indexFile);
  });
}

app.use(jsonErrors);

const server = app.listen(port, process.env.HOST ?? '127.0.0.1', () => {
  console.log(`Random User API listening on port ${port}`);
});

async function shutdown() {
  clearInterval(retentionTimer);
  server.close(async () => {
    await mongo.close();
    process.exit(0);
  });
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
