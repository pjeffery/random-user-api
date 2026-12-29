import { recordGenerationUsage } from '../services/generation-usage.js';
import { Router } from 'express';
import type { Db } from 'mongodb';
import { z } from 'zod';

import {
  generateUsers
} from '../../../../packages/generator/index.js';

import { getPublicSettings } from '../services/public-settings.js';
import { consumePublicQuota } from '../services/public-quota.js';

const schema = z.object({
  country: z.enum(['AU', 'GB', 'US'])
}).strict();

export function publicRouter(db: Db, secret: string) {
  const router = Router();

  router.post('/generate', async (req, res) => {
    const now = Date.now();
    try {
      const settings = await getPublicSettings(db);
      const parsed = schema.safeParse(req.body);

      if (!parsed.success || Object.keys(req.query).length > 0) {
        await recordGenerationUsage(db, 'public', 'rejected', {
          now,
          reason: 'invalid',
          retentionDays: settings.retentionDays
        });

        res.status(400).json({
          error: 'Only a supported country may be supplied'
        });
        return;
      }

      if (!settings.enabled) {
        await recordGenerationUsage(db, 'public', 'rejected', {
          now,
          reason: 'disabled',
          retentionDays: settings.retentionDays
        });
        res.status(503).json({
          error: 'Public generation is currently disabled'
        });
        return;
      }

      const country = parsed.data.country;

      const result = await consumePublicQuota(
        db,
        req.ip ?? 'unknown',
        country,
        settings,
        secret,
        now
      );

      if (!result.allowed) {
        await recordGenerationUsage(db, 'public', 'rejected', {
          now,
          country,
          reason: 'quota',
          retentionDays: settings.retentionDays
        });
        res.set('Retry-After', String(result.retryAfter));
        res.status(429).json({
          error: 'Public generation limit reached'
        });
        return;
      }

      const usageOptions = {
        now,
        country,
        retentionDays: settings.retentionDays
      };

      await recordGenerationUsage(
        db, 'public', 'admitted', usageOptions
      );

      const users = await (async () => {
        try {
          return generateUsers({ country, count: 1 });
        } catch (error) {
          await recordGenerationUsage(db, 'public', 'failed', {
            ...usageOptions,
            reason: 'generation'
          });
          throw error;
        }
      })();

      await recordGenerationUsage(db, 'public', 'generated', {
        ...usageOptions,
        count: users.length
      });

      res.json({
        count: 1,
        country,
        results: users
      });
    } catch {
      res.status(503).json({
        error: 'Public generation temporarily unavailable'
      });
    }
  });

  return router;
}
