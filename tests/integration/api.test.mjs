import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const base = process.env.TEST_API_BASE_URL
  ?? `http://127.0.0.1:${process.env.PORT ?? 3000}`;

const operatorToken = process.env.OPERATOR_TOKEN;
const adminUsername = process.env.TEST_ADMIN_USERNAME;
const adminPassword = process.env.TEST_ADMIN_PASSWORD;

let token;
let tokenId;
let settings;
let cookie;

async function request(path, options = {}) {
  const response = await fetch(`${base}${path}`, {
    ...options,
    signal: AbortSignal.timeout(10000)
  });

  return {
    status: response.status,
    headers: response.headers,
    body: await response.json()
  };
}

function admin(method = 'GET', body) {
  return {
    method,
    headers: {
      Authorization: `Bearer ${operatorToken}`,
      'Content-Type': 'application/json', 'X-Portfolio-CSRF': '1'
    },
    ...(body === undefined
      ? {}
      : { body: JSON.stringify(body) })
  };
}

function session(method = 'GET', body) {
  return {
    method,
    headers: {
      Cookie: cookie,
      'Content-Type': 'application/json', 'X-Portfolio-CSRF': '1'
    },
    ...(body === undefined
      ? {}
      : { body: JSON.stringify(body) })
  };
}

function consumer(value = token) {
  return {
    headers: {
      Authorization: `Bearer ${value}`
    }
  };
}

async function generate(query = '', value = token) {
  return request(
    `/api/v1/users${query ? `?${query}` : ''}`,
    consumer(value)
  );
}

before(async () => {
  assert.ok(operatorToken, 'OPERATOR_TOKEN is required');

  const login = await request('/api/v1/admin/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Portfolio-CSRF': '1' },
    body: JSON.stringify({ username: adminUsername, password: adminPassword })
  });

  assert.equal(login.status, 200);

  cookie = login.headers.get('set-cookie').split(';')[0];

  const configuration = await request(
    '/api/v1/admin/settings',
    session()
  );

  assert.equal(configuration.status, 200);
  settings = configuration.body;

  const created = await request(
    '/api/v1/admin/tokens',
    admin('POST', {
      name: `Integration test ${randomUUID()}`,
      requestLimit: 100,
      userLimit: 10000,
      expiresInDays: 1
    })
  );

  assert.equal(created.status, 201);

  tokenId = created.body.id;
  token = created.body.token;

  assert.ok(tokenId);
  assert.ok(token);
});

after(async () => {
  try {
    if (tokenId) {
      const revoked = await request(
        `/api/v1/admin/tokens/${tokenId}`,
        admin('DELETE')
      );

      assert.equal(revoked.status, 200);
    }
  } finally {
    if (cookie) {
      const logout = await request(
        '/api/v1/admin/auth/logout',
        session('POST')
      );

      assert.equal(logout.status, 200);
    }
  }
});

test('Health: liveness', async () => {
  const result = await request('/health/live');

  assert.equal(result.status, 200);
  assert.equal(result.body.status, 'ok');
});

test('Health: database readiness', async () => {
  const result = await request('/health/ready');

  assert.equal(result.status, 200);
  assert.equal(result.body.database, 'connected');
});

test('Authentication: anonymous generation rejected', async () => {
  const result = await request('/api/v1/users');
  assert.equal(result.status, 401);
});

test('Authentication: invalid token rejected', async () => {
  const result = await generate('', 'invalid-token');
  assert.equal(result.status, 401);
});

test('Authentication: consumer cannot manage tokens', async () => {
  const result = await request(
    '/api/v1/admin/tokens',
    consumer()
  );

  assert.equal(result.status, 401);
});

test('Authentication: anonymous settings access rejected', async () => {
  const result = await request('/api/v1/admin/settings');
  assert.equal(result.status, 401);
});

test('Generation: configured defaults', async () => {
  const result = await generate();

  assert.equal(result.status, 200);
  assert.equal(result.body.country, settings.defaultCountry);
  assert.equal(result.body.count, settings.defaultCount);
  assert.equal(result.body.results.length, settings.defaultCount);
});

