import type { Db } from 'mongodb';
import { z } from 'zod';

export const publicSettingsSchema = z.object({
  enabled: z.boolean(),
  requestsPerMinute: z.number().int().min(1).max(100),
  requestsPerDay: z.number().int().min(1).max(1000),
  globalDailyLimit: z.number().int().min(1).max(10000),
  retentionDays: z.number().int().min(1).max(90)
}).strict().refine(
  value => value.requestsPerMinute <= value.requestsPerDay,
  {
    path: ['requestsPerMinute'],
    message: 'Minute limit cannot exceed daily limit'
  }
);

export type PublicSettings = z.infer<typeof publicSettingsSchema>;

export const publicDefaults: PublicSettings = {
  enabled: true,
  requestsPerMinute: 10,
  requestsPerDay: 100,
  globalDailyLimit: 10000,
  retentionDays: 30
};

interface SettingsDocument extends PublicSettings {
  _id: string;
  updatedAt: Date;
}

function collection(db: Db) {
  return db.collection<SettingsDocument>('public_generation_settings');
}

export async function getPublicSettings(db: Db) {
  const stored = await collection(db).findOne({ _id: 'global' });

  return publicSettingsSchema.parse({
    enabled: stored?.enabled ?? publicDefaults.enabled,
    requestsPerMinute:
      stored?.requestsPerMinute ?? publicDefaults.requestsPerMinute,
    requestsPerDay:
      stored?.requestsPerDay ?? publicDefaults.requestsPerDay,
    globalDailyLimit:
      stored?.globalDailyLimit ?? publicDefaults.globalDailyLimit,
    retentionDays:
      stored?.retentionDays ?? publicDefaults.retentionDays
  });
}

export async function savePublicSettings(
  db: Db,
  input: PublicSettings
) {
  const settings = publicSettingsSchema.parse(input);

  await collection(db).updateOne(
    { _id: 'global' },
    {
      $set: {
        ...settings,
        updatedAt: new Date()
      }
    },
    { upsert: true }
  );

  await reconcilePublicRetention(db);

  return settings;
}


export async function reconcilePublicRetention(db: Db) {
  const settings = await getPublicSettings(db);
  const expiry = (dateField: string) => ({
    $dateAdd: {
      startDate: {
        $dateFromString: {
          dateString: dateField,
          format: '%Y-%m-%d',
          timezone: 'UTC'
        }
      },
      unit: 'day',
      amount: settings.retentionDays + 1
    }
  });

  await db.collection('public_generation_usage').updateMany(
    { expiresAt: { $gt: new Date() } },
    [{ $set: { expiresAt: expiry('$_id') } }]
  );

  await db.collection('generation_usage').updateMany(
    {
      channel: 'public',
      expiresAt: { $gt: new Date() }
    },
    [{ $set: { expiresAt: expiry('$date') } }]
  );

}
