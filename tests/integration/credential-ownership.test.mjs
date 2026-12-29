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
  initialiseTokens,
  createToken,
  listTokens,
  revokeToken,
  findActiveToken,
  tokenCollection,
  CredentialLimitExceeded,
  rotateToken,
  consumeQuota
} from '../../dist/apps/api/src/services/tokens.js';

import {
  defaults,
  getSettings,
  saveSettings
} from '../../dist/apps/api/src/services/service-settings.js';

const client = new MongoClient(process.env.MONGODB_URI);

const db = client.db(
  `credential_ownership_${randomUUID().replaceAll('-', '')}`
);

const password = randomUUID() + randomUUID();

let alice;
let bob;
let aliceCredentials;
let bobCredential;
let platformCredential;

function issue(ownerId, name = 'Test credential') {
  return createToken(db, {
    ownerId,
    name,
    requestLimit: 100,
    userLimit: 1000,
    expiresAt: new Date(Date.now() + 86400000)
  });
}

before(async () => {
  await client.connect();
  await initialiseAdministrators(db);
  await initialiseTokens(db);

  await createAdministrator(db, 'platform-admin', password);

  alice = new ObjectId(
    (await createAdministrator(
      db, 'alice', password, 'user'
    )).id
  );

  bob = new ObjectId(
    (await createAdministrator(
      db, 'bob', password, 'user'
    )).id
  );

  platformCredential = await issue(null, 'Platform credential');
  bobCredential = await issue(bob, 'Bob credential');
});

after(async () => {
  try {
    await db.dropDatabase();
  } finally {
    await client.close();
  }
});

test('Credentials: concurrent creation enforces five slots', async () => {
  const results = await Promise.allSettled(
    Array.from({ length: 20 }, (_, i) =>
      issue(alice, `Alice credential ${i}`)
    )
  );

  aliceCredentials = results
    .filter(result => result.status === 'fulfilled')
    .map(result => result.value);

  const rejected = results.filter(
    result => result.status === 'rejected'
  );

  assert.equal(aliceCredentials.length, 5);
  assert.equal(rejected.length, 15);

  for (const result of rejected) {
    assert.ok(result.reason instanceof CredentialLimitExceeded);
  }
});

test('Credentials: owners see only their credentials', async () => {
  const aliceRecords = await listTokens(db, alice);
  const bobRecords = await listTokens(db, bob);

  assert.equal(aliceRecords.length, 5);
  assert.equal(bobRecords.length, 1);

  assert.ok(aliceRecords.every(
    record => record.ownerId.equals(alice)
  ));

  assert.ok(bobRecords.every(
    record => record.ownerId.equals(bob)
  ));
});

test('Credentials: platform listing includes every owner', async () => {
  assert.equal((await listTokens(db)).length, 7);
});

test('Credentials: listings never expose credential hashes', async () => {
  for (const record of await listTokens(db)) {
    assert.equal(Object.hasOwn(record, 'tokenHash'), false);
    assert.equal(Object.hasOwn(record, 'token'), false);
    assert.equal(Object.hasOwn(record, 'slot'), false);
  }
});

test('Credentials: cross-account revocation rejected', async () => {
  assert.equal(
    await revokeToken(db, bobCredential.id, alice),
    false
  );

  assert.ok(await findActiveToken(db, bobCredential.token));
});

test('Credentials: ordinary user cannot revoke platform credential', async () => {
  assert.equal(
    await revokeToken(db, platformCredential.id, alice),
    false
  );

  assert.ok(await findActiveToken(db, platformCredential.token));
});

test('Credentials: revoked credential releases capacity', async () => {
  const original = aliceCredentials[0];

  assert.equal(await revokeToken(db, original.id, alice), true);
  assert.equal(await findActiveToken(db, original.token), null);

  await issue(alice, 'Replacement credential');

  await assert.rejects(
    issue(alice, 'Excess credential'),
    CredentialLimitExceeded
  );
});

test('Credentials: expired credential releases capacity', async () => {
  const original = aliceCredentials[1];

  await tokenCollection(db).updateOne(
    { _id: new ObjectId(original.id) },
    { $set: { expiresAt: new Date(Date.now() - 1000) } }
  );

  assert.equal(await findActiveToken(db, original.token), null);

  await issue(alice, 'Expiry replacement');

  await assert.rejects(
    issue(alice, 'Excess credential'),
    CredentialLimitExceeded
  );
});

test('Credentials: disabled account cannot authenticate through API', async () => {
  const account = await findAdministrator(db, bob);

  assert.equal(await setAdministratorStatus(
    db, bob, account.credentialVersion, false
  ), true);

  assert.equal(
    await findActiveToken(db, bobCredential.token),
    null
  );

  await assert.rejects(issue(bob), /owner is unavailable/);
});

test('Credentials: re-enabling owner restores unrevoked credential', async () => {
  const account = await findAdministrator(db, bob);

  assert.equal(await setAdministratorStatus(
    db, bob, account.credentialVersion, true
  ), true);

  assert.ok(await findActiveToken(db, bobCredential.token));
});

test('Credentials: platform credential remains independent of user accounts', async () => {
  assert.ok(await findActiveToken(db, platformCredential.token));
});

test('Credentials: migration preserves existing ownership', async () => {
  await initialiseTokens(db);
  await initialiseTokens(db);

  assert.equal((await listTokens(db, bob)).length, 1);
  assert.equal((await listTokens(db, alice)).length, 7);
});

