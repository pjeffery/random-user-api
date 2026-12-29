import { isIP } from 'node:net';

export function parseTrustedProxies(
  input: string,
  production = false
): string[] {
  const proxies = input
    .split(',')
    .map(value => value.trim())
    .filter(Boolean);

  if (production && proxies.length === 0) {
    throw new Error(
      'TRUSTED_PROXY_CIDRS is required in production'
    );
  }

  for (const proxy of proxies) {
    const parts = proxy.split('/');
    const address = parts[0];
    const family = isIP(address);

    if (!family || parts.length > 2 || address.includes('%')) {
      throw new Error('Invalid trusted proxy IP address or CIDR');
    }

    if (parts.length === 2) {
      const prefix = Number(parts[1]);
      const maximum = family === 4 ? 32 : 128;

      if (
        !/^[0-9]+$/.test(parts[1]) ||
        !Number.isInteger(prefix) ||
        prefix < 1 ||
        prefix > maximum
      ) {
        throw new Error('Invalid or unrestricted trusted proxy CIDR');
      }
    }
  }

  return [...new Set(proxies)];
}