for (const country of ['AU', 'GB', 'US']) {
  test(`Generation: ${country} locale`, async () => {
    const result = await generate(`country=${country}&count=1`);

    assert.equal(result.status, 200);
    assert.equal(result.body.country, country);
    assert.equal(result.body.results.length, 1);
    assert.equal(result.body.results[0].address.country, country);
  });
}

test('Generation: complete synthetic identity', async () => {
  const result = await generate('country=AU&count=1');

  assert.equal(result.status, 200);

  const user = result.body.results[0];

  for (const field of [
    'id', 'firstName', 'middleName', 'lastName',
    'displayName', 'username', 'email', 'dateOfBirth',
    'age', 'nationality', 'phone', 'website',
    'password', 'address', 'synthetic'
  ]) {
    assert.ok(Object.hasOwn(user, field), `Missing ${field}`);
  }

  assert.equal(user.synthetic, true);
  assert.ok(user.age >= 18 && user.age <= 80);
  assert.match(user.password, /^TEST-ONLY-/);
  assert.match(user.email, /@example\.(com|net|org)$/i);
  assert.equal(new URL(user.website).hostname, 'example.com');
});

test('Generation: deterministic seed', async () => {
  const query = 'country=AU&count=1&seed=42';

  const first = await generate(query);
  const second = await generate(query);

  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.deepEqual(first.body, second.body);
});

test('Generation: different seeds produce different identities', async () => {
  const first = await generate('count=1&seed=42');
  const second = await generate('count=1&seed=43');

  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.notEqual(
    first.body.results[0].id,
    second.body.results[0].id
  );
});

test('Generation: configured maximum batch', async () => {
  const result = await generate(
    `count=${settings.maxBatchSize}`
  );

  assert.equal(result.status, 200);
  assert.equal(
    result.body.results.length,
    settings.maxBatchSize
  );
});

test('Generation: field selection', async () => {
  const result = await generate(
    'count=1&fields=firstName,lastName,email'
  );

  assert.equal(result.status, 200);

  assert.deepEqual(
    Object.keys(result.body.results[0]).sort(),
    ['firstName', 'lastName', 'email'].sort()
  );
});

for (const [name, query] of [
  ['unknown country', 'country=XX'],
  ['zero count', 'count=0'],
  ['negative count', 'count=-1'],
  ['fractional count', 'count=1.5'],
  ['non-numeric count', 'count=abc'],
  ['absolute batch limit', 'count=101'],
  ['negative seed', 'seed=-1'],
  ['excessive seed', 'seed=2147483648'],
  ['unknown field', 'fields=unknown'],
  ['mixed invalid fields', 'fields=email,unknown'],
  ['empty field selection', 'fields=']
]) {
  test(`Validation: rejects ${name}`, async () => {
    const result = await generate(query);
    assert.equal(result.status, 400);
  });
}

test('Validation: configured batch limit enforced', async () => {
  const result = await generate(
    `count=${settings.maxBatchSize + 1}`
  );

  assert.equal(result.status, 400);
});

test('Operator: session generation uses defaults', async () => {
  const result = await request(
    '/api/v1/admin/generate',
    session('POST', {})
  );

  assert.equal(result.status, 200);
  assert.equal(result.body.count, settings.defaultCount);
  assert.equal(result.body.country, settings.defaultCountry);
});

test('Operator: configured batch limit enforced', async () => {
  const result = await request(
    '/api/v1/admin/generate',
    session('POST', {
      count: settings.maxBatchSize + 1
    })
  );

  assert.equal(result.status, 400);
});

