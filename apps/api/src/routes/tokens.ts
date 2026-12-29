import { recordCredentialAudit } from '../services/credential-audit.js';
import type { CredentialAuditActor } from '../services/tokens.js';
import { Router } from 'express';
import type { Db } from 'mongodb';
import { z } from 'zod';
import { getSettings } from '../services/service-settings.js';
import { requireOperator } from '../middleware/auth.js';
import { requireSession } from './operator.js';
import {
  createToken,
  listTokens,
  rotateToken,
  revokeToken
} from '../services/tokens.js';

const schema = z.object({
  name: z.string().trim().min(1).max(100),
  requestLimit: z.number().int().min(1).max(1000000),
  userLimit: z.number().int().min(1).max(10000000),
  expiresInDays: z.number().int().min(1).max(365).nullable()
});

export function tokensRouter(db: Db) {
  const router = Router();

  router.use((req, res, next) => {
    if (req.headers.authorization) {
      return requireOperator(req, res, next);
    }

    return requireSession(db)(req, res, next);
  });
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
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
    res.json({ results: await listTokens(db) });
  });

  router.post('/', async (req, res) => {
    const settings = await getSettings(db);

    const result = schema.safeParse({
      requestLimit: settings.defaultRequestLimit,
      userLimit: settings.defaultUserLimit,
      expiresInDays: settings.defaultExpiryDays,
      ...req.body
    });

    if (!result.success) {
      res.status(400).json({
        error: 'Invalid token configuration',
        details: result.error.issues
      });
      return;
    }

    const options = result.data;

    const token = await createToken(db, {
      name: options.name,
      actor: auditActor(res),
      requestLimit: options.requestLimit,
      userLimit: options.userLimit,
      expiresAt: options.expiresInDays === null
        ? null
        : new Date(Date.now() + options.expiresInDays * 86400000)
    });

    await recordCredentialAudit(
      db, 'credential.create', token.id, auditActor(res)
    );

    res.status(201).json(token);
  });

  router.delete('/:id', async (req, res) => {
    const revoked = await revokeToken(db, req.params.id, undefined, auditActor(res));

    if (!revoked) {
      res.status(404).json({ error: 'Active token not found' });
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
      db, req.params.id, undefined, auditActor(res)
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
