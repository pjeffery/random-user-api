import { recordCredentialAudit } from '../services/credential-audit.js';
import type { CredentialAuditActor } from '../services/tokens.js';
import { Router } from 'express';
import type { Db } from 'mongodb';
import { z } from 'zod';

import { requireAccountSession } from './operator.js';
import { getSettings } from '../services/service-settings.js';

import {
  createToken,
  listTokens,
  rotateToken,
  revokeToken,
  CredentialLimitExceeded,
  CredentialOwnerUnavailable
} from '../services/tokens.js';

const createSchema = z.object({
  name: z.string().trim().min(1).max(100)
}).strict();

export function accountCredentialsRouter(db: Db) {
  const router = Router();

  router.use(requireAccountSession(db));

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');

    if (res.locals.administrator.role !== 'user') {
      res.status(403).json({
        error: 'Ordinary user account required'
      });
      return;
    }

    next();
  });

  function auditActor(res: {
    locals: Record<string, any>
  }): CredentialAuditActor {
    return {
      administratorId: res.locals.administrator?._id ?? null,
      source: res.locals.administrator
        ? 'account-session'
        : 'operator-bearer'
    };
  }

  router.get('/', async (_req, res) => {
    const settings = await getSettings(db);

    res.json({
      maxUserCredentials: settings.maxUserCredentials,
      results: await listTokens(
        db, res.locals.administrator._id
      )
    });
  });

  router.post('/', async (req, res) => {
    const parsed = createSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid credential configuration'
      });
      return;
    }

    const settings = await getSettings(db);

    try {
      const credential = await createToken(db, {
        name: parsed.data.name,
        ownerId: res.locals.administrator._id,
        actor: auditActor(res),
        requestLimit: settings.defaultRequestLimit,
        userLimit: settings.defaultUserLimit,
        expiresAt: new Date(
          Date.now() + settings.defaultExpiryDays * 86400000
        )
      });

      await recordCredentialAudit(
      db, 'credential.create', credential.id, auditActor(res)
    );

      res.status(201).json(credential);
    } catch (error) {
      if (error instanceof CredentialLimitExceeded) {
        res.status(409).json({ error: error.message });
        return;
      }

      if (error instanceof CredentialOwnerUnavailable) {
        res.status(403).json({ error: error.message });
        return;
      }

      throw error;
    }
  });

  router.delete('/:id', async (req, res) => {
    const revoked = await revokeToken(
      db,
      req.params.id,
      res.locals.administrator._id,
      auditActor(res)
    );

    if (!revoked) {
      res.status(404).json({
        error: 'Active credential not found'
      });
      return;
    }

    await recordCredentialAudit(
      db, 'credential.revoke', req.params.id, auditActor(res)
    );

    res.json({ status: 'revoked' });
  });


  router.post('/:id/rotate', async (req, res) => {
    if (!z.object({}).strict().safeParse(req.body ?? {}).success) {
      res.status(400).json({
        error: 'Rotation does not accept configuration overrides'
      });
      return;
    }

    const credential = await rotateToken(
      db, req.params.id, res.locals.administrator._id,
      auditActor(res)
    );

    if (!credential) {
      res.status(404).json({
        error: 'Active credential not found or changed concurrently'
      });
      return;
    }

    await recordCredentialAudit(
      db, 'credential.rotate', credential.id, auditActor(res)
    );

    res.json(credential);
  });

  return router;
}
