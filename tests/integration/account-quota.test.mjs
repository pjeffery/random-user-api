import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';

import {
  initialiseAdministrators,
  createAdministrator,
  findAdministrator,
  setAdministratorStatus
} from '../../dist/apps/api/src/services/administrators.js';

import {
  consumeAccountQuota,
  getAccountQuota
} from '../../dist/apps/api/src/services/account-quota.js';

import {
  defaults,
  saveSettings
} from '../../dist/apps/api/src/services/service-settings.js';

const client = new MongoClient(process.env.MONGODB_URI);

const db = client.db(
  `account_quota_${randomUUID().replaceAll('-', '')}`
);

const password = randomUUID() + randomUUID();
const day = Date.UTC(2026, 11, 29, 12);
const tomorrow = day + 86400000;

let alice;
let bob;
let admin;

before(async () => {
  await client.connect();
  await initialiseAdministrators(db);

  await saveSettings(db, {
    ...defaults,
    defaultRequestLimit: 10,
    defaultUserLimit: 100
  });

  async function account(username, role) {
    return new ObjectId(
      (await createAdministrator(
        db, username, password, role
      )).id
    );
  }

  admin = await account('platform-admin', 'platform-admin');
  alice = await account('alice', 'user');
  bob = await account('bob', 'user');
});

after(async () => {
  try {
    await db.dropDatabase();
  } finally {
    await client.close();
  }
});

test('Account quota: concurrent admission cannot exceed allowance', async () => {
  const results = await Promise.all(
    Array.from({ length: 50 }, () =>
      consumeAccountQuota(db, alice, 10, day)
    )
  );

  assert.equal(results.filter(Boolean).length, 10);

  const quota = await getAccountQuota(db, alice, day);

  assert.equal(quota.requests.used, 10);
  assert.equal(quota.identities.used, 100);
  assert.equal(quota.requests.remaining, 0);
  assert.equal(quota.identities.remaining, 0);
});

test('Account quota: exhausted allowance rejects further generation', async () => {
  assert.equal(
    await consumeAccountQuota(db, alice, 1, day),
    false
  );
});

test('Account quota: accounts have independent allowances', async () => {
  assert.equal(
    await consumeAccountQuota(db, bob, 25, day),
    true
  );

  const quota = await getAccountQuota(db, bob, day);

  assert.equal(quota.requests.used, 1);
  assert.equal(quota.identities.used, 25);
});

test('Account quota: identity limit enforced independently', async () => {
  assert.equal(
    await consumeAccountQuota(db, bob, 76, day),
    false
  );

  assert.equal(
    await consumeAccountQuota(db, bob, 75, day),
    true
  );
});

test('Account quota: platform administrator excluded from user quota', async () => {
  assert.equal(
    await consumeAccountQuota(db, admin, 1, day),
    false
  );
});

test('Account quota: next UTC day resets allowance', async () => {
  assert.equal(
    await consumeAccountQuota(db, alice, 5, tomorrow),
    true
  );

  const quota = await getAccountQuota(db, alice, tomorrow);

  assert.equal(quota.requests.used, 1);
  assert.equal(quota.identities.used, 5);
});

test('Account quota: delayed previous-day request cannot rewind counters', async () => {
  assert.equal(
    await consumeAccountQuota(db, alice, 1, day),
    false
  );

  const quota = await getAccountQuota(db, alice, tomorrow);

  assert.equal(quota.identities.used, 5);
});

test('Account quota: disabled owner cannot consume allowance', async () => {
  const account = await findAdministrator(db, alice);

  assert.equal(await setAdministratorStatus(
    db, alice, account.credentialVersion, false
  ), true);

  assert.equal(
    await consumeAccountQuota(db, alice, 1, tomorrow),
    false
  );
});

test('Account quota: re-enabling account preserves consumption', async () => {
  const account = await findAdministrator(db, alice);

  assert.equal(await setAdministratorStatus(
    db, alice, account.credentialVersion, true
  ), true);

  const quota = await getAccountQuota(db, alice, tomorrow);

  assert.equal(quota.requests.used, 1);
  assert.equal(quota.identities.used, 5);
});

test('Account quota: invalid consumption rejected', async () => {
  for (const count of [0, -1, 1.5, Infinity, NaN]) {
    await assert.rejects(
      consumeAccountQuota(db, alice, count, tomorrow),
      /Invalid account consumption count/
    );
  }
});

test('Account quota: administrator can inspect disabled account usage', async () => {
  const account = await findAdministrator(db, alice);

  assert.equal(await setAdministratorStatus(
    db, alice, account.credentialVersion, false
  ), true);

  assert.equal(
    await getAccountQuota(db, alice, tomorrow),
    null
  );

  const quota = await getAccountQuota(
    db, alice, tomorrow, true
  );

  assert.ok(quota);
  assert.equal(quota.requests.used, 1);
  assert.equal(quota.identities.used, 5);
});

test('Account quota: administrator inspection does not enable consumption', async () => {
  assert.equal(
    await consumeAccountQuota(db, alice, 1, tomorrow),
    false
  );

  assert.equal(
    await getAccountQuota(db, admin, tomorrow, true),
    null
  );
});
