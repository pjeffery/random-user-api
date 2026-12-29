import { timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { Db } from 'mongodb';
import { findActiveToken } from '../services/tokens.js';

function bearer(header: string | undefined) {
  return header?.match(/^Bearer ([^\s]+)$/i)?.[1];
}

export const requireOperator: RequestHandler = (req, res, next) => {
  const expected = process.env.OPERATOR_TOKEN;
  const supplied = bearer(req.headers.authorization);

  if (!expected || !supplied) {
    res.status(401).json({ error: 'Operator authentication required' });
    return;
  }

  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);

  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    res.status(401).json({ error: 'Invalid operator credentials' });
    return;
  }

  next();
};

export function requireApiToken(db: Db): RequestHandler {
  return async (req, res, next) => {
    const token = bearer(req.headers.authorization);

    if (!token) {
      res.status(401).json({ error: 'API token required' });
      return;
    }

    const record = await findActiveToken(db, token);

    if (!record) {
      res.status(401).json({ error: 'Invalid or expired API token' });
      return;
    }

    res.locals.apiToken = record;
    next();
  };
}
