import { Router } from 'express';
import type { Db } from 'mongodb';
import { requireSession } from './operator.js';
import { getPublicUsage } from '../services/public-usage.js';

export function publicUsageRouter(db: Db) {
  const router = Router();

  router.use(requireSession(db));

  router.get('/', async (_req, res) => {
    res.set('Cache-Control', 'no-store');

    try {
      res.json(await getPublicUsage(db));
    } catch {
      res.status(503).json({
        error: 'Public usage reporting temporarily unavailable'
      });
    }
  });

  return router;
}
