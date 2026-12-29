import {
  isAccountRole,
  isPlatformAdministrator
} from '../services/account-rules.js';
import { Router, type RequestHandler } from 'express';
import type { Db } from 'mongodb';
import { authenticateAdministrator } from '../services/administrators.js';
import {
  createSession,
  validSession,
  destroySession
} from '../services/operator-sessions.js';

const cookieName = 'hlru_session';

const cookieOptions = {
  httpOnly: true,
  sameSite: 'strict' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/api/v1/admin'
};

export function requireAccountSession(db: Db): RequestHandler {
  return async (req, res, next) => {
    const token = req.cookies?.[cookieName];

    const account = typeof token === 'string'
      ? await validSession(db, token)
      : null;

    if (!account || !isAccountRole(account.role)) {
      res.status(401).json({ error: 'Sign in required' });
      return;
    }

    res.locals.administrator = account;

    next();
  };
}

// Existing management routes remain platform-administrator-only.
export function requireSession(db: Db): RequestHandler {
  const authenticate = requireAccountSession(db);

  return (req, res, next) => {
    return authenticate(req, res, error => {
      if (error) {
        next(error);
        return;
      }

      if (!isPlatformAdministrator(
        res.locals.administrator?.role
      )) {
        res.status(403).json({
          error: 'Platform administrator access required'
        });
        return;
      }

      next();
    });
  };
}

export function operatorRouter(db: Db) {
  const router = Router();

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.post('/login', async (req, res) => {
    const { username, password } = req.body ?? {};

    if (
      typeof username !== 'string' ||
      typeof password !== 'string' ||
      username.length > 64 ||
      Buffer.byteLength(password, 'utf8') > 256
    ) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    const account = await authenticateAdministrator(
      db,
      username,
      password
    );

    if (!account) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    const previous = req.cookies?.[cookieName];

    if (typeof previous === 'string') {
      await destroySession(db, previous);
    }

    const token = await createSession(db, account);

    await db.collection('operator_audit').insertOne({
      action: 'administrator.login',
      administratorId: account._id,
      username: account.username,
      createdAt: new Date()
    });

    res.cookie(cookieName, token, {
      ...cookieOptions,
      maxAge: 8 * 60 * 60 * 1000
    });

    res.json({
      authenticated: true,
      username: account.username,
      role: account.role
    });
  });

  router.get('/session', requireAccountSession(db), (_req, res) => {
    res.json({
      authenticated: true,
      username: res.locals.administrator.username,
      role: res.locals.administrator.role
    });
  });

  router.post('/logout', async (req, res) => {
    const token = req.cookies?.[cookieName];

    if (typeof token === 'string') {
      await destroySession(db, token);
    }

    res.clearCookie(cookieName, cookieOptions);
    res.json({ authenticated: false });
  });

  return router;
}
