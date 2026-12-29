import { createHmac } from 'node:crypto';
import { type Db, MongoServerError } from 'mongodb';
import type { PublicSettings } from './public-settings.js';

const dayMs = 86400000;
const minuteMs = 60000;

interface ClientCounter {
  total: number;
  minute: number;
  minuteCount: number;
}

interface DailyCounter {
  _id: string;
  total: number;
  rejected?: number;
  clients: Record<string, ClientCounter>;
  countries: Record<string, number>;
  expiresAt: Date;
}

function collection(db: Db) {
  return db.collection<DailyCounter>('public_generation_usage');
}

export async function initialisePublicQuota(db: Db) {
  await collection(db).createIndex(
    { expiresAt: 1 },
    { expireAfterSeconds: 0 }
  );
}

export async function consumePublicQuota(
  db: Db,
  client: string,
  country: 'AU' | 'GB' | 'US',
  settings: PublicSettings,
  secret: string,
  now = Date.now()
) {
  const day = Math.floor(now / dayMs);
  const minute = Math.floor(now / minuteMs);
  const id = new Date(day * dayMs).toISOString().slice(0, 10);

  const clientId = createHmac('sha256', secret)
    .update(`${id}:${client}`)
    .digest('hex');

  const prefix = `clients.${clientId}`;

  const minuteCount = {
    $cond: [
      { $eq: [`$${prefix}.minute`, minute] },
      { $ifNull: [`$${prefix}.minuteCount`, 0] },
      0
    ]
  };

  try {
    await collection(db).updateOne(
      { _id: id },
      {
        $setOnInsert: {
          total: 0,
          clients: {},
          countries: {},
          expiresAt: new Date(
            (day + 1 + settings.retentionDays) * dayMs
          )
        }
      },
      { upsert: true }
    );
  } catch (error) {
    if (!(error instanceof MongoServerError && error.code === 11000)) {
      throw error;
    }
  }

  const result = await collection(db).updateOne(
    {
      _id: id,
      $expr: {
        $and: [
          { $lt: ['$total', settings.globalDailyLimit] },
          {
            $lt: [
              { $ifNull: [`$${prefix}.total`, 0] },
              settings.requestsPerDay
            ]
          },
          {
            $lte: [
              { $ifNull: [`$${prefix}.minute`, minute] },
              minute
            ]
          },
          { $lt: [minuteCount, settings.requestsPerMinute] }
        ]
      }
    },
    [
      {
        $set: {
          total: { $add: ['$total', 1] },
          [`${prefix}.total`]: {
            $add: [
              { $ifNull: [`$${prefix}.total`, 0] },
              1
            ]
          },
          [`${prefix}.minute`]: minute,
          [`${prefix}.minuteCount`]: {
            $add: [minuteCount, 1]
          },
          [`countries.${country}`]: {
            $add: [
              { $ifNull: [`$countries.${country}`, 0] },
              1
            ]
          }
        }
      }
    ]
  );

  if (result.modifiedCount === 1) {
    return { allowed: true, retryAfter: 0 };
  }

  const current = await collection(db).findOne(
    { _id: id },
    {
      projection: {
        total: 1,
        [prefix]: 1
      }
    }
  );

  const dailyLimitReached =
    (current?.total ?? 0) >= settings.globalDailyLimit ||
    (current?.clients?.[clientId]?.total ?? 0) >= settings.requestsPerDay;

  await collection(db).updateOne(
    { _id: id },
    [
      {
        $set: {
          rejected: {
            $min: [
              1000000000,
              { $add: [{ $ifNull: ['$rejected', 0] }, 1] }
            ]
          }
        }
      }
    ]
  );

  const latestMinute = Math.max(
    minute,
    current?.clients?.[clientId]?.minute ?? minute
  );

  const boundary = dailyLimitReached
    ? (day + 1) * dayMs
    : (latestMinute + 1) * minuteMs;

  return {
    allowed: false,
    retryAfter: Math.max(1, Math.ceil((boundary - now) / 1000))
  };
}
