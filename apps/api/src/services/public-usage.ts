import type { Db } from 'mongodb';
import { getPublicSettings } from './public-settings.js';

interface DailyUsage {
  _id: string;
  total: number;
  rejected?: number;
  countries?: Record<string, number>;
}

const dayMs = 86400000;

export async function getPublicUsage(
  db: Db,
  now = Date.now()
) {
  const policy = await getPublicSettings(db);
  const today = Math.floor(now / dayMs);

  const dates = Array.from({ length: 7 }, (_, index) =>
    new Date((today - 6 + index) * dayMs)
      .toISOString().slice(0, 10)
  );

  const records = await db
    .collection<DailyUsage>('public_generation_usage')
    .find(
      {
        _id: {
          $in: dates,
          $gte: new Date(
            (today - policy.retentionDays) * dayMs
          ).toISOString().slice(0, 10)
        },
        expiresAt: { $gt: new Date(now) }
      },
      {
        projection: {
          _id: 1,
          total: 1,
          rejected: 1,
          countries: 1
        }
      }
    )
    .toArray();

  const byDate = new Map(
    records.map(record => [record._id, record])
  );

  const days = dates.map(date => {
    const record = byDate.get(date);

    return {
      date,
      generated: record?.total ?? 0,
      rejected: record?.rejected ?? 0,
      countries: {
        AU: record?.countries?.AU ?? 0,
        GB: record?.countries?.GB ?? 0,
        US: record?.countries?.US ?? 0
      }
    };
  });

  const current = days[days.length - 1];

  return {
    enabled: policy.enabled,
    retentionDays: policy.retentionDays,
    nextReset: new Date((today + 1) * dayMs).toISOString(),
    today: {
      ...current,
      limit: policy.globalDailyLimit,
      remaining: Math.max(
        0,
        policy.globalDailyLimit - current.generated
      )
    },
    sevenDays: {
      generated: days.reduce(
        (total, day) => total + day.generated, 0
      ),
      rejected: days.reduce(
        (total, day) => total + day.rejected, 0
      ),
      countries: {
        AU: days.reduce(
          (total, day) => total + day.countries.AU, 0
        ),
        GB: days.reduce(
          (total, day) => total + day.countries.GB, 0
        ),
        US: days.reduce(
          (total, day) => total + day.countries.US, 0
        )
      }
    },
    days
  };
}
