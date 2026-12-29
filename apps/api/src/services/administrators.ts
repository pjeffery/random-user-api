import {
  type AccountRole,
  isAccountRole
} from './account-rules.js';
import {
  randomBytes,
  scrypt,
  timingSafeEqual
} from 'node:crypto';
import { ObjectId, type Db } from 'mongodb';

export interface Administrator {
  _id: ObjectId;
  username: string;
  role: AccountRole;
  quota?: {
    day: string;
    requests: number;
    identities: number;
  };
  passwordHash: string;
  active: boolean;
  credentialVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface AdministratorRegistry {
  _id: string;
  accounts: Administrator[];
}

interface LegacyAccessRegistry {
  _id: string;
  activeIds: ObjectId[];
}

const maximumAdministrators = 100;

export class AdministratorConflict extends Error {}

function registry(db: Db) {
  return db.collection<AdministratorRegistry>(
    'administrator_registry'
  );
}

export function normaliseUsername(value: string) {
  return value.trim().toLowerCase();
}

export function validUsername(value: string) {
  return /^[a-z0-9][a-z0-9._-]{2,63}$/.test(value);
}

export function validPassword(value: string) {
  return value.length >= 12 &&
    Buffer.byteLength(value, 'utf8') <= 256;
}

function derive(
  password: string,
  salt: string,
  strong: boolean
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      64,
      {
        N: strong ? 32768 : 16384,
        r: 8,
        p: strong ? 3 : 1,
        maxmem: 64 * 1024 * 1024
      },
      (error, key) => {
        if (error) reject(error);
        else resolve(key);
      }
    );
  });
}

export async function hashPassword(password: string) {
  if (!validPassword(password)) {
    throw new Error('Invalid password length');
  }

  const salt = randomBytes(32).toString('hex');
  const key = await derive(password, salt, true);

  return `scrypt-v2:${salt}:${key.toString('hex')}`;
}

export async function verifyPassword(
  password: string,
  stored: string
) {
  if (Buffer.byteLength(password, 'utf8') > 256) {
    return false;
  }

  const parts = stored.split(':');
  const [algorithm, salt, expected] = parts;

  if (
    parts.length !== 3 ||
    !['scrypt', 'scrypt-v2'].includes(algorithm) ||
    !/^[a-f0-9]{64}$/.test(salt ?? '') ||
    !/^[a-f0-9]{128}$/.test(expected ?? '')
  ) {
    return false;
  }

  const actual = await derive(
    password,
    salt,
    algorithm === 'scrypt-v2'
  );

  return timingSafeEqual(
    actual,
    Buffer.from(expected, 'hex')
  );
}

export async function initialiseAdministrators(db: Db) {
  if (await registry(db).findOne({ _id: 'global' })) {
    await registry(db).updateOne(
      { _id: 'global' },
      {
        $set: {
          'accounts.$[legacy].role': 'platform-admin'
        }
      },
      {
        arrayFilters: [
          { 'legacy.role': { $exists: false } }
        ]
      }
    );

    const record = await registry(db).findOne({ _id: 'global' });

    if (!record || record.accounts.some(account =>
      !isAccountRole(account.role)
    )) {
      throw new Error('Invalid account roles');
    }

    if (record.accounts.length > 0 &&
        !record.accounts.some(account =>
          account.active && account.role === 'platform-admin'
        )) {
      throw new Error('No active platform administrator');
    }

    return;
  }

  const legacy = await db
    .collection<Administrator>('administrators')
    .find({})
    .toArray();

  const access = await db
    .collection<LegacyAccessRegistry>('administrator_access')
    .findOne({ _id: 'global' });

  const activeIds = access
    ? new Set(access.activeIds.map(id => id.toHexString()))
    : null;

  const accounts = legacy.map(account => ({
    ...account,
    role: 'platform-admin' as const,
    active: activeIds
      ? activeIds.has(account._id.toHexString())
      : account.active,
    credentialVersion: account.credentialVersion + 1
  }));

  if (accounts.length > maximumAdministrators) {
    throw new Error('Administrator registry capacity exceeded');
  }

  if (
    accounts.length > 0 &&
    !accounts.some(account => account.active)
  ) {
    throw new Error('Migration would leave no active administrator');
  }

  if (
    new Set(accounts.map(account => account.username)).size
    !== accounts.length
  ) {
    throw new Error('Duplicate administrator usernames');
  }

  await registry(db).updateOne(
    { _id: 'global' },
    { $setOnInsert: { accounts } },
    { upsert: true }
  );
}

