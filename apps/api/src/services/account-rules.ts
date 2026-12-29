export const accountRoles = ['platform-admin', 'user'] as const;

export type AccountRole = typeof accountRoles[number];

export function isPlatformAdministrator(role: unknown): boolean {
  return role === 'platform-admin';
}

export function isAccountRole(role: unknown): role is AccountRole {
  return role === 'platform-admin' || role === 'user';
}
