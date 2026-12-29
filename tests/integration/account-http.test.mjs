import {
  usersRouter
} from '../../dist/apps/api/src/routes/users.js';

import {
  protectBrowserOrigin,
  protectAdministratorMutation
} from '../../dist/apps/api/src/middleware/security.js';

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
  authenticateAdministrator
} from '../../dist/apps/api/src/services/administrators.js';

import {
  initialiseSessions,
  createSession
} from '../../dist/apps/api/src/services/operator-sessions.js';

import {
  initialiseTokens
} from '../../dist/apps/api/src/services/tokens.js';

import {
  getSettings,
  saveSettings
} from '../../dist/apps/api/src/services/service-settings.js';

import {
  accountRouter
} from '../../dist/apps/api/src/routes/account.js';

import {
  accountCredentialsRouter
} from '../../dist/apps/api/src/routes/account-credentials.js';

import {
  administratorsRouter
} from '../../dist/apps/api/src/routes/administrators.js';

import {
  operatorUsersRouter
} from '../../dist/apps/api/src/routes/operator-users.js';

import {
  settingsRouter
} from '../../dist/apps/api/src/routes/settings.js';

const client = new MongoClient(process.env.MONGODB_URI);
const db = client.db(
  `account_http_${randomUUID().replaceAll('-', '')}`
);

const password = randomUUID() + randomUUID();
const replacementPassword = randomUUID() + randomUUID();

let server;
let base;
let admin;
let alice;
let bob;
let adminSession;
let aliceSession;
let bobSession;
let credential;
let replacement;

const accountPath = '/api/v1/admin/account';
const credentialsPath = accountPath + '/credentials';
const managementPath = '/api/v1/admin/administrators';
const generationPath = '/api/v1/admin/generate';

async function session(account) {
  return createSession(
    db,
    await findAdministrator(db, new ObjectId(account.id))
  );
}

