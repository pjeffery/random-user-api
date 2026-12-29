import { consumeAccountQuota } from '../services/account-quota.js';
import { recordGenerationUsage } from '../services/generation-usage.js';
import { Router } from 'express';
import type { Db } from 'mongodb';
import { z } from 'zod';
import { getSettings } from '../services/service-settings.js';
import { requireAccountSession } from './operator.js';
import {
  generateUsers, selectUserFields, userFields
} from '../../../../packages/generator/index.js';

const schema = z.object({
  country: z.enum(['AU', 'GB', 'US']),
  count: z.coerce.number().int().min(1).max(100),
  seed: z.coerce.number().int().min(0).max(2147483647).optional(),
  fields: z.string().min(1).max(512).refine(
    value => value.split(',').every(
      field => (userFields as readonly string[]).includes(field)
    ),
    { message: 'Unknown generation field' }
  ).optional()
});

export function operatorUsersRouter(db: Db) {
  const router = Router();

  router.use(requireAccountSession(db));

  router.post('/', async (req, res) => {
    const now = Date.now();
    const settings = await getSettings(db);

    const result = schema.safeParse({
      country: settings.defaultCountry,
      count: settings.defaultCount,
      ...req.body
    });

    if (!result.success) {
      await recordGenerationUsage(db, 'administrator', 'rejected', {
        now,
        reason: 'invalid'
      });
      res.status(400).json({
        error: 'Invalid generation parameters'
      });
      return;
    }

    if (result.data.count > settings.maxBatchSize) {
      await recordGenerationUsage(db, 'administrator', 'rejected', {
        now,
        country: result.data.country,
        reason: 'batch-limit'
      });
      res.status(400).json({
        error: `Maximum batch size is ${settings.maxBatchSize}`
      });
      return;
    }

    const usageOptions = {
      now,
      country: result.data.country
    };

    const account = res.locals.administrator;

    if (account.role === 'user') {
      const allowed = await consumeAccountQuota(
        db, account._id, result.data.count, now,
        account.credentialVersion
      );

      if (!allowed) {
        await recordGenerationUsage(
          db, 'administrator', 'rejected', {
            ...usageOptions,
            reason: 'quota'
          }
        );

        res.status(429).json({
          error: 'Daily account allowance exceeded or account unavailable'
        });
        return;
      }
    }

    await recordGenerationUsage(
      db, 'administrator', 'admitted', usageOptions
    );

    const users = await (async () => {
      try {
        return generateUsers(result.data);
      } catch (error) {
        await recordGenerationUsage(db, 'administrator', 'failed', {
          ...usageOptions,
          reason: 'generation'
        });
        throw error;
      }
    })();

    await recordGenerationUsage(db, 'administrator', 'generated', {
      ...usageOptions,
      count: users.length
    });

    await db.collection('operator_audit').insertOne({
      action: 'users.generate',
      administratorId: res.locals.administrator._id,
      count: users.length,
      country: result.data.country,
      createdAt: new Date()
    });

    res.set('Cache-Control', 'no-store');

    res.json({
      count: users.length,
      country: result.data.country,
      seed: result.data.seed ?? null,
      results: selectUserFields(users, result.data.fields)
    });
  });

  return router;
}
