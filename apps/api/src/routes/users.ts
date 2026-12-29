import { consumeAccountQuota } from '../services/account-quota.js';
import { recordGenerationUsage } from '../services/generation-usage.js';
import { Router } from 'express';
import type { Db } from 'mongodb';
import { z } from 'zod';
import { getSettings } from '../services/service-settings.js';
import {
  generateUsers, selectUserFields, userFields
} from '../../../../packages/generator/index.js';
import { requireApiToken } from '../middleware/auth.js';
import { consumeQuota } from '../services/tokens.js';

import { toCsv } from '../../../../packages/generator/csv.js';

const querySchema = z.object({
  format: z.enum(['json', 'csv']).default('json'),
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

export function usersRouter(db: Db) {
  const router = Router();

  router.use(requireApiToken(db));

  router.get('/', async (req, res) => {
    const now = Date.now();
    const settings = await getSettings(db);

    const result = querySchema.safeParse({
      country: settings.defaultCountry,
      count: settings.defaultCount,
      ...req.query
    });

    if (!result.success) {
      await recordGenerationUsage(db, 'api', 'rejected', {
        now,
        reason: 'invalid'
      });
      res.status(400).json({
        error: 'Invalid generation parameters',
        details: result.error.issues
      });
      return;
    }

    if (result.data.count > settings.maxBatchSize) {
      await recordGenerationUsage(db, 'api', 'rejected', {
        now,
        country: result.data.country,
        reason: 'batch-limit'
      });
      res.status(400).json({
        error: `Maximum batch size is ${settings.maxBatchSize}`
      });
      return;
    }

    const credential = res.locals.apiToken;

    const credentialAllowed = await consumeQuota(
      db,
      credential._id,
      result.data.count,
      credential.tokenHash
    );

    const allowed = credentialAllowed && (
      !credential.ownerId ||
      await consumeAccountQuota(
        db,
        credential.ownerId,
        result.data.count,
        now
      )
    );

    if (!allowed) {
      await recordGenerationUsage(db, 'api', 'rejected', {
        now,
        country: result.data.country,
        reason: 'quota'
      });
      res.status(429).json({
        error: 'API quota exceeded or token no longer active'
      });
      return;
    }

    const usageOptions = {
      now,
      country: result.data.country
    };

    await recordGenerationUsage(
      db, 'api', 'admitted', usageOptions
    );

    const users = await (async () => {
      try {
        return generateUsers(result.data);
      } catch (error) {
        await recordGenerationUsage(db, 'api', 'failed', {
          ...usageOptions,
          reason: 'generation'
        });
        throw error;
      }
    })();

    await recordGenerationUsage(db, 'api', 'generated', {
      ...usageOptions,
      count: users.length
    });

    if (result.data.format === 'csv') {
      res.set('Cache-Control', 'no-store');
      res.set(
        'Content-Disposition',
        'attachment; filename="random-users.csv"'
      );
      res.type('text/csv');
      res.send(toCsv(selectUserFields(users, result.data.fields)));
      return;
    }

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