export async function listAdministrators(db: Db) {
  const record = await registry(db).findOne({
    _id: 'global'
  });

  if (!record) {
    throw new Error('Administrator registry unavailable');
  }

  return record.accounts
    .map(account => ({
      _id: account._id,
      username: account.username,
      role: account.role,
      active: account.active,
      createdAt: account.createdAt,
      updatedAt: account.updatedAt
    }))
    .sort((a, b) => a.username.localeCompare(b.username));
}

export async function findAdministrator(
  db: Db,
  id: ObjectId
) {
  const record = await registry(db).findOne(
    { _id: 'global', 'accounts._id': id },
    { projection: { accounts: { $elemMatch: { _id: id } } } }
  );

  return record?.accounts[0] ?? null;
}

export async function createAdministrator(
  db: Db,
  suppliedUsername: string,
  password: string,
  role: AccountRole = 'platform-admin'
) {
  if (!isAccountRole(role)) {
    throw new Error('Invalid account role');
  }

  const username = normaliseUsername(suppliedUsername);

  if (!validUsername(username)) {
    throw new Error('Invalid administrator username');
  }

  const now = new Date();

  const account: Administrator = {
    _id: new ObjectId(),
    username,
    role,
    passwordHash: await hashPassword(password),
    active: true,
    credentialVersion: 1,
    createdAt: now,
    updatedAt: now
  };

  const result = await registry(db).updateOne(
    {
      _id: 'global',
      'accounts.username': { $ne: username },
      [`accounts.${maximumAdministrators - 1}`]: {
        $exists: false
      }
    },
    { $push: { accounts: account } }
  );

  if (result.modifiedCount !== 1) {
    throw new AdministratorConflict(
      'Administrator username already exists or account limit reached'
    );
  }

  return {
    id: account._id.toHexString(),
    username,
    role,
    active: true
  };
}

const dummyHash =
  `scrypt-v2:${'0'.repeat(64)}:${'0'.repeat(128)}`;

export async function authenticateAdministrator(
  db: Db,
  suppliedUsername: string,
  password: string
) {
  const username = normaliseUsername(suppliedUsername);

  const record = await registry(db).findOne(
    { _id: 'global', 'accounts.username': username },
    {
      projection: {
        accounts: { $elemMatch: { username } }
      }
    }
  );

  const account = record?.accounts[0];

  const matches = await verifyPassword(
    password,
    account?.passwordHash ?? dummyHash
  );

  if (!account || !matches || !account.active ||
      !isAccountRole(account.role)) {
    return null;
  }

  if (account.passwordHash.startsWith('scrypt:')) {
    const passwordHash = await hashPassword(password);

    await registry(db).updateOne(
      {
        _id: 'global',
        accounts: {
          $elemMatch: {
            _id: account._id,
            credentialVersion: account.credentialVersion,
            passwordHash: account.passwordHash,
            active: true
          }
        }
      },
      {
        $set: {
          'accounts.$.passwordHash': passwordHash
        }
      }
    );
  }

  return account;
}

export async function updateAdministratorPassword(
  db: Db,
  id: ObjectId,
  credentialVersion: number,
  passwordHash: string
) {
  const result = await registry(db).updateOne(
    {
      _id: 'global',
      accounts: {
        $elemMatch: {
          _id: id,
          credentialVersion
        }
      }
    },
    {
      $set: {
        'accounts.$.passwordHash': passwordHash,
        'accounts.$.updatedAt': new Date()
      },
      $inc: {
        'accounts.$.credentialVersion': 1
      }
    }
  );

  return result.modifiedCount === 1;
}

export async function setAdministratorStatus(
  db: Db,
  id: ObjectId,
  credentialVersion: number,
  active: boolean
) {
  const result = await registry(db).updateOne(
    {
      _id: 'global',
      accounts: {
        $elemMatch: {
          _id: id,
          credentialVersion,
          active: !active
        }
      },
      ...(active ? {} : {
        $expr: {
          $gt: [
            {
              $size: {
                $filter: {
                  input: '$accounts',
                  as: 'account',
                  cond: {
                    $and: [
                      { $eq: ['$$account.active', true] },
                      { $eq: ['$$account.role', 'platform-admin'] },
                      { $ne: ['$$account._id', id] }
                    ]
                  }
                }
              }
            },
            0
          ]
        }
      })
    },
    {
      $set: {
        'accounts.$.active': active,
        'accounts.$.updatedAt': new Date()
      },
      $inc: {
        'accounts.$.credentialVersion': 1
      }
    }
  );

  return result.modifiedCount === 1;
}
