import { getAccountQuota } from '../services/account-quota.js';
import { accountRoles } from '../services/account-rules.js';
import { Router } from 'express';
import { ObjectId, type Db } from 'mongodb';
import { z } from 'zod';
import { requireSession } from './operator.js';
import {
  listAdministrators,
  findAdministrator,
  updateAdministratorPassword,
  setAdministratorStatus,
  AdministratorConflict,
  createAdministrator,
  normaliseUsername,
  validUsername,
  validPassword,
  hashPassword,
  verifyPassword
} from '../services/administrators.js';

const passwordSchema = z.string().refine(validPassword, {
  message: 'Password must contain at least 12 characters and at most 256 bytes'
});

const createSchema = z.object({
  username: z.string()
    .transform(normaliseUsername)
    .refine(validUsername),
  password: passwordSchema,
  role: z.enum(accountRoles).default('platform-admin')
}).strict();

const changeSchema = z.object({
  currentPassword: z.string().max(256).optional(),
  password: passwordSchema
}).strict();

export function administratorsRouter(db: Db) {
  const router = Router();

  router.use(requireSession(db));

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/', async (_req, res) => {
    const accounts = await listAdministrators(db);

    const now = Date.now();

    res.json({
      results: await Promise.all(accounts.map(async account => ({
        id: account._id.toHexString(),
        username: account.username,
        role: account.role,
        active: account.active,
        createdAt: account.createdAt,
        updatedAt: account.updatedAt,
        usage: account.role === 'user'
          ? await getAccountQuota(db, account._id, now, true)
          : null
      }))),
      currentAdministratorId:
        res.locals.administrator._id.toHexString()
    });
  });

  router.post('/', async (req, res) => {
    const result = createSchema.safeParse(req.body);

    if (!result.success) {
      res.status(400).json({
        error: 'Invalid administrator details',
        details: result.error.issues
      });
      return;
    }

    try {
      const account = await createAdministrator(
        db,
        result.data.username,
        result.data.password,
        result.data.role
      );

      await db.collection('operator_audit').insertOne({
        action: 'administrator.create',
        administratorId: res.locals.administrator._id,
        targetAdministratorId: new ObjectId(account.id),
        createdAt: new Date()
      });

      res.status(201).json(account);
    } catch (error) {
      if (
        error instanceof AdministratorConflict
      ) {
        res.status(409).json({
          error: error.message
        });
        return;
      }

      throw error;
    }
  });

  router.put('/:id/password', async (req, res) => {
    if (!/^[a-f0-9]{24}$/i.test(req.params.id)) {
      res.status(400).json({
        error: 'Invalid administrator ID'
      });
      return;
    }

    const result = changeSchema.safeParse(req.body);

    if (!result.success) {
      res.status(400).json({
        error: 'Invalid password details',
        details: result.error.issues
      });
      return;
    }

    const id = new ObjectId(req.params.id);

    const target = await findAdministrator(db, id);

    if (!target) {
      res.status(404).json({
        error: 'Administrator not found'
      });
      return;
    }

    const self = id.equals(
      res.locals.administrator._id
    );

    if (self) {
      const current = result.data.currentPassword;

      if (
        !current ||
        !await verifyPassword(
          current,
          target.passwordHash
        )
      ) {
        res.status(403).json({
          error: 'Current password is incorrect'
        });
        return;
      }
    }

    const passwordHash = await hashPassword(
      result.data.password
    );

    const updated = await updateAdministratorPassword(
      db,
      id,
      target.credentialVersion,
      passwordHash
    );

    if (!updated) {
      res.status(409).json({
        error: 'Account changed concurrently. Retry.'
      });
      return;
    }

    await db.collection('operator_audit').insertOne({
      action: self
        ? 'administrator.password.change'
        : 'administrator.password.reset',
      administratorId: res.locals.administrator._id,
      targetAdministratorId: id,
      createdAt: new Date()
    });

    res.json({
      updated: true,
      signInRequired: self
    });
  });


  router.put('/:id/status', async (req, res) => {
    if (!/^[a-f0-9]{24}$/i.test(req.params.id)) {
      res.status(400).json({
        error: 'Invalid administrator ID'
      });
      return;
    }

    const result = z.object({
      active: z.boolean()
    }).strict().safeParse(req.body);

    if (!result.success) {
      res.status(400).json({
        error: 'Invalid account status'
      });
      return;
    }

    const id = new ObjectId(req.params.id);

    const target = await findAdministrator(db, id);

    if (!target) {
      res.status(404).json({
        error: 'Administrator not found'
      });
      return;
    }

    if (
      !result.data.active &&
      id.equals(res.locals.administrator._id)
    ) {
      res.status(409).json({
        error: 'You cannot disable your own administrator account'
      });
      return;
    }

    if (target.active === result.data.active) {
      res.json({ updated: false, active: target.active });
      return;
    }

    const updated = await setAdministratorStatus(
      db,
      id,
      target.credentialVersion,
      result.data.active
    );

    if (!updated) {
      res.status(409).json({
        error: 'Account changed concurrently or at least one active platform administrator must remain'
      });
      return;
    }

    await db.collection('operator_audit').insertOne({
      action: result.data.active
        ? 'administrator.enable'
        : 'administrator.disable',
      administratorId: res.locals.administrator._id,
      targetAdministratorId: id,
      createdAt: new Date()
    });

    res.json({
      updated: true,
      active: result.data.active
    });
  });

  return router;
}
