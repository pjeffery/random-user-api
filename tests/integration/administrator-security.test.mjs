import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';

import {
  initialiseAdministrators,
  createAdministrator,
  authenticateAdministrator,
  findAdministrator,
  listAdministrators,
  setAdministratorStatus,
  updateAdministratorPassword,
  hashPassword
} from '../../dist/apps/api/src/services/administrators.js';

import {
  initialiseSessions,
  createSession,
  validSession
} from '../../dist/apps/api/src/services/operator-sessions.js';

const mongo = new MongoClient(process.env.MONGODB_URI);

const databaseName =
  `random_user_api_test_${randomUUID().replaceAll('-', '')}`;

const db = mongo.db(databaseName);

const password = 'Synthetic-Test-Password-123!';
const replacement = 'Synthetic-Replacement-456!';

let first;
let second;

before(async () => {
  await mongo.connect();
  await initialiseAdministrators(db);
  await initialiseSessions(db);

  first = new ObjectId(
    (await createAdministrator(db, 'first-admin', password)).id
  );

  second = new ObjectId(
    (await createAdministrator(db, 'second-admin', password)).id
  );
});

after(async () => {
  try {
    await db.dropDatabase();
  } finally {
    await mongo.close();
  }
});

test('Administrator: valid and invalid credentials', async () => {
  assert.ok(await authenticateAdministrator(
    db, 'first-admin', password
  ));

  assert.equal(await authenticateAdministrator(
    db, 'first-admin', 'incorrect-password'
  ), null);
});

test('Administrator: password hashes are not listed', async () => {
  const accounts = await listAdministrators(db);

  for (const account of accounts) {
    assert.equal('passwordHash' in account, false);
    assert.equal('credentialVersion' in account, false);
  }
});

test('Administrator: concurrent duplicate creation rejected', async () => {
  const results = await Promise.allSettled([
    createAdministrator(db, 'duplicate-admin', password),
    createAdministrator(db, 'duplicate-admin', password)
  ]);

  assert.equal(
    results.filter(r => r.status === 'fulfilled').length,
    1
  );

  assert.equal(
    results.filter(r => r.status === 'rejected').length,
    1
  );

  const accounts = await listAdministrators(db);
  const duplicate = accounts.find(
    a => a.username === 'duplicate-admin'
  );

  const account = await findAdministrator(db, duplicate._id);

  assert.equal(await setAdministratorStatus(
    db, account._id, account.credentialVersion, false
  ), true);
});

test('Administrator: disable and re-enable never restores old session', async () => {
  let account = await findAdministrator(db, second);
  const session = await createSession(db, account);

  assert.ok(await validSession(db, session));

  assert.equal(await setAdministratorStatus(
    db, second, account.credentialVersion, false
  ), true);

  assert.equal(await validSession(db, session), null);

  assert.equal(await authenticateAdministrator(
    db, 'second-admin', password
  ), null);

  account = await findAdministrator(db, second);

  assert.equal(await setAdministratorStatus(
    db, second, account.credentialVersion, true
  ), true);

  assert.equal(await validSession(db, session), null);

  account = await authenticateAdministrator(
    db, 'second-admin', password
  );

  assert.ok(account);

  const newSession = await createSession(db, account);
  assert.ok(await validSession(db, newSession));
});

test('Administrator: password reset invalidates existing sessions', async () => {
  const account = await findAdministrator(db, second);
  const session = await createSession(db, account);

  assert.equal(await updateAdministratorPassword(
    db,
    second,
    account.credentialVersion,
    await hashPassword(replacement)
  ), true);

  assert.equal(await validSession(db, session), null);

  assert.equal(await authenticateAdministrator(
    db, 'second-admin', password
  ), null);

  assert.ok(await authenticateAdministrator(
    db, 'second-admin', replacement
  ));
});

test('Administrator: stale credential update rejected', async () => {
  const account = await findAdministrator(db, second);

  assert.equal(await updateAdministratorPassword(
    db,
    second,
    account.credentialVersion - 1,
    await hashPassword(password)
  ), false);
});

test('Administrator: concurrent disable preserves last active account', async () => {
  const a = await findAdministrator(db, first);
  const b = await findAdministrator(db, second);

  const results = await Promise.all([
    setAdministratorStatus(
      db, first, a.credentialVersion, false
    ),
    setAdministratorStatus(
      db, second, b.credentialVersion, false
    )
  ]);

  assert.equal(results.filter(Boolean).length, 1);

  const accounts = await listAdministrators(db);
  const active = accounts.filter(a => a.active);

  assert.equal(active.length, 1);

  const remaining = await findAdministrator(
    db, active[0]._id
  );

  assert.equal(await setAdministratorStatus(
    db,
    remaining._id,
    remaining.credentialVersion,
    false
  ), false);
});
