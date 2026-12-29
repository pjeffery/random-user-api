import { createHmac } from 'node:crypto';
import { type Db } from 'mongodb';

const windowMs = 15 * 60 * 1000;
const maximumAttempts = 10;

interface LoginCounter {
  _id: string;
  attempts: number;
  expiresAt: Date;
}

function counters(db: Db) {
  return db.collection<LoginCounter>('administrator_login_limits');
}

export async function initialiseLoginThrottle(db: Db) {
  await counters(db).createIndex(
    { expiresAt: 1 },
    { expireAfterSeconds: 0 }
  );
}

export async function consumeLoginAttempt(
  db: Db,
  client: string,
  secret: string,
  now = Date.now()
) {
  const window = Math.floor(now / windowMs);
  const expiresAt = new Date((window + 1) * windowMs);

  const id = createHmac('sha256', secret)
    .update(`administrator-login:${window}:${client}`)
    .digest('hex');

  const result = await counters(db).findOneAndUpdate(
    { _id: id },
    [
      {
        $set: {
          attempts: {
            $min: [
              maximumAttempts + 1,
              { $add: [{ $ifNull: ['$attempts', 0] }, 1] }
            ]
          },
          expiresAt
        }
      }
    ],
    {
      upsert: true,
      returnDocument: 'after'
    }
  );

  if (!result) {
    throw new Error('Login accounting unavailable');
  }

  return {
    allowed: result.attempts <= maximumAttempts,
    retryAfter: Math.max(
      1,
      Math.ceil((expiresAt.getTime() - now) / 1000)
    )
  };
}
