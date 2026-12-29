import type { Db } from 'mongodb';
import { z } from 'zod';

export const settingsSchema = z.object({
  defaultCountry: z.enum(['AU', 'GB', 'US']),
  defaultCount: z.number().int().min(1).max(100),
  maxBatchSize: z.number().int().min(1).max(100),
  defaultRequestLimit: z.number().int().min(1).max(1000000),
  defaultUserLimit: z.number().int().min(1).max(10000000),
  defaultExpiryDays: z.number().int().min(1).max(365),
  maxUserCredentials: z.number().int().min(1).max(100).default(5)
}).refine(
  value => value.defaultCount <= value.maxBatchSize,
  {
    path: ['defaultCount'],
    message: 'Default count cannot exceed maximum batch size'
  }
);

export type ServiceSettings = z.infer<typeof settingsSchema>;

export const defaults: ServiceSettings = {
  defaultCountry: 'AU',
  defaultCount: 5,
  maxBatchSize: 100,
  defaultRequestLimit: 1000,
  defaultUserLimit: 10000,
  defaultExpiryDays: 30,
  maxUserCredentials: 5
};

interface SettingsDocument extends ServiceSettings {
  _id: string;
  updatedAt: Date;
}

function collection(db: Db) {
  return db.collection<SettingsDocument>('service_settings');
}

export async function getSettings(db: Db): Promise<ServiceSettings> {
  const stored = await collection(db).findOne({ _id: 'global' });

  return settingsSchema.parse({
    ...defaults,
    ...stored
  });
}

export async function saveSettings(
  db: Db,
  input: ServiceSettings
) {
  const settings = settingsSchema.parse(input);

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

  return settings;
}
