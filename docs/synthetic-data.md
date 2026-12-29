# Synthetic identity data

The generator produces fictional identities for software
development, demonstrations and testing.

## Geographical consistency

City, state or constituent country, and postcode are selected
together from a curated locality dataset.

Street addresses are generated independently and are not
verified delivery addresses. The locality dataset is illustrative,
not a comprehensive postal directory.

## Age and reproducibility

Unseeded generation calculates age against the current UTC date.

Seeded generation uses 1 January 2026 as its fixed reference date.
Seeded results are reproducible within the same generator version.
Changes to generator algorithms, datasets or Faker versions may
change the results produced by an existing seed.

## Contact information

Email addresses use reserved example domains.

Telephone numbers use fictional example numbers or designated
fictional ranges. Australian telephone numbers currently use
one fixed example number.

Generated passwords are test-only values, not production secrets.

## Compatibility

The public generator, administrator console and authenticated
API share the same generation implementation.

The existing API response structure and field names are retained.
