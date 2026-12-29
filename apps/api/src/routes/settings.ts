import { Router } from 'express';
import type { Db } from 'mongodb';
import { requireSession } from './operator.js';
import {
  getSettings,
  saveSettings,
  settingsSchema
} from '../services/service-settings.js';

export function settingsRouter(db: Db) {
  const router = Router();

  router.use(requireSession(db));

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/', async (_req, res) => {
    res.json(await getSettings(db));
  });

  router.put('/', async (req, res) => {
    const parsed = settingsSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid service configuration',
        issues: parsed.error.issues
      });
      return;
    }

    const settings = await saveSettings(db, parsed.data);

    await db.collection('operator_audit').insertOne({
      action: 'settings.update',
      settings,
      createdAt: new Date()
    });

    res.json(settings);
  });

  return router;
}
