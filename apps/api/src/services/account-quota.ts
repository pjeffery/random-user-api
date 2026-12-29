import type { AdministratorRegistry } from './administrators.js';
import type { Db, ObjectId } from 'mongodb';

import { getSettings } from './service-settings.js';

const dayMs = 86400000;

export async function consumeAccountQuota(
  db: Db,
  ownerId: ObjectId,
  count: number,
  now = Date.now(),
  credentialVersion?: number
): Promise<boolean> {
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new Error('Invalid account consumption count');
  }

  const settings = await getSettings(db);

  const day = new Date(now).toISOString().slice(0, 10);

  const result = await db
    .collection<AdministratorRegistry>('administrator_registry')
    .updateOne(
      {
        _id: 'global',
        accounts: {
          $elemMatch: {
            _id: ownerId,
            active: true,
            role: 'user',
            ...(credentialVersion === undefined
              ? {}
              : { credentialVersion })
          }
        },
        $expr: {
          $anyElementTrue: [
            {
              $map: {
                input: '$accounts',
                as: 'account',
                in: {
                  $and: [
                    { $eq: ['$$account._id', ownerId] },
                    { $eq: ['$$account.active', true] },
                    { $eq: ['$$account.role', 'user'] },
                    ...(credentialVersion === undefined
                      ? []
                      : [{
                          $eq: [
                            '$$account.credentialVersion',
                            credentialVersion
                          ]
                        }]),
                    {
                      $lte: [
                        { $ifNull: ['$$account.quota.day', ''] },
                        day
                      ]
                    },
                    {
                      $lt: [
                        {
                          $cond: [
                            { $eq: ['$$account.quota.day', day] },
                            { $ifNull: ['$$account.quota.requests', 0] },
                            0
                          ]
                        },
                        settings.defaultRequestLimit
                      ]
                    },
                    {
                      $lte: [
                        {
                          $add: [
                            {
                              $cond: [
                                { $eq: ['$$account.quota.day', day] },
                                { $ifNull: ['$$account.quota.identities', 0] },
                                0
                              ]
                            },
                            count
                          ]
                        },
                        settings.defaultUserLimit
                      ]
                    }
                  ]
                }
              }
            }
          ]
        }
      },
      [
        {
          $set: {
            accounts: {
              $map: {
                input: '$accounts',
                as: 'account',
                in: {
                  $cond: [
                    { $eq: ['$$account._id', ownerId] },
                    {
                      $mergeObjects: [
                        '$$account',
                        {
                          quota: {
                            day,
                            requests: {
                              $add: [
                                {
                                  $cond: [
                                    { $eq: ['$$account.quota.day', day] },
                                    { $ifNull: ['$$account.quota.requests', 0] },
                                    0
                                  ]
                                },
                                1
                              ]
                            },
                            identities: {
                              $add: [
                                {
                                  $cond: [
                                    { $eq: ['$$account.quota.day', day] },
                                    { $ifNull: ['$$account.quota.identities', 0] },
                                    0
                                  ]
                                },
                                count
                              ]
                            }
                          }
                        }
                      ]
                    },
                    '$$account'
                  ]
                }
              }
            }
          }
        }
      ]
    );

  return result.modifiedCount === 1;
}

export async function getAccountQuota(
  db: Db,
  ownerId: ObjectId,
  now = Date.now(),
  includeDisabled = false
) {
  const settings = await getSettings(db);
  const day = new Date(now).toISOString().slice(0, 10);

  const registry = await db
    .collection<AdministratorRegistry>('administrator_registry')
    .findOne(
      { _id: 'global', 'accounts._id': ownerId },
      {
        projection: {
          accounts: {
            $elemMatch: { _id: ownerId }
          }
        }
      }
    );

  const account = registry?.accounts[0];

  if (!account || account.role !== 'user' ||
      (!includeDisabled && !account.active)) {
    return null;
  }

  const quota = account.quota?.day === day
    ? account.quota
    : { requests: 0, identities: 0 };

  return {
    day,
    nextReset: new Date(
      (Math.floor(now / dayMs) + 1) * dayMs
    ).toISOString(),
    requests: {
      used: quota.requests,
      limit: settings.defaultRequestLimit,
      remaining: Math.max(
        0, settings.defaultRequestLimit - quota.requests
      )
    },
    identities: {
      used: quota.identities,
      limit: settings.defaultUserLimit,
      remaining: Math.max(
        0, settings.defaultUserLimit - quota.identities
      )
    }
  };
}
