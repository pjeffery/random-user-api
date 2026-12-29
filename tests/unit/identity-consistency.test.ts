import {
  describe, expect, it, vi
} from 'vitest';

import {
  generateUsers,
  calculateAge,
  seededReferenceDate
} from '../../packages/generator/index.js';

import {
  localities
} from '../../packages/generator/localities.js';

describe('Synthetic identity consistency', () => {
  it('calculates age before a birthday', () => {
    expect(calculateAge('1984-02-09', '2026-02-08')).toBe(41);
  });

  it('calculates age on a birthday', () => {
    expect(calculateAge('1984-02-09', '2026-02-09')).toBe(42);
  });

  it('calculates age after a birthday', () => {
    expect(calculateAge('1984-02-09', '2026-12-29')).toBe(42);
  });

  it('calculates age on 1 January', () => {
    expect(calculateAge('2000-01-01', '2026-01-01')).toBe(26);
  });

  for (const country of ['AU', 'GB', 'US'] as const) {
    it(`generates consistent ${country} localities`, () => {
      const users = generateUsers({
        country,
        count: 500,
        seed: 42
      });

      for (const user of users) {
        expect(localities[country]).toContainEqual({
          city: user.address.city,
          state: user.address.state,
          postcode: user.address.postcode
        });

        expect(user.age).toBe(
          calculateAge(user.dateOfBirth, seededReferenceDate)
        );
      }

      expect(new Set(
        users.map(user => user.address.city)
      ).size).toBeGreaterThan(1);
    });
  }

  it('preserves leading zeros in postcodes', () => {
    expect(localities.AU.find(
      locality => locality.city === 'Darwin'
    )?.postcode).toBe('0800');

    expect(localities.US.find(
      locality => locality.city === 'Boston'
    )?.postcode).toBe('02108');
  });

  it('uses reserved fictional telephone ranges', () => {
    const patterns = {
      AU: /^\+61 491 570 006$/,
      GB: /^\+44 7700 900\d{3}$/,
      US: /^\+1 202 555 01\d{2}$/
    };

    for (const country of ['AU', 'GB', 'US'] as const) {
      const users = generateUsers({
        country,
        count: 100,
        seed: 42
      });

      for (const user of users) {
        expect(user.phone).toMatch(patterns[country]);
      }

      if (country !== 'AU') {
        expect(new Set(
          users.map(user => user.phone)
        ).size).toBeGreaterThan(1);
      }
    }
  });

  it('uses the current UTC date for unseeded identities', () => {
    vi.useFakeTimers();

    try {
      vi.setSystemTime(new Date('2027-08-15T12:00:00Z'));

      const users = generateUsers({
        country: 'AU',
        count: 100
      });

      for (const user of users) {
        expect(user.age).toBe(
          calculateAge(user.dateOfBirth, '2027-08-15')
        );

        expect(user.age).toBeGreaterThanOrEqual(18);
        expect(user.age).toBeLessThanOrEqual(80);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves seeded reproducibility across system dates', () => {
    vi.useFakeTimers();

    try {
      const options = {
        country: 'AU' as const,
        count: 20,
        seed: 42
      };

      vi.setSystemTime(new Date('2026-01-01T12:00:00Z'));
      const first = generateUsers(options);

      vi.setSystemTime(new Date('2030-06-15T12:00:00Z'));
      expect(generateUsers(options)).toEqual(first);
    } finally {
      vi.useRealTimers();
    }
  });
});
