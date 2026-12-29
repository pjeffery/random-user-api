import { createHash, randomBytes } from 'node:crypto';
import {
  ObjectId,
  MongoServerError,
  type Db
} from 'mongodb';

import { findAdministrator } from './administrators.js';
import { getSettings } from './service-settings.js';

export class CredentialLimitExceeded extends Error {}
export class CredentialOwnerUnavailable extends Error {}

export interface CredentialAuditActor {
  administratorId: ObjectId | null;
  source: 'account-session' | 'operator-bearer' | 'internal';
}

interface CredentialLifecycleEvent extends CredentialAuditActor {
  action: 'credential.create' | 'credential.rotate' | 'credential.revoke';
  createdAt: Date;
}

function lifecycleEvent(
  action: CredentialLifecycleEvent['action'],
  actor?: CredentialAuditActor
): CredentialLifecycleEvent {
  return {
    action,
    administratorId: actor?.administratorId ?? null,
    source: actor?.source ?? 'internal',
    createdAt: new Date()
  };
}

export interface ApiToken {
  lastLifecycleEvent?: CredentialLifecycleEvent;
  ownerId: ObjectId | null;
  slot?: number;
  name: string;
  tokenHash: string;
  prefix: string;
  active: boolean;
  createdAt: Date;
  expiresAt: Date | null;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  requestLimit: number;
  userLimit: number;
  requestsUsed: number;
  usersGenerated: number;
}

export function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function tokenCollection(db: Db) {
  return db.collection<ApiToken>('api_tokens');
}

export async function initialiseTokens(db: Db) {
  await tokenCollection(db).createIndex(
    { tokenHash: 1 },
    { unique: true }
  );

  await tokenCollection(db).updateMany(
    { ownerId: { $exists: false } },
    { $set: { ownerId: null } }
  );

  await tokenCollection(db).createIndex(
    { ownerId: 1, slot: 1 },
    {
      name: 'unique_active_user_credential_slot',
      unique: true,
      partialFilterExpression: {
        active: true,
        ownerId: { $type: 'objectId' },
        slot: { $exists: true }
      }
    }
  );

  await tokenCollection(db).createIndex({
    ownerId: 1,
    createdAt: -1
  });
}

export async function createToken(
  db: Db,
  options: {
    name: string;
    ownerId?: ObjectId | null;
    actor?: CredentialAuditActor;
    requestLimit: number;
    userLimit: number;
    expiresAt: Date | null;
  }
) {
  const token = `hlru_${randomBytes(32).toString('hex')}`;

  const record: ApiToken = {
    ownerId: options.ownerId ?? null,
    lastLifecycleEvent: lifecycleEvent(
      'credential.create', options.actor
    ),
    name: options.name,
    tokenHash: hashToken(token),
    prefix: token.slice(0, 13),
    active: true,
    createdAt: new Date(),
    expiresAt: options.expiresAt,
    revokedAt: null,
    lastUsedAt: null,
    requestLimit: options.requestLimit,
    userLimit: options.userLimit,
    requestsUsed: 0,
    usersGenerated: 0
  };

  const collection = tokenCollection(db);

  let insertedId: ObjectId | undefined;

  if (record.ownerId) {
    const owner = await findAdministrator(db, record.ownerId);

    if (!owner?.active || owner.role !== 'user') {
      throw new CredentialOwnerUnavailable(
        'Credential owner is unavailable'
      );
    }

    const { maxUserCredentials } = await getSettings(db);

    // Expired credentials release their numbered slots.
    await collection.updateMany(
      {
        ownerId: record.ownerId,
        active: true,
        expiresAt: { $ne: null, $lte: new Date() }
      },
      { $unset: { slot: '' } }
    );

    // Existing credentials above a reduced policy limit
    // retain their slots and reduce available issuance capacity.
    const higherSlots = await collection.countDocuments({
      ownerId: record.ownerId,
      active: true,
      slot: { $gt: maxUserCredentials },
      $or: [
        { expiresAt: null },
        { expiresAt: { $gt: new Date() } }
      ]
    });

    const availableSlots = Math.max(
      0, maxUserCredentials - higherSlots
    );

    for (let slot = 1; slot <= availableSlots; slot++) {
      try {
        const result = await collection.insertOne({
          ...record,
          slot
        });

        insertedId = result.insertedId;
        break;
      } catch (error) {
        if (!(error instanceof MongoServerError) ||
            error.code !== 11000 ||
            error.keyPattern?.ownerId !== 1 ||
            error.keyPattern?.slot !== 1) {
          throw error;
        }
      }
    }

    if (!insertedId) {
      throw new CredentialLimitExceeded(
        `Maximum ${maxUserCredentials} active credentials per user`
      );
    }
  } else {
    insertedId = (await collection.insertOne(record)).insertedId;
  }

  return {
    id: insertedId.toHexString(),
    token,
    prefix: record.prefix,
    name: record.name
  };
}

