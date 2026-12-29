import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MongoClient } from 'mongodb';

import {
  initialiseGenerationUsage,
  recordGenerationUsage,
  getGenerationUsage
} from '../../dist/apps/api/src/services/generation-usage.js';

const mongo = new MongoClient(process.env.MONGODB_URI);
const db = mongo.db(
  'random_user_api_test_' + randomUUID().replaceAll('-', '')
);

const now = Date.now();
const dayMs = 86400000;

before(async () => {
  await mongo.connect();
  await initialiseGenerationUsage(db);
});

after(async () => {
  try {
    await db.dropDatabase();
  } finally {
    await mongo.close();
  }
});

test('Usage: missing history distinguished from recorded activity', async () => {
  const usage = await getGenerationUsage(db, 'public', now);

  assert.equal(usage.days.length, 7);
  assert.equal(usage.today.recorded, false);
  assert.equal(usage.today.generated, 0);
});

test('Usage: admissions and successful identities are separate', async () => {
  await recordGenerationUsage(db, 'api', 'admitted', { now });
  await recordGenerationUsage(db, 'api', 'generated', {
    now, count: 25, country: 'AU'
  });

  const usage = await getGenerationUsage(db, 'api', now);

  assert.equal(usage.today.admitted, 1);
  assert.equal(usage.today.generated, 25);
  assert.equal(usage.today.countries.AU, 25);
});

test('Usage: failed generation does not inflate success totals', async () => {
  await recordGenerationUsage(db, 'api', 'admitted', { now });
  await recordGenerationUsage(db, 'api', 'failed', {
    now, reason: 'generation'
  });

  const usage = await getGenerationUsage(db, 'api', now);

  assert.equal(usage.today.admitted, 2);
  assert.equal(usage.today.generated, 25);
  assert.equal(usage.today.failed, 1);
});

test('Usage: concurrent rejections counted without client records', async () => {
  await Promise.all(
    Array.from({ length: 50 }, () =>
      recordGenerationUsage(db, 'public', 'rejected', {
        now, reason: 'quota', country: 'AU'
      })
    )
  );

  const usage = await getGenerationUsage(db, 'public', now);

  assert.equal(usage.today.rejected, 50);
  assert.equal(usage.today.generated, 0);

  const records = await db.collection('generation_usage')
    .find({ channel: 'public' }).toArray();

  assert.equal(records.length, 1);
  assert.equal(records[0].reasons.quota, 50);
});

test('Usage: administrator activity isolated from API activity', async () => {
  await recordGenerationUsage(db, 'administrator', 'admitted', { now });
  await recordGenerationUsage(db, 'administrator', 'generated', {
    now, count: 10, country: 'GB'
  });

  const usage = await getGenerationUsage(db, 'administrator', now);

  assert.equal(usage.today.generated, 10);
  assert.equal(usage.today.countries.GB, 10);

  const api = await getGenerationUsage(db, 'api', now);
  assert.equal(api.today.generated, 25);
});

test('Usage: seven-day window excludes older records', async () => {
  await recordGenerationUsage(db, 'administrator', 'generated', {
    now: now - dayMs, count: 5, country: 'US'
  });

  await recordGenerationUsage(db, 'administrator', 'generated', {
    now: now - 7 * dayMs, count: 100, country: 'US'
  });

  const usage = await getGenerationUsage(db, 'administrator', now);

  assert.equal(usage.sevenDays.generated, 15);
  assert.equal(usage.sevenDays.countries.US, 5);
});

test('Usage: expired records excluded before TTL cleanup', async () => {
  await recordGenerationUsage(db, 'public', 'generated', {
    now: now - 3 * dayMs,
    retentionDays: 1,
    count: 1,
    country: 'AU'
  });

  const usage = await getGenerationUsage(db, 'public', now);

  assert.equal(usage.sevenDays.generated, 0);
});

test('Usage: TTL index configured', async () => {
  const indexes = await db.collection('generation_usage').indexes();

  assert.ok(indexes.some(index =>
    index.key.expiresAt === 1 &&
    index.expireAfterSeconds === 0
  ));
});

test('Usage: retention changes reconcile existing public records', async () => {
  const {
    publicDefaults,
    savePublicSettings
  } = await import(
    '../../dist/apps/api/src/services/public-settings.js'
  );

  const {
    consumePublicQuota
  } = await import(
    '../../dist/apps/api/src/services/public-quota.js'
  );

  const time = Math.floor(now / dayMs) * dayMs + 1000;
  const date = new Date(time).toISOString().slice(0, 10);
  const secret = randomUUID() + randomUUID();

  const policy = {
    ...publicDefaults,
    requestsPerMinute: 1,
    retentionDays: 30
  };

  await savePublicSettings(db, policy);

  const admitted = await consumePublicQuota(
    db, 'retention-client', 'AU', policy, secret, time
  );

  assert.equal(admitted.allowed, true);

  await recordGenerationUsage(db, 'public', 'generated', {
    now: time,
    country: 'AU',
    retentionDays: 30
  });

  const updated = await savePublicSettings(db, {
    ...policy,
    retentionDays: 7
  });

  const expectedExpiry =
    Math.floor(time / dayMs) * dayMs + 8 * dayMs;

  const quota = await db.collection('public_generation_usage')
    .findOne({ _id: date });

  const usage = await db.collection('generation_usage')
    .findOne({ _id: `public:${date}` });

  assert.equal(quota.expiresAt.getTime(), expectedExpiry);
  assert.equal(usage.expiresAt.getTime(), expectedExpiry);

  const denied = await consumePublicQuota(
    db, 'retention-client', 'AU', updated, secret, time
  );

  assert.equal(denied.allowed, false);

  // A delayed accounting update must not restore the old expiry.
  await recordGenerationUsage(db, 'public', 'generated', {
    now: time,
    country: 'AU',
    retentionDays: 30
  });

  const after = await db.collection('generation_usage')
    .findOne({ _id: `public:${date}` });

  assert.equal(after.expiresAt.getTime(), expectedExpiry);
});

