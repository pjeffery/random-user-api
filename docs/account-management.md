# Account management and credential policy

## Account roles

Platform Administrators manage accounts, service settings,
credentials and usage across the service.

Ordinary Users manage their own credentials, password and
usage, and generate synthetic identities within platform policy.

Anonymous single-identity generation remains independent.
Self-service account registration is not enabled.

## Credential policy

The service setting maxUserCredentials defaults to 5 and
accepts integer values from 1 to 100.

Existing service configurations inherit the default without
requiring manual database changes.

Revoked and expired credentials release issuance capacity.
Reducing the limit does not revoke existing credentials.
Additional issuance is restricted until capacity is available.

Numbered slots and a MongoDB unique partial index protect
against concurrent issuance across application instances.

Fragmented slots following a policy reduction may conservatively
restrict issuance below the configured maximum. In-flight
issuance uses the policy observed when the operation starts.

Credential rotation preserves ownership, expiry and consumption.
The previous secret becomes invalid. New secrets are returned
only when issued or rotated.

## Account consumption

Ordinary accounts share daily request and identity allowances
across authenticated browser and API generation.

The allowances use defaultRequestLimit and defaultUserLimit
from the service configuration and reset at midnight UTC.

Credential-specific allowances remain independently enforced.
Rotation or replacement does not reset account consumption.

Credential allowance may be consumed before account-level
admission rejects a request. This is conservative enforcement.

Platform Administrators can inspect ordinary account consumption,
including disabled accounts, through Accounts.

## Account lifecycle

Disabling an account invalidates its sessions and prevents
authentication using its owned credentials.

Re-enabling an account restores unrevoked, unexpired credentials.
Revoked credentials remain revoked.

Password changes invalidate existing sessions.

At least one active Platform Administrator must remain.

## Authenticated management API

All paths below are relative to /api/v1/admin.

| Method | Path | Access |
| --- | --- | --- |
| GET | /account | Authenticated account |
| GET | /account/usage | Ordinary User |
| GET | /account/generation-settings | Authenticated account |
| PUT | /account/password | Authenticated account |
| GET | /account/credentials | Ordinary User |
| POST | /account/credentials | Ordinary User |
| POST | /account/credentials/:id/rotate | Credential owner |
| DELETE | /account/credentials/:id | Credential owner |
| GET | /administrators | Platform Administrator |
| GET | /settings | Platform Administrator |
| PUT | /settings | Platform Administrator |

Credential creation by an ordinary user accepts only a name.
Rotation accepts no configuration overrides.

Credential listing includes maxUserCredentials and results.
Administrator account listing includes daily usage for ordinary
accounts and null usage for platform administrators.

Browser mutations require the established session, origin and
CSRF protections.

## Migration and rollback

Existing administrator accounts inherit the platform-admin role.
Existing API credentials without an owner become platform-owned.
Existing service settings inherit maxUserCredentials = 5.

Initialisation is idempotent.

Back up the database before production migration. Do not roll
back to an application version that lacks account-role and
credential-ownership enforcement while ordinary accounts exist.

For an incompatible rollback, restore the corresponding
pre-migration database backup and application release together.

## Audit and privacy

Credential lifecycle changes persist their latest audit event
with the credential mutation. Central historical audit reporting
is best effort and may be incomplete during an audit-store failure.

Credential secrets, hashes and generated identities must not
appear in usage records or management listings.
