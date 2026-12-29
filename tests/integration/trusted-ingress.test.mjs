import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

async function resolveClient(trust, forwarded) {
  const app = express();

  app.set('trust proxy', trust);

  app.get('/', (req, res) => {
    res.json({ ip: req.ip });
  });

  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => {
      resolve(listener);
    });
  });

  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/`,
      {
        headers: {
          'X-Forwarded-For': forwarded
        }
      }
    );

    assert.equal(response.status, 200);

    return (await response.json()).ip;
  } finally {
    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    });
  }
}

test('Ingress: direct connections cannot spoof client identity', async () => {
  assert.equal(
    await resolveClient(false, '198.51.100.10'),
    '127.0.0.1'
  );
});

test('Ingress: explicitly trusted proxy resolves client address', async () => {
  assert.equal(
    await resolveClient(['127.0.0.1/32'], '198.51.100.10'),
    '198.51.100.10'
  );
});

test('Ingress: untrusted proxy forwarding headers ignored', async () => {
  assert.equal(
    await resolveClient(['192.0.2.0/24'], '198.51.100.10'),
    '127.0.0.1'
  );
});

test('Ingress: forged addresses beyond untrusted client ignored', async () => {
  assert.equal(
    await resolveClient(
      ['127.0.0.1/32'],
      '203.0.113.99, 198.51.100.10'
    ),
    '198.51.100.10'
  );
});

test('Ingress: authorised multi-proxy chain supported', async () => {
  assert.equal(
    await resolveClient(
      ['127.0.0.1/32', '192.0.2.0/24'],
      '203.0.113.99, 198.51.100.10, 192.0.2.5'
    ),
    '198.51.100.10'
  );
});

test('Trusted ingress: explicit proxy configuration validation', async () => {
  const { parseTrustedProxies } = await import(
    '../../dist/apps/api/src/services/trusted-proxies.js'
  );

  assert.deepEqual(
    parseTrustedProxies('127.0.0.1, 192.0.2.0/24, ::1/128', true),
    ['127.0.0.1', '192.0.2.0/24', '::1/128']
  );

  assert.deepEqual(parseTrustedProxies('', false), []);
  assert.throws(() => parseTrustedProxies('', true));

  for (const invalid of [
    'true',
    'loopback',
    'linklocal',
    'uniquelocal',
    '0.0.0.0/0',
    '::/0',
    '192.0.2.1/33',
    '::1/129',
    '192.0.2.1/-1',
    '192.0.2.1/1.5',
    '192.0.2.1/',
    'not-an-address'
  ]) {
    assert.throws(
      () => parseTrustedProxies(invalid, true),
      undefined,
      `Accepted invalid proxy configuration: ${invalid}`
    );
  }
});
