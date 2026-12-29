import { createHash, randomBytes } from 'node:crypto';
import { type Db, type ObjectId } from 'mongodb';
import {
  findAdministrator,
  type Administrator
} from './administrators.js';

const lifetime = 8 * 60 * 60 * 1000;

function hash(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

interface OperatorSession {
  tokenHash: string;
  administratorId: ObjectId;
  credentialVersion: number;
  createdAt: Date;
  expiresAt: Date;
}

function sessions(db: Db) {
  return db.collection<OperatorSession>('operator_sessions');
}

export async function initialiseSessions(db: Db) {
  await sessions(db).createIndex(
    { tokenHash: 1 },
    { unique: true }
  );

  await sessions(db).createIndex(
    { expiresAt: 1 },
    { expireAfterSeconds: 0 }
  );

  await sessions(db).createIndex({ administratorId: 1 });
}

export async function createSession(
  db: Db,
  administrator: Administrator
) {
  const token = randomBytes(32).toString('hex');

  await sessions(db).insertOne({
    tokenHash: hash(token),
    administratorId: administrator._id,
    credentialVersion: administrator.credentialVersion,
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + lifetime)
  });

  return token;
}

export async function validSession(db: Db, token: string) {
  const session = await sessions(db).findOne({
    tokenHash: hash(token),
    expiresAt: { $gt: new Date() }
  });

  if (!session?.administratorId) {
    return null;
  }

  const account = await findAdministrator(
    db,
    session.administratorId
  );

  if (
    !account ||
    !account.active ||
    account.credentialVersion !== session.credentialVersion
  ) {
    return null;
  }

  const {
    passwordHash: _passwordHash,
    ...safeAccount
  } = account;

  return safeAccount;
}

export async function destroySession(db: Db, token: string) {
  await sessions(db).deleteOne({
    tokenHash: hash(token)
  });
}
