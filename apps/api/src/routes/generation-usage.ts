import { Router } from 'express';
import type { Db } from 'mongodb';
import { z } from 'zod';
import { requireSession } from './operator.js';
import { getGenerationUsage } from '../services/generation-usage.js';

const channelSchema = z.enum([
  'public', 'api', 'administrator'
]);

export function generationUsageRouter(db: Db) {
  const router = Router();

  router.use(requireSession(db));

  router.get('/:channel', async (req, res) => {
    const channel = channelSchema.safeParse(req.params.channel);

    if (!channel.success) {
      res.status(400).json({
        error: 'Invalid generation channel'
      });
      return;
    }

    try {
      res.set('Cache-Control', 'no-store');
      res.json(await getGenerationUsage(db, channel.data));
    } catch {
      res.status(503).json({
        error: 'Generation usage temporarily unavailable'
      });
    }
  });

  return router;
}
