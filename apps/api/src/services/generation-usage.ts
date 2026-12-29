import { getPublicSettings } from './public-settings.js';
import { type Db, MongoServerError } from 'mongodb';

export type GenerationChannel = 'public' | 'api' | 'administrator';
export type GenerationCountry = 'AU' | 'GB' | 'US';

type Outcome = 'admitted' | 'generated' | 'rejected' | 'failed';

interface DailyUsage {
  _id: string;
  date: string;
  channel: GenerationChannel;
  admitted?: number;
  generated?: number;
  rejected?: number;
  failed?: number;
  countries?: Partial<Record<GenerationCountry, number>>;
  reasons?: Record<string, number>;
  expiresAt: Date;
}

const dayMs = 86400000;
const maximumCounter = 1000000000;

function collection(db: Db) {
  return db.collection<DailyUsage>('generation_usage');
}

export async function initialiseGenerationUsage(db: Db) {
  await collection(db).createIndex(
    { expiresAt: 1 },
    { expireAfterSeconds: 0 }
  );
}

export async function recordGenerationUsage(
  db: Db,
  channel: GenerationChannel,
  outcome: Outcome,
  options: {
    country?: GenerationCountry;
    count?: number;
    reason?: 'invalid' | 'batch-limit' | 'quota' | 'disabled' | 'generation';
    retentionDays?: number;
    now?: number;
  } = {}
) {
  const now = options.now ?? Date.now();
  const day = Math.floor(now / dayMs);
  const date = new Date(day * dayMs).toISOString().slice(0, 10);
  const count = outcome === 'generated' ? options.count ?? 1 : 1;

  const increment = (field: string, amount: number) => ({
    $min: [
      maximumCounter,
      { $add: [{ $ifNull: [`$${field}`, 0] }, amount] }
    ]
  });

  const updates: Record<string, unknown> = {
    date,
    channel,
    expiresAt: {
      $ifNull: [
        '$expiresAt',
        new Date(
          (day + 1 + (options.retentionDays ?? 30)) * dayMs
        )
      ]
    },
    [outcome]: increment(outcome, count)
  };

  if (outcome === 'generated' && options.country) {
    const field = `countries.${options.country}`;
    updates[field] = increment(field, count);
  }

  if (options.reason) {
    const field = `reasons.${options.reason}`;
    updates[field] = increment(field, 1);
  }

  const filter = { _id: `${channel}:${date}` };
  const pipeline = [{ $set: updates }];

  try {
    await collection(db).updateOne(
      filter, pipeline, { upsert: true }
    );
  } catch (error) {
    if (!(error instanceof MongoServerError && error.code === 11000)) {
      throw error;
    }

    const result = await collection(db).updateOne(
      filter, pipeline, { upsert: false }
    );

    if (result.matchedCount !== 1) {
      throw new Error('Unable to recover concurrent usage record creation');
    }
  }
}

export async function getGenerationUsage(
  db: Db,
  channel: GenerationChannel,
  now = Date.now()
) {
  const day = Math.floor(now / dayMs);

  const dates = Array.from({ length: 7 }, (_, index) =>
    new Date((day - 6 + index) * dayMs)
      .toISOString().slice(0, 10)
  );

  const retentionDays = channel === 'public'
    ? (await getPublicSettings(db)).retentionDays
    : 30;

  const earliestDate = new Date(
    (day - retentionDays) * dayMs
  ).toISOString().slice(0, 10);

  const records = await collection(db).find({
    channel,
    date: { $in: dates, $gte: earliestDate },
    expiresAt: { $gt: new Date(now) }
  }).toArray();

  const days = dates.map(date => {
    const record = records.find(item => item.date === date);

    return {
      date,
      recorded: Boolean(record),
      admitted: record?.admitted ?? 0,
      generated: record?.generated ?? 0,
      rejected: record?.rejected ?? 0,
      failed: record?.failed ?? 0,
      countries: {
        AU: record?.countries?.AU ?? 0,
        GB: record?.countries?.GB ?? 0,
        US: record?.countries?.US ?? 0
      }
    };
  });

  const sevenDays = days.reduce(
    (total, item) => ({
      admitted: total.admitted + item.admitted,
      generated: total.generated + item.generated,
      rejected: total.rejected + item.rejected,
      failed: total.failed + item.failed,
      countries: {
        AU: total.countries.AU + item.countries.AU,
        GB: total.countries.GB + item.countries.GB,
        US: total.countries.US + item.countries.US
      }
    }),
    {
      admitted: 0,
      generated: 0,
      rejected: 0,
      failed: 0,
      countries: { AU: 0, GB: 0, US: 0 }
    }
  );

  return {
    channel,
    today: days[6],
    sevenDays,
    days
  };
}