before(async () => {
  await client.connect();
  await initialiseAdministrators(db);
  await initialiseSessions(db);
  await initialiseTokens(db);

  await saveSettings(db, {
    ...await getSettings(db),
    defaultCount: 5,
    defaultRequestLimit: 3,
    defaultUserLimit: 20
  });

  admin = await createAdministrator(
    db, 'platform-admin', password, 'platform-admin'
  );

  alice = await createAdministrator(
    db, 'alice', password, 'user'
  );

  bob = await createAdministrator(
    db, 'bob', password, 'user'
  );

  adminSession = await session(admin);
  aliceSession = await session(alice);
  bobSession = await session(bob);

  const app = express();
  app.use(express.json());
  app.use(cookieParser());

  app.use('/api/v1/admin',
    protectBrowserOrigin,
    protectAdministratorMutation
  );

  app.use('/api/v1/users', usersRouter(db));


  app.use(credentialsPath, accountCredentialsRouter(db));
  app.use(accountPath, accountRouter(db));
  app.use(managementPath, administratorsRouter(db));
  app.use(generationPath, operatorUsersRouter(db));
  app.use('/api/v1/admin/settings', settingsRouter(db));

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

function request(path, token, method = 'GET', body) {
  return fetch(base + path, {
    method,
    headers: {
      ...(token ? { Cookie: `hlru_session=${token}` } : {}),
      'X-Portfolio-CSRF': '1',
      ...(body !== undefined
        ? { 'Content-Type': 'application/json' }
        : {})
    },
    ...(body !== undefined
      ? { body: JSON.stringify(body) }
      : {})
  });
}

test('HTTP: anonymous account access denied', async () => {
  assert.equal((await request(accountPath)).status, 401);
  assert.equal((await request(credentialsPath)).status, 401);
});

test('HTTP: user cannot access platform management', async () => {
  assert.equal(
    (await request(managementPath, aliceSession)).status,
    403
  );

  assert.equal(
    (await request('/api/v1/admin/settings', aliceSession)).status,
    403
  );
});

test('HTTP: user can retrieve safe generation defaults', async () => {
  const response = await request(
    accountPath + '/generation-settings', aliceSession
  );

  assert.equal(response.status, 200);

  const data = await response.json();

  assert.deepEqual(
    Object.keys(data).sort(),
    ['defaultCountry', 'defaultCount', 'maxBatchSize'].sort()
  );
});

test('HTTP: administrator can create an ordinary account', async () => {
  const response = await request(
    managementPath, adminSession, 'POST', {
      username: 'third-user',
      password,
      role: 'user'
    }
  );

  assert.equal(response.status, 201);
  assert.equal((await response.json()).role, 'user');
});

test('HTTP: user cannot override credential policy', async () => {
  const response = await request(
    credentialsPath, aliceSession, 'POST', {
      name: 'Forbidden override',
      requestLimit: 999999,
      ownerId: bob.id
    }
  );

  assert.equal(response.status, 400);
});

test('HTTP: user can create personal credential', async () => {
  const response = await request(
    credentialsPath, aliceSession, 'POST', {
      name: 'Alice integration'
    }
  );

  assert.equal(response.status, 201);
  credential = await response.json();

  assert.ok(credential.id);
  assert.ok(credential.token);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('HTTP: credential listing is owner-scoped and secret-free', async () => {
  const own = await request(credentialsPath, aliceSession);
  const other = await request(credentialsPath, bobSession);

  const ownData = await own.json();
  const otherData = await other.json();

  assert.equal(ownData.results.length, 1);
  assert.equal(otherData.results.length, 0);
  assert.equal('tokenHash' in ownData.results[0], false);
  assert.equal('token' in ownData.results[0], false);
});

test('HTTP: cross-account credential mutation denied', async () => {
  assert.equal(
    (await request(
      `${credentialsPath}/${credential.id}`,
      bobSession, 'DELETE'
    )).status,
    404
  );

  assert.equal(
    (await request(
      `${credentialsPath}/${credential.id}/rotate`,
      bobSession, 'POST'
    )).status,
    404
  );
});

test('HTTP: owner can rotate credential', async () => {
  const response = await request(
    `${credentialsPath}/${credential.id}/rotate`,
    aliceSession, 'POST'
  );

  assert.equal(response.status, 200);
  replacement = await response.json();

  assert.equal(replacement.id, credential.id);
  assert.notEqual(replacement.token, credential.token);
});

test('HTTP: authenticated generation consumes account allowance', async () => {
  const response = await request(
    generationPath, aliceSession, 'POST', {
      country: 'AU',
      count: 10
    }
  );

  assert.equal(response.status, 200);
  assert.equal((await response.json()).count, 10);

  const usage = await request(accountPath + '/usage', aliceSession);
  const data = await usage.json();

  assert.equal(data.requests.used, 1);
  assert.equal(data.identities.used, 10);
});

test('HTTP: generation exceeding account allowance is rejected', async () => {
  const response = await request(
    generationPath, aliceSession, 'POST', {
      country: 'AU',
      count: 11
    }
  );

  assert.equal(response.status, 429);
});

function bearerRequest(token, count) {
  return fetch(
    `${base}/api/v1/users?country=AU&count=${count}`,
    {
      headers: {
        Authorization: `Bearer ${token}`
      }
    }
  );
}

test('HTTP: rotated credential immediately rejects old secret', async () => {
  const response = await bearerRequest(credential.token, 1);
  assert.equal(response.status, 401);
});

test('HTTP: bearer and browser generation share account allowance', async () => {
  const response = await bearerRequest(replacement.token, 10);

  assert.equal(response.status, 200);
  assert.equal((await response.json()).count, 10);

  const usage = await request(accountPath + '/usage', aliceSession);
  const data = await usage.json();

  assert.equal(data.requests.used, 2);
  assert.equal(data.identities.used, 20);
  assert.equal(data.identities.remaining, 0);
});

test('HTTP: exhausted shared allowance rejects browser generation', async () => {
  const response = await request(
    generationPath, aliceSession, 'POST', {
      country: 'AU',
      count: 1
    }
  );

  assert.equal(response.status, 429);
});

test('HTTP: exhausted shared allowance rejects bearer generation', async () => {
  const response = await bearerRequest(replacement.token, 1);
  assert.equal(response.status, 429);
});

test('HTTP: missing CSRF header rejects credential creation', async () => {
  const response = await fetch(base + credentialsPath, {
    method: 'POST',
    headers: {
      Cookie: `hlru_session=${aliceSession}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ name: 'CSRF test' })
  });

  assert.equal(response.status, 403);
});

test('HTTP: untrusted browser origin rejected', async () => {
  const response = await fetch(base + credentialsPath, {
    method: 'POST',
    headers: {
      Cookie: `hlru_session=${aliceSession}`,
      'Content-Type': 'application/json',
      'X-Portfolio-CSRF': '1',
      Origin: 'https://untrusted.invalid'
    },
    body: JSON.stringify({ name: 'Origin test' })
  });

  assert.equal(response.status, 403);
});

test('HTTP: ordinary user cannot create privileged accounts', async () => {
  const response = await request(
    managementPath, aliceSession, 'POST', {
      username: 'forged-admin',
      password,
      role: 'platform-admin'
    }
  );

  assert.equal(response.status, 403);
});

test('HTTP: another account has independent allowance', async () => {
  const response = await request(accountPath + '/usage', bobSession);
  const data = await response.json();

  assert.equal(data.requests.used, 0);
  assert.equal(data.identities.used, 0);
});

test('HTTP: administrator generation is not user-quota limited', async () => {
  const response = await request(
    generationPath, adminSession, 'POST', {
      country: 'AU',
      count: 25
    }
  );

  assert.equal(response.status, 200);
});

test('HTTP: incorrect current password is rejected', async () => {
  const response = await request(
    accountPath + '/password', aliceSession, 'PUT', {
      currentPassword: 'incorrect-password',
      password: replacementPassword
    }
  );

  assert.equal(response.status, 403);
});

test('HTTP: personal password change invalidates old session', async () => {
  const response = await request(
    accountPath + '/password', aliceSession, 'PUT', {
      currentPassword: password,
      password: replacementPassword
    }
  );

  assert.equal(response.status, 200);
  assert.equal((await response.json()).signInRequired, true);

  assert.equal(
    (await request(accountPath, aliceSession)).status,
    401
  );

  assert.ok(await authenticateAdministrator(
    db, 'alice', replacementPassword
  ));

  aliceSession = await session(alice);
});

test('HTTP: disabled user loses account access', async () => {
  const response = await request(
    `${managementPath}/${alice.id}/status`,
    adminSession, 'PUT', { active: false }
  );

  assert.equal(response.status, 200);

  assert.equal(
    (await request(accountPath, aliceSession)).status,
    401
  );

  assert.equal(
    (await request(credentialsPath, aliceSession)).status,
    401
  );
});

test('HTTP: credential audit events contain no secrets', async () => {
  const events = await db.collection('operator_audit').find({
    action: { $in: ['credential.create', 'credential.rotate'] }
  }).toArray();

  assert.equal(events.length, 2);

  const serialised = JSON.stringify(events);

  assert.ok(!serialised.includes(credential.token));
  assert.ok(!serialised.includes(replacement.token));
  assert.ok(!serialised.includes('tokenHash'));
});


test('HTTP: disabled account rejects bearer authentication', async () => {
  const response = await bearerRequest(replacement.token, 1);
  assert.equal(response.status, 401);
});

test('HTTP: re-enabled account retains exhausted allowance', async () => {
  const response = await request(
    `${managementPath}/${alice.id}/status`,
    adminSession, 'PUT', { active: true }
  );

  assert.equal(response.status, 200);

  assert.equal(
    (await request(accountPath, aliceSession)).status,
    401
  );

  aliceSession = await session(alice);

  const usage = await request(accountPath + '/usage', aliceSession);
  const data = await usage.json();

  assert.equal(data.identities.used, 20);
  assert.equal(data.identities.remaining, 0);
  assert.equal(
    (await bearerRequest(replacement.token, 1)).status,
    429
  );
});

test('HTTP: rotation rejects configuration overrides', async () => {
  const response = await request(
    `${credentialsPath}/${credential.id}/rotate`,
    aliceSession, 'POST', {
      ownerId: bob.id,
      requestLimit: 999999
    }
  );

  assert.equal(response.status, 400);
});

test('HTTP: audit reporting failure does not lose issued secrets', async () => {
  await db.command({
    collMod: 'operator_audit',
    validator: {
      $jsonSchema: {
        required: ['testOnlyImpossibleField']
      }
    },
    validationLevel: 'strict',
    validationAction: 'error'
  });

  try {
    const created = await request(
      credentialsPath, bobSession, 'POST', {
        name: 'Audit failure acceptance'
      }
    );

    assert.equal(created.status, 201);

    const issued = await created.json();

    assert.ok(issued.token);

    const rotated = await request(
      `${credentialsPath}/${issued.id}/rotate`,
      bobSession, 'POST'
    );

    assert.equal(rotated.status, 200);

    const updated = await rotated.json();

    assert.ok(updated.token);
    assert.notEqual(updated.token, issued.token);

    const stored = await db.collection('api_tokens').findOne({
      _id: new ObjectId(issued.id)
    });

    assert.equal(
      stored.lastLifecycleEvent.action,
      'credential.rotate'
    );

    assert.equal(
      stored.lastLifecycleEvent.administratorId.toHexString(),
      bob.id
    );

    assert.equal(
      stored.lastLifecycleEvent.source,
      'account-session'
    );

    assert.equal(
      (await bearerRequest(issued.token, 1)).status,
      401
    );

    assert.equal(
      (await bearerRequest(updated.token, 1)).status,
      200
    );

    assert.equal(
      (await request(
        `${credentialsPath}/${issued.id}`,
        bobSession, 'DELETE'
      )).status,
      200
    );

    const revoked = await db.collection('api_tokens').findOne({
      _id: new ObjectId(issued.id)
    });

    assert.equal(revoked.lastLifecycleEvent.action, 'credential.revoke');

    assert.equal(
      (await bearerRequest(updated.token, 1)).status,
      401
    );
  } finally {
    await db.command({
      collMod: 'operator_audit',
      validator: {}
    });
  }
});
