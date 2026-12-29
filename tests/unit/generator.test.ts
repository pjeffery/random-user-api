import { describe, expect, it } from 'vitest';
import {
  generateUsers,
  selectUserFields,
  userFields
} from '../../packages/generator/index.js';
import { toCsv } from '../../packages/generator/csv.js';

describe('Synthetic user generator', () => {
  for (const country of ['AU', 'GB', 'US'] as const) {
    it(`generates valid ${country} identities`, () => {
      const users = generateUsers({
        country,
        count: 100,
        seed: 42
      });

      expect(users).toHaveLength(100);

      for (const user of users) {
        expect(user.synthetic).toBe(true);
        expect(user.address.country).toBe(country);
        expect(user.nationality).toBe(country);
        expect(user.age).toBeGreaterThanOrEqual(18);
        expect(user.age).toBeLessThanOrEqual(80);
        expect(user.email).toMatch(/@example\.(com|net|org)$/i);
        expect(user.password).toMatch(/^TEST-ONLY-/);
        expect(new URL(user.website).hostname).toBe('example.com');
        expect(Object.keys(user).sort()).toEqual(
          [...userFields].sort()
        );
      }

      expect(new Set(users.map(user => user.id)).size).toBe(100);
    });
  }

  it('reproduces identical seeded datasets', () => {
    const options = {
      country: 'AU' as const,
      count: 10,
      seed: 42
    };

    expect(generateUsers(options)).toEqual(generateUsers(options));
  });

  it('produces different datasets for different seeds', () => {
    const options = {
      country: 'AU' as const,
      count: 10
    };

    expect(generateUsers({ ...options, seed: 1 }))
      .not.toEqual(generateUsers({ ...options, seed: 2 }));
  });

  it('returns only selected fields', () => {
    const users = generateUsers({
      country: 'AU',
      count: 1,
      seed: 42
    });

    expect(selectUserFields(users, 'email,firstName')).toEqual([
      {
        email: users[0].email,
        firstName: users[0].firstName
      }
    ]);
  });

  it('preserves complete records without field selection', () => {
    const users = generateUsers({
      country: 'AU',
      count: 1
    });

    expect(selectUserFields(users)).toEqual(users);
  });
});

describe('CSV serialisation', () => {
  it('includes headers and records', () => {
    expect(toCsv([{ name: 'Alex', age: 30 }]))
      .toBe('"name","age"\r\n"Alex","30"\r\n');
  });

  it('escapes embedded quotation marks', () => {
    expect(toCsv([{ name: 'Alex "Example"' }]))
      .toContain('"Alex ""Example"""');
  });

  it('preserves commas and line breaks', () => {
    expect(toCsv([{ address: 'Street, City\nAustralia' }]))
      .toContain('"Street, City\nAustralia"');
  });

  it('serialises nested objects', () => {
    expect(toCsv([{ address: { country: 'AU' } }]))
      .toContain('"{""country"":""AU""}"');
  });

  for (const value of ['=1+1', '+123', '-123', '@SUM(1)', '\t=1']) {
    it(`neutralises spreadsheet formula ${JSON.stringify(value)}`, () => {
      expect(toCsv([{ value }])).toContain('"' + "'" + value);
    });
  }

  it('handles empty datasets', () => {
    expect(toCsv([])).toBe('');
  });
});
