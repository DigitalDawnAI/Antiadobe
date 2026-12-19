import { useState } from 'react';
import { AuthError, checkStatus } from '../lib/api';
import { getPrefs, setPrefs } from '../lib/prefs';
import { generator } from '../lib/generator';

export function Passphrase({ rejected }: { rejected: boolean }) {
  const [value, setValue] = useState(getPrefs().passphrase);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(rejected ? 'The server no longer accepts this passphrase.' : '');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const pass = value.trim();
    if (!pass) return;
    setBusy(true);
    setError('');
    try {
      await checkStatus(pass);
      setPrefs({ passphrase: pass });
      generator.kick();
    } catch (err) {
      setError(err instanceof AuthError ? 'Wrong passphrase.' : `Couldn't reach the server: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="gate" onSubmit={submit}>
      <img src="/icon-180.png" alt="" width="88" height="88" />
      <h1>Talk to Me</h1>
      <label htmlFor="pass">Passphrase</label>
      <input
        id="pass"
        type="password"
        autoComplete="current-password"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        autoFocus
      />
      {error && <p className="error">{error}</p>}
      <button className="primary" disabled={busy || !value.trim()}>
        {busy ? 'Checking…' : 'Continue'}
      </button>
    </form>
  );
}
