import { Router } from 'express';
import type { Db } from 'mongodb';
import { requireSession } from './operator.js';

import {
  getPublicSettings,
  savePublicSettings,
  publicSettingsSchema
} from '../services/public-settings.js';

export function publicSettingsRouter(db: Db) {
  const router = Router();

  router.use(requireSession(db));

  router.get('/', async (_req, res) => {
    res.json(await getPublicSettings(db));
  });

  router.put('/', async (req, res) => {
    const parsed = publicSettingsSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid public generation configuration',
        issues: parsed.error.issues
      });
      return;
    }

    const settings = await savePublicSettings(db, parsed.data);

    await db.collection('operator_audit').insertOne({
      action: 'public-settings.update',
      administratorId: res.locals.administrator._id,
      settings,
      createdAt: new Date()
    });

    res.json(settings);
  });

  return router;
}