test('Tokens: quota enforcement, accounting and revocation', async () => {
  const created = await request(
    '/api/v1/admin/tokens',
    admin('POST', {
      name: `Quota test ${randomUUID()}`,
      requestLimit: 2,
      userLimit: 2,
      expiresInDays: 1
    })
  );

  assert.equal(created.status, 201);

  const temporaryId = created.body.id;
  const temporaryToken = created.body.token;

  let revoked = false;

  try {
    const first = await generate('count=1', temporaryToken);
    assert.equal(first.status, 200);

    const invalid = await generate('count=0', temporaryToken);
    assert.equal(invalid.status, 400);

    const second = await generate('count=1', temporaryToken);
    assert.equal(second.status, 200);

    const exceeded = await generate('count=1', temporaryToken);
    assert.equal(exceeded.status, 429);

    const listed = await request(
      '/api/v1/admin/tokens',
      admin()
    );

    assert.equal(listed.status, 200);

    const record = listed.body.results.find(
      item => item._id === temporaryId
    );

    assert.ok(record);
    assert.equal(record.requestsUsed, 2);
    assert.equal(record.usersGenerated, 2);
    assert.equal(Object.hasOwn(record, 'tokenHash'), false);
    assert.equal(Object.hasOwn(record, 'token'), false);

    const result = await request(
      `/api/v1/admin/tokens/${temporaryId}`,
      admin('DELETE')
    );

    assert.equal(result.status, 200);
    revoked = true;

    const rejected = await generate('count=1', temporaryToken);
    assert.equal(rejected.status, 401);

  } finally {
    if (!revoked) {
      const cleanup = await request(
        `/api/v1/admin/tokens/${temporaryId}`,
        admin('DELETE')
      );

      assert.equal(cleanup.status, 200);
    }
  }
});

test('Tokens: configured issuance defaults', async () => {
  const created = await request(
    '/api/v1/admin/tokens',
    admin('POST', {
      name: `Defaults test ${randomUUID()}`
    })
  );

  assert.equal(created.status, 201);

  const id = created.body.id;

  try {
    const listed = await request(
      '/api/v1/admin/tokens',
      admin()
    );

    assert.equal(listed.status, 200);

    const record = listed.body.results.find(
      item => item._id === id
    );

    assert.ok(record);
    assert.equal(record.requestLimit, settings.defaultRequestLimit);
    assert.equal(record.userLimit, settings.defaultUserLimit);

    const expectedExpiry =
      Date.now() + settings.defaultExpiryDays * 86400000;

    assert.ok(
      Math.abs(
        new Date(record.expiresAt).getTime() - expectedExpiry
      ) < 60000
    );

  } finally {
    const cleanup = await request(
      `/api/v1/admin/tokens/${id}`,
      admin('DELETE')
    );

    assert.equal(cleanup.status, 200);
  }
});

test('CSV: native response with selected fields', async () => {
  const response = await fetch(
    `${base}/api/v1/users?count=1&format=csv&fields=firstName,email`,
    consumer()
  );

  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/csv/);
  assert.match(
    response.headers.get('content-disposition'),
    /random-users\.csv/
  );

  const csv = await response.text();

  assert.equal(
    csv.split('\r\n')[0],
    '"firstName","email"'
  );

  assert.match(csv, /@example\.(com|net|org)/i);
});

test('CSV: anonymous requests rejected', async () => {
  const result = await request('/api/v1/users?format=csv');
  assert.equal(result.status, 401);
});

test('Validation: unsupported output format rejected', async () => {
  const result = await generate('format=xml');
  assert.equal(result.status, 400);
});

test('Documentation: OpenAPI specification available', async () => {
  const result = await request('/api/v1/openapi.json');

  assert.equal(result.status, 200);
  assert.equal(result.body.openapi, '3.1.0');

  const endpoint = result.body.paths['/api/v1/users'].get;

  assert.ok(endpoint);
  assert.ok(endpoint.security);
  assert.ok(endpoint.responses['200'].content['text/csv']);
});

test('Security: protective response headers', async () => {
  const result = await request('/health/live');

  assert.equal(
    result.headers.get('x-content-type-options'),
    'nosniff'
  );

  assert.equal(
    result.headers.get('x-frame-options'),
    'DENY'
  );

  assert.equal(
    result.headers.get('cache-control'),
    'no-store'
  );
});

