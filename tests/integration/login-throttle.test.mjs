import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes, createHmac, createHash } from 'node:crypto';
import { MongoClient } from 'mongodb';

import {
  initialiseLoginThrottle,
  consumeLoginAttempt
} from '../../dist/apps/api/src/services/login-throttle.js';

const mongo = new MongoClient(process.env.MONGODB_URI);
const name = 'random_user_api_test_' +
  randomUUID().replaceAll('-', '');

const db = mongo.db(name);
const secret = randomBytes(32).toString('hex');
const windowMs = 15 * 60 * 1000;
const now = Math.floor(Date.now() / windowMs) * windowMs + 1000;

before(async () => {
  await mongo.connect();
  await initialiseLoginThrottle(db);
});

after(async () => {
  try {
    await db.dropDatabase();
  } finally {
    await mongo.close();
  }
});

test('Login throttle: first ten attempts permitted', async () => {
  for (let i = 0; i < 10; i++) {
    const result = await consumeLoginAttempt(db, 'client-a', secret, now);
    assert.equal(result.allowed, true);
  }

  const result = await consumeLoginAttempt(db, 'client-a', secret, now);

  assert.equal(result.allowed, false);
  assert.equal(result.retryAfter, 899);
});

test('Login throttle: independent clients isolated', async () => {
  const result = await consumeLoginAttempt(db, 'client-b', secret, now);
  assert.equal(result.allowed, true);
});

test('Login throttle: concurrent attempts cannot exceed limit', async () => {
  const results = await Promise.all(
    Array.from({ length: 25 }, () =>
      consumeLoginAttempt(db, 'client-c', secret, now)
    )
  );

  assert.equal(results.filter(r => r.allowed).length, 10);
  assert.equal(results.filter(r => !r.allowed).length, 15);
});

test('Login throttle: counters persist across database connections', async () => {
  const second = new MongoClient(process.env.MONGODB_URI);

  try {
    await second.connect();

    const result = await consumeLoginAttempt(
      second.db(name), 'client-a', secret, now
    );

    assert.equal(result.allowed, false);
  } finally {
    await second.close();
  }
});

test('Login throttle: new window restores allowance', async () => {
  const result = await consumeLoginAttempt(
    db, 'client-a', secret, now + windowMs
  );

  assert.equal(result.allowed, true);
});

test('Login throttle: expired counters have TTL index', async () => {
  const indexes = await db
    .collection('administrator_login_limits')
    .indexes();

  assert.ok(indexes.some(index =>
    index.key.expiresAt === 1 &&
    index.expireAfterSeconds === 0
  ));
});


test('Login throttle: client identifiers use domain-separated HMAC', async () => {
  const client = '192.0.2.42';
  const window = Math.floor(now / windowMs);

  await consumeLoginAttempt(db, client, secret, now);

  const expected = createHmac('sha256', secret)
    .update(`administrator-login:${window}:${client}`)
    .digest('hex');

  const legacy = createHash('sha256')
    .update(`${window}:${client}`)
    .digest('hex');

  const counters = db.collection('administrator_login_limits');

  const record = await counters.findOne({ _id: expected });

  assert.ok(record);
  assert.equal(record.attempts, 1);
  assert.equal(await counters.findOne({ _id: legacy }), null);
  assert.equal(JSON.stringify(record).includes(client), false);
  assert.equal(JSON.stringify(record).includes(secret), false);
});

test('Login throttle: different secrets produce different identifiers', async () => {
  const client = '192.0.2.43';
  const secondSecret = randomBytes(32).toString('hex');

  for (let i = 0; i < 10; i++) {
    assert.equal(
      (await consumeLoginAttempt(db, client, secret, now)).allowed,
      true
    );
  }

  assert.equal(
    (await consumeLoginAttempt(db, client, secret, now)).allowed,
    false
  );

  assert.equal(
    (await consumeLoginAttempt(db, client, secondSecret, now)).allowed,
    true
  );
});
