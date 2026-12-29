import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';
import express from 'express';
import cookieParser from 'cookie-parser';

import {
  initialiseAdministrators,
  createAdministrator,
  findAdministrator,
  authenticateAdministrator,
  setAdministratorStatus
} from '../../dist/apps/api/src/services/administrators.js';

import {
  initialiseSessions,
  createSession,
  validSession
} from '../../dist/apps/api/src/services/operator-sessions.js';

import {
  requireSession,
  requireAccountSession
} from '../../dist/apps/api/src/routes/operator.js';

const client = new MongoClient(process.env.MONGODB_URI);
const db = client.db(
  `account_roles_${randomUUID().replaceAll('-', '')}`
);

const password = randomUUID() + randomUUID();

let admin;
let user;
let adminToken;
let userToken;
let server;
let base;

before(async () => {
  await client.connect();
  await initialiseAdministrators(db);
  await initialiseSessions(db);

  admin = await createAdministrator(
    db, 'platform-admin', password
  );

  user = await createAdministrator(
    db, 'ordinary-user', password, 'user'
  );

  adminToken = await createSession(
    db,
    await findAdministrator(db, new ObjectId(admin.id))
  );

  userToken = await createSession(
    db,
    await findAdministrator(db, new ObjectId(user.id))
  );

  const app = express();
  app.use(cookieParser());

  app.get('/account', requireAccountSession(db), (_req, res) => {
    res.json({ role: res.locals.administrator.role });
  });

  app.get('/management', requireSession(db), (_req, res) => {
    res.json({ authorised: true });
  });

  await new Promise(resolve => {
    server = app.listen(0, '127.0.0.1', resolve);
  });

  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    await new Promise(resolve => server.close(resolve));
  }

  try {
    await db.dropDatabase();
  } finally {
    await client.close();
  }
});

function request(path, token) {
  return fetch(base + path, {
    headers: token
      ? { Cookie: `hlru_session=${token}` }
      : {}
  });
}

test('Roles: existing creation defaults to platform administrator', () => {
  assert.equal(admin.role, 'platform-admin');
  assert.equal(user.role, 'user');
});

test('Roles: ordinary user can authenticate', async () => {
  const account = await authenticateAdministrator(
    db, 'ordinary-user', password
  );

  assert.equal(account.role, 'user');
});

test('Roles: unsupported role rejected', async () => {
  await assert.rejects(
    createAdministrator(db, 'invalid-role', password, 'superuser'),
    /Invalid account role/
  );
});

test('Roles: anonymous account access denied', async () => {
  assert.equal((await request('/account')).status, 401);
});

test('Roles: anonymous management access denied', async () => {
  assert.equal((await request('/management')).status, 401);
});

test('Roles: ordinary user can access account endpoint', async () => {
  const response = await request('/account', userToken);

  assert.equal(response.status, 200);
  assert.equal((await response.json()).role, 'user');
});

test('Roles: ordinary user cannot access management endpoint', async () => {
  assert.equal(
    (await request('/management', userToken)).status,
    403
  );
});

test('Roles: platform administrator retains management access', async () => {
  assert.equal(
    (await request('/management', adminToken)).status,
    200
  );
});

test('Roles: last administrator protected despite active ordinary user', async () => {
  const account = await findAdministrator(
    db, new ObjectId(admin.id)
  );

  assert.equal(await setAdministratorStatus(
    db, account._id, account.credentialVersion, false
  ), false);
});

test('Roles: disabling ordinary user invalidates existing session', async () => {
  const account = await findAdministrator(
    db, new ObjectId(user.id)
  );

  assert.equal(await setAdministratorStatus(
    db, account._id, account.credentialVersion, false
  ), true);

  assert.equal(await validSession(db, userToken), null);
  assert.equal((await request('/account', userToken)).status, 401);
});

test('Roles: migration is idempotent and preserves ordinary user roles', async () => {
  const registry = db.collection('administrator_registry');

  await registry.updateOne(
    { _id: 'global', 'accounts._id': new ObjectId(admin.id) },
    { $unset: { 'accounts.$.role': '' } }
  );

  await initialiseAdministrators(db);
  await initialiseAdministrators(db);

  const migrated = await findAdministrator(
    db, new ObjectId(admin.id)
  );

  const ordinary = await findAdministrator(
    db, new ObjectId(user.id)
  );

  assert.equal(migrated.role, 'platform-admin');
  assert.equal(ordinary.role, 'user');
  assert.equal(ordinary.active, false);
});
