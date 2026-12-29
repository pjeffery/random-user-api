import type { Db } from 'mongodb';
import type { CredentialAuditActor } from './tokens.js';

export async function recordCredentialAudit(
  db: Db,
  action: 'credential.create' | 'credential.rotate' | 'credential.revoke',
  credentialId: string,
  actor: CredentialAuditActor
): Promise<void> {
  try {
    await db.collection('operator_audit').insertOne({
      action,
      credentialId,
      administratorId: actor.administratorId,
      source: actor.source,
      createdAt: new Date()
    });
  } catch {
    console.error('Credential audit reporting failed', {
      action,
      credentialId
    });
  }
}