test('Concurrent first writes preserve all generation outcomes', async () => {
  const { MongoClient } = await import('mongodb');
  const { randomUUID } = await import('node:crypto');
  const {
    initialiseGenerationUsage,
    recordGenerationUsage
  } = await import(
    '../../dist/apps/api/src/services/generation-usage.js'
  );

  const client = new MongoClient(process.env.MONGODB_URI);
  const database = client.db(
    `usage_concurrency_${randomUUID().replaceAll('-', '')}`
  );

  try {
    await client.connect();
    await initialiseGenerationUsage(database);

    const now = Date.now();

    await Promise.all(
      Array.from({ length: 100 }, () =>
        recordGenerationUsage(database, 'api', 'generated', {
          country: 'AU',
          count: 5,
          now
        })
      )
    );

    const records = await database.collection('generation_usage')
      .find({ channel: 'api' }).toArray();

    assert.equal(records.length, 1);
    assert.equal(records[0].generated, 500);
    assert.equal(records[0].countries.AU, 500);
  } finally {
    await database.dropDatabase();
    await client.close();
  }
});

test('Request timestamp keeps admission and outcome on the same UTC day', async () => {
  const { MongoClient } = await import('mongodb');
  const { randomUUID } = await import('node:crypto');
  const {
    initialiseGenerationUsage,
    recordGenerationUsage
  } = await import(
    '../../dist/apps/api/src/services/generation-usage.js'
  );

  const client = new MongoClient(process.env.MONGODB_URI);
  const database = client.db(
    `usage_midnight_${randomUUID().replaceAll('-', '')}`
  );

  try {
    await client.connect();
    await initialiseGenerationUsage(database);

    const midnight = Math.floor(Date.now() / 86400000) * 86400000;
    const now = midnight - 1;

    await recordGenerationUsage(database, 'api', 'admitted', {
      now
    });

    await recordGenerationUsage(database, 'api', 'generated', {
      now,
      country: 'GB',
      count: 10
    });

    const records = await database.collection('generation_usage')
      .find({ channel: 'api' }).toArray();

    assert.equal(records.length, 1);
    assert.equal(records[0].admitted, 1);
    assert.equal(records[0].generated, 10);
    assert.equal(records[0].countries.GB, 10);
    assert.equal(
      records[0].date,
      new Date(now).toISOString().slice(0, 10)
    );
  } finally {
    await database.dropDatabase();
    await client.close();
  }
});

test('Retention recovery enforces policy despite stale expiry metadata', async () => {
  const {
    publicDefaults,
    savePublicSettings,
    reconcilePublicRetention
  } = await import(
    '../../dist/apps/api/src/services/public-settings.js'
  );

  const { getPublicUsage } = await import(
    '../../dist/apps/api/src/services/public-usage.js'
  );

  const client = new MongoClient(process.env.MONGODB_URI);
  const database = client.db(
    `retention_recovery_${randomUUID().replaceAll('-', '')}`
  );

  try {
    await client.connect();

    const current = Date.now();
    const today = Math.floor(current / dayMs) * dayMs;
    const historical = today - 3 * dayMs;
    const date = new Date(historical).toISOString().slice(0, 10);
    const futureExpiry = new Date(today + 30 * dayMs);

    await savePublicSettings(database, {
      ...publicDefaults,
      retentionDays: 1
    });

    await database.collection('generation_usage').insertOne({
      _id: `public:${date}`,
      date,
      channel: 'public',
      generated: 5,
      countries: { AU: 5 },
      expiresAt: futureExpiry
    });

    await database.collection('public_generation_usage').insertOne({
      _id: date,
      total: 5,
      rejected: 0,
      clients: {},
      countries: { AU: 5 },
      expiresAt: futureExpiry
    });

    const usage = await getGenerationUsage(
      database, 'public', current
    );

    const quota = await getPublicUsage(database, current);

    assert.equal(usage.sevenDays.generated, 0);
    assert.equal(quota.sevenDays.generated, 0);

    await reconcilePublicRetention(database);

    const expectedExpiry = historical + 2 * dayMs;

    for (const [name, id] of [
      ['generation_usage', `public:${date}`],
      ['public_generation_usage', date]
    ]) {
      const record = await database.collection(name)
        .findOne({ _id: id });

      assert.equal(
        record.expiresAt.getTime(),
        expectedExpiry
      );
    }

    // Increasing retention must not revive expired records.
    await savePublicSettings(database, {
      ...publicDefaults,
      retentionDays: 30
    });

    const after = await getGenerationUsage(
      database, 'public', current
    );

    assert.equal(after.sevenDays.generated, 0);
  } finally {
    await database.dropDatabase();
    await client.close();
  }
});