test('Security: cross-origin operator mutation rejected', async () => {
  const result = await request('/api/v1/admin/generate', {
    ...session('POST', { count: 1 }),
    headers: {
      ...session().headers,
      Origin: 'https://untrusted.example.com'
    }
  });

  assert.equal(result.status, 403);
});

test('Security: invalid operator password rejected', async () => {
  const result = await request('/api/v1/admin/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Portfolio-CSRF': '1' },
    body: JSON.stringify({
      password: 'invalid-test-password'
    })
  });

  assert.equal(result.status, 401);
});

test('Security: oversized request rejected', async () => {
  const response = await fetch(
    `${base}/api/v1/admin/auth/login`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Portfolio-CSRF': '1' },
      body: JSON.stringify({
        password: 'x'.repeat(40000)
      })
    }
  );

  assert.equal(response.status, 413);
});


test('CSRF: login without protection header rejected', async () => {
  const response = await request('/api/v1/admin/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: adminUsername,
      password: adminPassword
    })
  });

  assert.equal(response.status, 403);
});

test('CSRF: logout without protection header rejected', async () => {
  const response = await request('/api/v1/admin/auth/logout', {
    method: 'POST',
    headers: { Cookie: cookie }
  });

  assert.equal(response.status, 403);

  const current = await request(
    '/api/v1/admin/auth/session',
    session()
  );

  assert.equal(current.status, 200);
});

test('CSRF: generation without protection header rejected', async () => {
  const response = await request('/api/v1/admin/generate', {
    method: 'POST',
    headers: {
      Cookie: cookie,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ country: 'AU', count: 1 })
  });

  assert.equal(response.status, 403);
});

test('CSRF: forged bearer cannot bypass session protection', async () => {
  const response = await request('/api/v1/admin/generate', {
    method: 'POST',
    headers: {
      Cookie: cookie,
      Authorization: 'Bearer invalid',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ country: 'AU', count: 1 })
  });

  assert.equal(response.status, 403);
});

test('CSRF: invalid protection header rejected', async () => {
  const response = await request('/api/v1/admin/generate', {
    method: 'POST',
    headers: {
      Cookie: cookie,
      'Content-Type': 'application/json',
      'X-Portfolio-CSRF': 'invalid'
    },
    body: JSON.stringify({ country: 'AU', count: 1 })
  });

  assert.equal(response.status, 403);
});

test('Documentation: anonymous public generation contract', async () => {
  const result = await request('/api/v1/openapi.json');

  assert.equal(result.status, 200);

  const endpoint =
    result.body.paths['/api/v1/public/generate'].post;

  assert.deepEqual(endpoint.security, []);
  assert.ok(endpoint.responses['429'].headers['Retry-After']);
  assert.ok(endpoint.responses['503']);

  const schema =
    endpoint.requestBody.content['application/json'].schema;

  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.required, ['country']);
});

test('Security: malformed JSON returns safe JSON error', async () => {
  const result = await request('/api/v1/public/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"country":'
  });

  assert.equal(result.status, 400);
  assert.match(result.headers.get('content-type'), /application\/json/);
  assert.equal(result.body.error, 'Malformed JSON request body');
});

test('Security: oversized JSON returns safe JSON error', async () => {
  const result = await request('/api/v1/public/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ country: 'x'.repeat(40000) })
  });

  assert.equal(result.status, 413);
  assert.match(result.headers.get('content-type'), /application\/json/);
  assert.equal(
    result.body.error,
    'Request body exceeds the permitted size'
  );
});

for (const channel of ['public', 'api', 'administrator']) {
  test(`Usage: ${channel} statistics require authentication`, async () => {
    const result = await request(
      `/api/v1/admin/generation-usage/${channel}`
    );

    assert.equal(result.status, 401);
  });

  test(`Usage: administrator can read ${channel} statistics`, async () => {
    const result = await request(
      `/api/v1/admin/generation-usage/${channel}`,
      session()
    );

    assert.equal(result.status, 200);
    assert.equal(result.body.channel, channel);
    assert.equal(result.body.days.length, 7);
  });
}
