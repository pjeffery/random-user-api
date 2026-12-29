import type { Db } from 'mongodb';
import { consumeLoginAttempt } from '../services/login-throttle.js';
import type { RequestHandler } from 'express';

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cache-Control': 'no-store'
  });

  next();
};

export const protectBrowserOrigin: RequestHandler = (req, res, next) => {
  if (safeMethods.has(req.method)) {
    next();
    return;
  }

  const origin = req.get('origin');

  if (!origin) {
    if (req.get('sec-fetch-site')) {
      res.status(403).json({ error: 'Missing browser origin' });
      return;
    }

    // CLI and other non-browser clients.
    next();
    return;
  }

  const allowed = new Set(
    (process.env.ALLOWED_ORIGINS ?? '')
      .split(',')
      .map(value => value.trim())
      .filter(Boolean)
  );

  if (!allowed.has(origin)) {
    res.status(403).json({ error: 'Origin not permitted' });
    return;
  }

  next();
};

export function limitOperatorLogin(
  db: Db,
  secret: string
): RequestHandler {
  return async (req, res, next) => {
    try {
      const result = await consumeLoginAttempt(
        db,
        req.ip ?? 'unknown',
        secret
      );

      if (!result.allowed) {
        res.set('Retry-After', String(result.retryAfter));
        res.status(429).json({
          error: 'Too many login attempts'
        });
        return;
      }

      next();
    } catch {
      res.status(503).json({
        error: 'Login temporarily unavailable'
      });
    }
  };
}

export const protectAdministratorMutation: RequestHandler = (
  req, res, next
) => {
  if (safeMethods.has(req.method)) {
    next();
    return;
  }

  const bearerTokenManagement =
    /^\/tokens(?:\/|$)/.test(req.path) &&
    /^Bearer \S+$/i.test(req.get('authorization') ?? '') &&
    !req.cookies?.hlru_session;

  if (bearerTokenManagement) {
    next();
    return;
  }

  if (req.get('X-Portfolio-CSRF') !== '1') {
    res.status(403).json({
      error: 'Missing or invalid CSRF protection header'
    });
    return;
  }

  next();
};
