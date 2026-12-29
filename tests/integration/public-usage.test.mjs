import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { MongoClient } from 'mongodb';

import {
  getPublicUsage
} from '../../dist/apps/api/src/services/public-usage.js';

import {
  initialisePublicQuota,
  consumePublicQuota
} from '../../dist/apps/api/src/services/public-quota.js';

import {
  getPublicSettings
} from '../../dist/apps/api/src/services/public-settings.js';

const mongo = new MongoClient(process.env.MONGODB_URI);

const db = mongo.db(
  'random_user_api_test_' + randomUUID().replaceAll('-', '')
);

const secret = randomBytes(32).toString('hex');
const dayMs = 86400000;
const now = Math.floor(Date.now() / dayMs) * dayMs + 1000;

let policy;

before(async () => {
  await mongo.connect();
  await initialisePublicQuota(db);

  policy = {
    ...await getPublicSettings(db),
    requestsPerMinute: 2
  };
});

after(async () => {
  try {
    await db.dropDatabase();
  } finally {
    await mongo.close();
  }
});

test('Usage: empty database returns seven zero-filled days', async () => {
  const usage = await getPublicUsage(db, now);

  assert.equal(usage.days.length, 7);
  assert.equal(usage.today.generated, 0);
  assert.equal(usage.today.rejected, 0);
  assert.equal(usage.today.remaining, 10000);
  assert.equal(usage.sevenDays.generated, 0);
});

test('Usage: generation and concurrent rejection totals', async () => {
  const results = await Promise.all(
    Array.from({ length: 12 }, () =>
      consumePublicQuota(
        db, 'client-a', 'AU', policy, secret, now
      )
    )
  );

  assert.equal(results.filter(r => r.allowed).length, 2);

  const usage = await getPublicUsage(db, now);

  assert.equal(usage.today.generated, 2);
  assert.equal(usage.today.rejected, 10);
  assert.equal(usage.today.remaining, 9998);
  assert.equal(usage.today.countries.AU, 2);
});

test('Usage: historical totals and country breakdown', async () => {
  await consumePublicQuota(
    db, 'client-b', 'GB', policy, secret, now - dayMs
  );

  await consumePublicQuota(
    db, 'client-c', 'US', policy, secret, now - 2 * dayMs
  );

  const usage = await getPublicUsage(db, now);

  assert.equal(usage.sevenDays.generated, 4);
  assert.equal(usage.sevenDays.rejected, 10);

  assert.deepEqual(
    usage.sevenDays.countries,
    { AU: 2, GB: 1, US: 1 }
  );
});

test('Usage: excludes records outside seven-day window', async () => {
  await consumePublicQuota(
    db, 'old-client', 'AU', policy, secret, now - 7 * dayMs
  );

  const usage = await getPublicUsage(db, now);

  assert.equal(usage.sevenDays.generated, 4);
});

test('Usage: does not disclose client identifiers', async () => {
  const usage = await getPublicUsage(db, now);
  const serialised = JSON.stringify(usage);

  assert.equal(serialised.includes('"clients"'), false);
  assert.equal(serialised.includes('client-a'), false);
  assert.equal(serialised.includes(secret), false);
});

test('Usage: reports next UTC reset', async () => {
  const usage = await getPublicUsage(db, now);

  assert.equal(
    usage.nextReset,
    new Date(Math.floor(now / dayMs) * dayMs + dayMs).toISOString()
  );
});
