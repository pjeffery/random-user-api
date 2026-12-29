import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';

interface AccountUsage {
  day: string;
  nextReset: string;
  requests: { used: number; limit: number; remaining: number };
  identities: { used: number; limit: number; remaining: number };
}

interface Administrator {
  usage?: AccountUsage | null;
  role: 'platform-admin' | 'user';
  id: string;
  username: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

interface Props {
  onUnauthorized: () => void;
}

const endpoint = '/api/v1/admin/administrators';

export default function AdministratorManager({
  onUnauthorized
}: Props) {
  const [accounts, setAccounts] = useState<Administrator[]>([]);
  const [currentId, setCurrentId] = useState('');
  const [username, setUsername] = useState('');
  const [role, setRole] = useState<'platform-admin' | 'user'>('user');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [target, setTarget] = useState<Administrator | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pendingStatus, setPendingStatus] =
    useState<Administrator | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const request = useCallback(async (
    path = '',
    method = 'GET',
    body?: unknown
  ) => {
    const response = await fetch(`${endpoint}${path}`, {
      method,
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json', 'X-Portfolio-CSRF': '1'
      },
      body: body === undefined
        ? undefined
        : JSON.stringify(body)
    });

    if (response.status === 401) {
      onUnauthorized();
      throw new Error('Sign in required');
    }

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error ?? 'Request failed');
    }

    return data;
  }, [onUnauthorized]);

  const load = useCallback(async () => {
    const data = await request();

    setAccounts(data.results);
    setCurrentId(data.currentAdministratorId);
  }, [request]);

  useEffect(() => {
    let cancelled = false;

    request()
      .then(data => {
        if (!cancelled) {
          setAccounts(data.results);
          setCurrentId(data.currentAdministratorId);
        }
      })
      .catch(error => {
        if (!cancelled) {
          setError(error.message);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [request]);

  function clearForm() {
    setUsername('');
    setRole('user');
    setPassword('');
    setConfirmation('');
    setCurrentPassword('');
    setCreating(false);
    setTarget(null);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setError('');
    setMessage('');

    if (password !== confirmation) {
      setError('Passwords do not match');
      return;
    }

    setBusy(true);

    try {
      if (creating) {
        await request('', 'POST', {
          username,
          password,
          role
        });

        setMessage('Account created');
      } else if (target) {
        const result = await request(
          `/${target.id}/password`,
          'PUT',
          {
            password,
            ...(target.id === currentId
              ? { currentPassword }
              : {})
          }
        );

        clearForm();

        if (result.signInRequired) {
          onUnauthorized();
          return;
        }

        setMessage('Password reset successfully');
      }

      clearForm();
      await load();
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Request failed'
      );
    } finally {
      setBusy(false);
    }
  }

  async function toggle(account: Administrator) {
    if (busy) return;

    setBusy(true);
    setError('');
    setMessage('');

    try {
      await request(`/${account.id}/status`, 'PUT', {
        active: !account.active
      });

      setPendingStatus(null);

      setMessage(
        account.active
          ? 'Account disabled'
          : 'Account enabled'
      );

      await load();
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Request failed'
      );
    } finally {
      setBusy(false);
    }
  }

  const activeCount = accounts.filter(
    account => account.active
  ).length;

  const activeAdminCount = accounts.filter(
    account => account.active && account.role === 'platform-admin'
  ).length;

  return (
    <section className="administrator-manager">
      <div className="administrator-heading">
        <div>
          <h2>Accounts</h2>
          <p>
            {accounts.length} accounts · {activeCount} active · {activeAdminCount} active platform administrators
          </p>
        </div>

        <button
          disabled={busy || pendingStatus !== null}
          onClick={() => {
            clearForm();
            setCreating(true);
            setError('');
            setMessage('');
          }}
        >
          New account
        </button>
      </div>

      {error && !creating && !target && !pendingStatus && <p role="alert" className="error">{error}</p>}
      {message && <p role="status">{message}</p>}

      {(creating || target) && (
        <aside
          className="administrator-drawer"
          role="region"
          aria-labelledby="administrator-drawer-title"
        >
        <form className="administrator-form" onSubmit={save}>
          <header className="administrator-drawer-header">
            <h3 id="administrator-drawer-title">
              {creating
                ? 'New Account'
                : target?.id === currentId
                  ? 'Change Password'
                  : 'Reset Password'}
            </h3>
            <button
              type="button"
              aria-label="Close drawer"
              disabled={busy}
              onClick={clearForm}
            >
              ×
            </button>
          </header>

          <p>
            {creating
              ? 'Create an account and assign its access role.'
              : `Update the password for ${target?.username}. Existing sessions will be invalidated.`}
          </p>

          {error && <p role="alert" className="error">{error}</p>}

          {creating && (
            <label>
              Username
              <input
                value={username}
                onChange={e => setUsername(e.target.value)}
                autoComplete="off"
                minLength={3}
                maxLength={64}
                required
              />
            </label>
          )}

          {creating && (
            <>
              <label>
                Account role
                <select
                  value={role}
                  disabled={busy}
                  onChange={event => setRole(
                    event.target.value as 'platform-admin' | 'user'
                  )}
                >
                  <option value="user">User</option>
                  <option value="platform-admin">Platform Administrator</option>
                </select>
              </label>
              <p>
                {role === 'user'
                  ? 'Generate synthetic data and manage personal credentials within platform allowances.'
                  : 'Full platform access, including account administration and service configuration.'}
              </p>
            </>
          )}

          {target?.id === currentId && (
            <label>
              Current password
              <input
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={e => setCurrentPassword(e.target.value)}
                required
              />
            </label>
          )}

          <label>
            New password
            <input
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              minLength={12}
              maxLength={256}
              required
            />
          </label>

          <label>
            Confirm password
            <input
              type="password"
              autoComplete="new-password"
              value={confirmation}
              onChange={e => setConfirmation(e.target.value)}
              required
            />
          </label>

          <p>Use at least 12 characters.</p>

          <div className="administrator-actions">
            <button disabled={busy} type="submit">
              {busy
                ? 'Saving…'
                : creating
                  ? 'Create Account'
                  : target?.id === currentId
                    ? 'Change Password'
                    : 'Reset Password'}
            </button>

            <button
              disabled={busy}
              type="button"
              onClick={clearForm}
            >
              Cancel
            </button>
          </div>
        </form>
        </aside>
      )}

      <div className="administrator-table">
        <table>
          <thead>
            <tr>
              <th>Username</th>
              <th>Role</th>
              <th>Status</th>
              <th>Daily usage (UTC)</th>
              <th>Created</th>
              <th>Actions</th>
            </tr>
          </thead>

          <tbody>
            {accounts.map(account => (
              <tr key={account.id}>
                <td>
                  {account.username}
                  {account.id === currentId && ' (you)'}
                </td>
                <td>{account.role === 'platform-admin'
                  ? 'Platform Administrator'
                  : 'User'}</td>
                <td>{account.active ? 'Active' : 'Disabled'}</td>
                <td>
                  {account.usage ? (
                    <>
                      <div>
                        {account.usage.requests.used.toLocaleString('en-AU')}
                        {' / '}
                        {account.usage.requests.limit.toLocaleString('en-AU')}
                        {' requests'}
                      </div>
                      <div>
                        {account.usage.identities.used.toLocaleString('en-AU')}
                        {' / '}
                        {account.usage.identities.limit.toLocaleString('en-AU')}
                        {' identities'}
                      </div>
                    </>
                  ) : '—'}
                </td>
                <td>
                  {new Date(account.createdAt)
                    .toLocaleDateString('en-AU')}
                </td>
                <td>
                  <div className="administrator-actions">
                    <button
                      disabled={busy || pendingStatus !== null}
                      onClick={() => {
                        clearForm();
                        setTarget(account);
                        setError('');
                        setMessage('');
                      }}
                    >
                      {account.id === currentId
                        ? 'Change password'
                        : 'Reset password'}
                    </button>

                    <button
                      disabled={
                        busy ||
                        pendingStatus !== null ||
                        account.id === currentId ||
                        (account.active &&
                          account.role === 'platform-admin' &&
                          activeAdminCount <= 1)
                      }
                      onClick={() => {
                        setError('');
                        setMessage('');
                        setPendingStatus(account);
                      }}
                    >
                      {account.active ? 'Disable' : 'Enable'}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p>
        At least one active platform administrator must remain.
        You cannot disable your own account.
        Password changes invalidate existing sessions.
      </p>
      {pendingStatus && (
        <aside
          className="confirmation-toast"
          role="region"
          aria-label="Confirm account status change"
          aria-live="polite"
        >
          <h3>
            {pendingStatus.active ? 'Disable' : 'Enable'} account?
          </h3>

          <p>
            {pendingStatus.active
              ? `Disable ${pendingStatus.username}? Their existing sessions will be invalidated and owned API credentials will stop working.`
              : `Enable ${pendingStatus.username}? They will be able to sign in again. Unrevoked, unexpired credentials will become usable.`}
          </p>

          {error && <p role="alert" className="error">{error}</p>}

          <div className="confirmation-toast-actions">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setPendingStatus(null);
                setError('');
              }}
            >
              Cancel
            </button>

            <button
              type="button"
              className={pendingStatus.active
                ? 'toast-danger'
                : 'toast-confirm'}
              disabled={busy}
              onClick={() => void toggle(pendingStatus)}
            >
              {pendingStatus.active ? 'Disable' : 'Enable'}
            </button>
          </div>
        </aside>
      )}
    </section>
  );
}