test('Rotation: cross-account rotation rejected', async () => {
  assert.equal(
    await rotateToken(db, bobCredential.id, alice),
    null
  );

  assert.ok(await findActiveToken(db, bobCredential.token));
});

test('Rotation: ordinary user cannot rotate platform credential', async () => {
  assert.equal(
    await rotateToken(db, platformCredential.id, alice),
    null
  );
});

test('Rotation: preserves ownership, expiry and consumption', async () => {
  const original = await findActiveToken(db, bobCredential.token);

  assert.equal(await consumeQuota(
    db, original._id, 10, original.tokenHash
  ), true);

  const before = await findActiveToken(db, bobCredential.token);

  const rotated = await rotateToken(db, bobCredential.id, bob);

  assert.ok(rotated);
  assert.equal(rotated.id, bobCredential.id);
  assert.notEqual(rotated.token, bobCredential.token);

  assert.equal(
    await findActiveToken(db, bobCredential.token),
    null
  );

  const after = await findActiveToken(db, rotated.token);

  assert.ok(after);
  assert.ok(after.ownerId.equals(before.ownerId));
  assert.equal(after.slot, before.slot);
  assert.equal(after.requestsUsed, before.requestsUsed);
  assert.equal(after.usersGenerated, before.usersGenerated);
  assert.equal(after.requestLimit, before.requestLimit);
  assert.equal(after.userLimit, before.userLimit);
  assert.equal(
    after.expiresAt.getTime(),
    before.expiresAt.getTime()
  );

  assert.equal(await consumeQuota(
    db, before._id, 1, before.tokenHash
  ), false);

  bobCredential = rotated;
});

test('Rotation: revoked credential cannot be rotated', async () => {
  assert.equal(
    await rotateToken(db, aliceCredentials[0].id, alice),
    null
  );
});

test('Rotation: expired credential cannot be rotated', async () => {
  assert.equal(
    await rotateToken(db, aliceCredentials[1].id, alice),
    null
  );
});

test('Rotation: disabled owner cannot rotate credential', async () => {
  const account = await findAdministrator(db, bob);

  assert.equal(await setAdministratorStatus(
    db, bob, account.credentialVersion, false
  ), true);

  assert.equal(
    await rotateToken(db, bobCredential.id, bob),
    null
  );
});

test('Policy: existing settings default to five credentials', async () => {
  assert.equal((await getSettings(db)).maxUserCredentials, 5);
});

test('Policy: increased limit supports concurrent issuance', async () => {
  await saveSettings(db, {
    ...defaults,
    maxUserCredentials: 8
  });

  const results = await Promise.allSettled(
    Array.from({ length: 20 }, (_, i) =>
      issue(alice, `Expanded policy ${i}`)
    )
  );

  assert.equal(
    results.filter(result => result.status === 'fulfilled').length,
    3
  );

  for (const result of results) {
    if (result.status === 'rejected') {
      assert.ok(result.reason instanceof CredentialLimitExceeded);
    }
  }
});

test('Policy: reduction preserves existing credentials', async () => {
  const filter = {
    ownerId: alice,
    active: true,
    expiresAt: { $gt: new Date() }
  };

  assert.equal(
    await tokenCollection(db).countDocuments(filter),
    8
  );

  await saveSettings(db, {
    ...defaults,
    maxUserCredentials: 3
  });

  await assert.rejects(issue(alice), CredentialLimitExceeded);

  assert.equal(
    await tokenCollection(db).countDocuments(filter),
    8
  );
});

test('Policy: higher occupied slots cannot bypass reduced limit', async () => {
  const collection = tokenCollection(db);

  const filter = {
    ownerId: alice,
    active: true,
    expiresAt: { $gt: new Date() }
  };

  const lowerSlots = await collection.find({
    ...filter,
    slot: { $lte: 5 }
  }).toArray();

  for (const credential of lowerSlots) {
    assert.equal(await revokeToken(
      db, credential._id.toHexString(), alice
    ), true);
  }

  assert.equal(await collection.countDocuments(filter), 3);

  const results = await Promise.allSettled(
    Array.from({ length: 10 }, () => issue(alice))
  );

  assert.ok(results.every(result =>
    result.status === 'rejected' &&
    result.reason instanceof CredentialLimitExceeded
  ));

  assert.equal(await collection.countDocuments(filter), 3);
});

test('Policy: capacity returns after revocation below reduced limit', async () => {
  const collection = tokenCollection(db);

  const filter = {
    ownerId: alice,
    active: true,
    expiresAt: { $gt: new Date() }
  };

  const credential = await collection.findOne(filter);

  assert.ok(credential);

  assert.equal(await revokeToken(
    db, credential._id.toHexString(), alice
  ), true);

  const results = await Promise.allSettled(
    Array.from({ length: 10 }, () => issue(alice))
  );

  assert.equal(
    results.filter(result => result.status === 'fulfilled').length,
    1
  );

  assert.equal(await collection.countDocuments(filter), 3);
});

test('Policy: invalid credential limits are rejected', async () => {
  for (const limit of [0, -1, 101, 2.5]) {
    await assert.rejects(saveSettings(db, {
      ...defaults,
      maxUserCredentials: limit
    }));
  }

  assert.equal((await getSettings(db)).maxUserCredentials, 3);
});
