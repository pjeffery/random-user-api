import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { MongoClient } from 'mongodb';

import {
  initialisePublicQuota,
  consumePublicQuota
} from '../../dist/apps/api/src/services/public-quota.js';

import {
  publicDefaults,
  getPublicSettings,
  savePublicSettings,
  publicSettingsSchema
} from '../../dist/apps/api/src/services/public-settings.js';

const mongo = new MongoClient(process.env.MONGODB_URI);

const name = 'random_user_api_test_' +
  randomUUID().replaceAll('-', '');

const db = mongo.db(name);
const secret = randomBytes(32).toString('hex');
const dayMs = 86400000;
const now = Math.floor(Date.now() / dayMs) * dayMs + 1000;

const policy = {
  ...publicDefaults,
  requestsPerMinute: 3,
  requestsPerDay: 5,
  globalDailyLimit: 20
};

const consume = (client, time = now, settings = policy) =>
  consumePublicQuota(db, client, 'AU', settings, secret, time);

before(async () => {
  await mongo.connect();
  await initialisePublicQuota(db);
});

after(async () => {
  try {
    await db.dropDatabase();
  } finally {
    await mongo.close();
  }
});

test('Public settings: defaults available', async () => {
  assert.deepEqual(await getPublicSettings(db), publicDefaults);
});

test('Public settings: configuration persists', async () => {
  await savePublicSettings(db, policy);
  assert.deepEqual(await getPublicSettings(db), policy);
});

test('Public settings: invalid limits rejected', () => {
  assert.equal(publicSettingsSchema.safeParse({
    ...policy,
    requestsPerMinute: 10,
    requestsPerDay: 5
  }).success, false);

  assert.equal(publicSettingsSchema.safeParse({
    ...policy,
    globalDailyLimit: 10001
  }).success, false);
});

test('Public quota: concurrent minute limit enforced', async () => {
  const results = await Promise.all(
    Array.from({ length: 20 }, () => consume('client-a'))
  );

  assert.equal(results.filter(r => r.allowed).length, 3);
  assert.equal(results.filter(r => !r.allowed).length, 17);

  for (const result of results.filter(r => !r.allowed)) {
    assert.equal(result.retryAfter, 59);
  }
});

test('Public quota: minute rollover restores allowance', async () => {
  assert.equal((await consume('client-a', now + 60000)).allowed, true);
  assert.equal((await consume('client-a', now + 60000)).allowed, true);
});

test('Public quota: daily client limit enforced', async () => {
  const result = await consume('client-a', now + 120000);

  assert.equal(result.allowed, false);
  assert.ok(result.retryAfter > 60);
});

test('Public quota: independent clients isolated', async () => {
  assert.equal((await consume('client-b')).allowed, true);
});

test('Public quota: counters persist across connections', async () => {
  const second = new MongoClient(process.env.MONGODB_URI);

  try {
    await second.connect();

    const result = await consumePublicQuota(
      second.db(name),
      'client-a',
      'AU',
      policy,
      secret,
      now + 180000
    );

    assert.equal(result.allowed, false);
  } finally {
    await second.close();
  }
});

test('Public quota: concurrent global limit enforced', async () => {
  const results = await Promise.all(
    Array.from({ length: 40 }, (_, i) =>
      consume(`global-client-${i}`)
    )
  );

  // Six requests were admitted by previous tests.
  assert.equal(results.filter(r => r.allowed).length, 14);

  const record = await db.collection('public_generation_usage')
    .findOne({ _id: new Date(now).toISOString().slice(0, 10) });

  assert.equal(record.total, 20);
  assert.equal(record.countries.AU, 20);
});

test('Public quota: new UTC day restores allowance', async () => {
  assert.equal(
    (await consume('client-a', now + dayMs)).allowed,
    true
  );
});

test('Public quota: no raw client identifiers retained', async () => {
  const records = await db
    .collection('public_generation_usage')
    .find({})
    .toArray();

  for (const record of records) {
    for (const key of Object.keys(record.clients)) {
      assert.match(key, /^[a-f0-9]{64}$/);
    }

    assert.equal(JSON.stringify(record).includes('client-a'), false);
  }
});

test('Public quota: automatic retention configured', async () => {
  const indexes = await db
    .collection('public_generation_usage')
    .indexes();

  assert.ok(indexes.some(index =>
    index.key.expiresAt === 1 &&
    index.expireAfterSeconds === 0
  ));
});

test('Public quota: delayed requests cannot rewind minute counters', async () => {
  const time = now + 2 * dayMs;
  const client = 'delayed-request-client';

  const settings = {
    ...policy,
    requestsPerMinute: 2,
    requestsPerDay: 100
  };

  assert.equal(
    (await consume(client, time, settings)).allowed,
    true
  );

  assert.equal(
    (await consume(client, time + 60000, settings)).allowed,
    true
  );

  const delayed = await consume(client, time, settings);

  assert.equal(delayed.allowed, false);
  assert.equal(delayed.retryAfter, 119);

  assert.equal(
    (await consume(client, time + 60000, settings)).allowed,
    true
  );

  assert.equal(
    (await consume(client, time + 60000, settings)).allowed,
    false
  );

  assert.equal(
    (await consume(client, time + 120000, settings)).allowed,
    true
  );
});
