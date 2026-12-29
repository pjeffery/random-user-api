import { localities } from './localities.js';
import {
  Faker,
  en,
  en_AU,
  en_GB,
  en_US
} from '@faker-js/faker';

const locales = {
  AU: en_AU,
  GB: en_GB,
  US: en_US
};

export type Country = keyof typeof locales;

export interface GenerationOptions {
  country: Country;
  count: number;
  seed?: number;
}

export const seededReferenceDate = '2026-01-01';

export function calculateAge(
  dateOfBirth: string,
  referenceDate: string
): number {
  const years =
    Number(referenceDate.slice(0, 4)) -
    Number(dateOfBirth.slice(0, 4));

  return years - (
    referenceDate.slice(5, 10) < dateOfBirth.slice(5, 10)
      ? 1
      : 0
  );
}

export function generateUsers(options: GenerationOptions) {
  const referenceDate = options.seed === undefined
    ? new Date().toISOString().slice(0, 10)
    : seededReferenceDate;

  const faker = new Faker({
    locale: [locales[options.country], en]
  });

  if (options.seed !== undefined) {
    faker.seed(options.seed);
  }

  return Array.from({ length: options.count }, () => {
    const firstName = faker.person.firstName();
    const lastName = faker.person.lastName();

    const dateOfBirth = faker.date.birthdate({
      min: 18,
      max: 80,
      mode: 'age',
      refDate: `${referenceDate}T00:00:00.000Z`
    }).toISOString().slice(0, 10);

    const age = calculateAge(dateOfBirth, referenceDate);

    const middleName = faker.person.firstName();

    const phone = {
      AU: () => '+61 491 570 006',
      GB: () => '+44 7700 900' +
        String(faker.number.int({ min: 0, max: 999 })).padStart(3, '0'),
      US: () => '+1 202 555 01' +
        String(faker.number.int({ min: 0, max: 99 })).padStart(2, '0')
    }[options.country]();

    const locality = faker.helpers.arrayElement(
      localities[options.country]
    );

    return {
      id: faker.string.uuid(),
      firstName,
      lastName,
      username: faker.internet.username({
        firstName,
        lastName
      }),
      email: faker.internet.exampleEmail({
        firstName,
        lastName
      }),
      middleName,
      displayName: `${firstName} ${middleName} ${lastName}`,
      dateOfBirth,
      age,
      nationality: options.country,
      phone,
      website: `https://example.com/users/${faker.string.uuid()}`,
      password: `TEST-ONLY-${faker.string.alphanumeric(20)}`,
      address: {
        street: faker.location.streetAddress(),
        city: locality.city,
        state: locality.state,
        postcode: locality.postcode,
        country: options.country
      },
      synthetic: true
    };
  });
}

export const userFields = [
  'id', 'firstName', 'middleName', 'lastName',
  'displayName', 'username', 'email', 'dateOfBirth',
  'age', 'nationality', 'phone', 'website',
  'password', 'address', 'synthetic'
] as const;

export function selectUserFields(
  users: ReturnType<typeof generateUsers>,
  fields?: string
) {
  if (!fields) return users;

  const selected = new Set(fields.split(','));

  return users.map(user =>
    Object.fromEntries(
      Object.entries(user).filter(([key]) => selected.has(key))
    )
  );
}
