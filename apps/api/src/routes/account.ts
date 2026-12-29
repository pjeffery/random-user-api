import { getSettings } from '../services/service-settings.js';
import { Router } from 'express';
import type { Db } from 'mongodb';
import { z } from 'zod';

import { requireAccountSession } from './operator.js';
import { getAccountQuota } from '../services/account-quota.js';

import {
  findAdministrator,
  hashPassword,
  verifyPassword,
  validPassword,
  updateAdministratorPassword
} from '../services/administrators.js';

const passwordSchema = z.object({
  currentPassword: z.string().max(256),
  password: z.string().refine(validPassword)
}).strict();

export function accountRouter(db: Db) {
  const router = Router();

  router.use(requireAccountSession(db));

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/', async (_req, res) => {
    const account = res.locals.administrator;

    res.json({
      id: account._id.toHexString(),
      username: account.username,
      role: account.role,
      createdAt: account.createdAt
    });
  });

  router.get('/generation-settings', async (_req, res) => {
    const settings = await getSettings(db);

    res.json({
      defaultCountry: settings.defaultCountry,
      defaultCount: settings.defaultCount,
      maxBatchSize: settings.maxBatchSize
    });
  });

  router.get('/usage', async (_req, res) => {
    const account = res.locals.administrator;

    if (account.role !== 'user') {
      res.status(403).json({
        error: 'Ordinary user account required'
      });
      return;
    }

    const quota = await getAccountQuota(db, account._id);

    if (!quota) {
      res.status(403).json({
        error: 'Account unavailable'
      });
      return;
    }

    res.json(quota);
  });

  router.put('/password', async (req, res) => {
    const parsed = passwordSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid password details'
      });
      return;
    }

    const session = res.locals.administrator;
    const account = await findAdministrator(db, session._id);

    if (!account?.active ||
        account.credentialVersion !== session.credentialVersion) {
      res.status(401).json({
        error: 'Sign in required'
      });
      return;
    }

    if (!await verifyPassword(
      parsed.data.currentPassword,
      account.passwordHash
    )) {
      res.status(403).json({
        error: 'Current password is incorrect'
      });
      return;
    }

    const passwordHash = await hashPassword(parsed.data.password);

    const updated = await updateAdministratorPassword(
      db,
      account._id,
      account.credentialVersion,
      passwordHash
    );

    if (!updated) {
      res.status(409).json({
        error: 'Account changed concurrently. Retry.'
      });
      return;
    }

    await db.collection('operator_audit').insertOne({
      action: 'account.password.change',
      administratorId: account._id,
      targetAdministratorId: account._id,
      createdAt: new Date()
    });

    res.json({
      updated: true,
      signInRequired: true
    });
  });

  return router;
}