export async function listTokens(
  db: Db,
  ownerId?: ObjectId
) {
  return tokenCollection(db)
    .find(
      ownerId ? { ownerId } : {},
      { projection: {
        tokenHash: 0,
        slot: 0,
        lastLifecycleEvent: 0
      } }
    )
    .sort({ createdAt: -1 })
    .toArray();
}

export async function revokeToken(
  db: Db,
  id: string,
  ownerId?: ObjectId,
  actor?: CredentialAuditActor
) {
  if (!/^[a-f0-9]{24}$/i.test(id)) return false;

  const result = await tokenCollection(db).updateOne(
    {
      _id: new ObjectId(id),
      active: true,
      ...(ownerId ? { ownerId } : {})
    },
    {
      $set: {
        active: false,
        revokedAt: new Date(),
        lastLifecycleEvent: lifecycleEvent(
          'credential.revoke', actor
        )
      }
    }
  );

  return result.modifiedCount === 1;
}

export async function findActiveToken(db: Db, token: string) {
  const record = await tokenCollection(db).findOne({
    tokenHash: hashToken(token),
    active: true,
    $or: [
      { expiresAt: null },
      { expiresAt: { $gt: new Date() } }
    ]
  });

  if (!record) return null;

  if (record.ownerId) {
    const owner = await findAdministrator(db, record.ownerId);

    if (!owner?.active || owner.role !== 'user') {
      return null;
    }
  }

  return record;
}

export async function consumeQuota(
  db: Db,
  id: ObjectId,
  count: number,
  authenticatedHash?: string
) {
  const result = await tokenCollection(db).updateOne(
    {
      _id: id,
      active: true,
      ...(authenticatedHash
        ? { tokenHash: authenticatedHash }
        : {}),
      $or: [
        { expiresAt: null },
        { expiresAt: { $gt: new Date() } }
      ],
      $expr: {
        $and: [
          {
            $lt: ['$requestsUsed', '$requestLimit']
          },
          {
            $lte: [
              { $add: ['$usersGenerated', count] },
              '$userLimit'
            ]
          }
        ]
      }
    },
    {
      $inc: {
        requestsUsed: 1,
        usersGenerated: count
      },
      $set: {
        lastUsedAt: new Date()
      }
    }
  );

  return result.modifiedCount === 1;
}

export async function rotateToken(
  db: Db,
  id: string,
  ownerId?: ObjectId,
  actor?: CredentialAuditActor
) {
  if (!/^[a-f0-9]{24}$/i.test(id)) return null;

  if (ownerId) {
    const owner = await findAdministrator(db, ownerId);

    if (!owner?.active || owner.role !== 'user') {
      return null;
    }
  }

  const collection = tokenCollection(db);

  const filter = {
    _id: new ObjectId(id),
    active: true,
    ...(ownerId ? { ownerId } : {}),
    $or: [
      { expiresAt: null },
      { expiresAt: { $gt: new Date() } }
    ]
  };

  const existing = await collection.findOne(filter);

  if (!existing) return null;

  const token = `hlru_${randomBytes(32).toString('hex')}`;
  const prefix = token.slice(0, 13);

  const result = await collection.updateOne(
    {
      ...filter,
      tokenHash: existing.tokenHash
    },
    {
      $set: {
        tokenHash: hashToken(token),
        prefix,
        lastLifecycleEvent: lifecycleEvent(
          'credential.rotate', actor
        )
      }
    }
  );

  if (result.modifiedCount !== 1) return null;

  return {
    id,
    token,
    prefix,
    name: existing.name
  };
}
