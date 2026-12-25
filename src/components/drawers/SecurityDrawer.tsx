/** Security — vault password, idle auto-lock, lock now. */
import { useEffect, useState } from 'react';
import { Lock, ShieldAlert, ShieldCheck } from 'lucide-react';
import { GlobeLoader } from '../GlobeLoader';
import { api, notifyVaultLocked, type VaultStatus } from '../../api';
import { passwordStrength } from '../../lib/passwordStrength';
import { DrawerHeader } from './DrawerHost';
import { SoftReveal } from '../SoftReveal';

const AUTO_LOCK_CHOICES = [0, 5, 15, 30, 60, 240];

export function SecurityDrawer({ onClose }: { onClose: () => void }) {
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState<{ key: string; text: string; failed: boolean } | null>(null);

  /** A failed refresh keeps the last known state rather than claiming "off". */
  async function refresh() {
    setLoadFailed(false);
    try {
      setStatus(await api.vault.status());
    } catch {
      setLoadFailed(true);
    }
  }
  useEffect(() => { void refresh(); }, []);

  const encrypted = status?.state === 'unlocked';

  const run: Run = async (key, fn) => {
    // The last outcome stays until the new one arrives, so the form does not close and reopen.
    setBusy(key);
    try {
      const text = await fn();
      await refresh();
      setResult({ key, text, failed: false });
    } catch (err: any) {
      setResult({ key, text: err?.message || 'Something went wrong.', failed: true });
    } finally {
      setBusy('');
    }
  };

  /** The outcome shows beside the control that caused it. */
  const note = (key: string, failedOnly = false) => {
    const mine = result && result.key === key && (result.failed || !failedOnly) ? result : null;
    return (
      <SoftReveal show={!!mine}>
        {mine && <p className={mine.failed ? 'vault-error' : 'sec-note'} role={mine.failed ? 'alert' : 'status'}>{mine.text}</p>}
      </SoftReveal>
    );
  };

  if (!status) {
    return (
      <>
        <DrawerHeader title="Security" onClose={onClose} />
        <div className="drawer-body">
          {loadFailed ? (
            <p className="t-caption drawer-error" role="alert">
              Could not check whether encryption is on.
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void refresh()}>Retry</button>
            </p>
          ) : <p className="t-caption drawer-loading"><GlobeLoader size={14} /> Checking encryption…</p>}
        </div>
      </>
    );
  }

  return (
    <>
      <DrawerHeader title="Security" onClose={onClose} />
      <div className="drawer-body m-fade">
        <div className={`sec-status ${encrypted ? 'is-on' : 'is-off'}`}>
          {encrypted ? <ShieldCheck size={18} /> : <ShieldAlert size={18} />}
          <div>
            <strong>{encrypted ? 'Encryption on' : 'Encryption off'}</strong>
            <p className="t-caption">
              {encrypted
                ? 'Everything in data/ is sealed with AES-256-GCM. The key exists only in memory while unlocked.'
                : 'Chats, characters and API keys are stored as plain files on this computer.'}
            </p>
          </div>
        </div>

        {/* Turning encryption on or off swaps every section, so its outcome stays up here. */}
        {result && !result.failed && (result.key === 'on' || result.key === 'off') && <p className="sec-note m-rise" role="status">{result.text}</p>}

        {encrypted ? (
          <>
            <ChangePassword busy={busy} run={run} />
            {note('password')}
            <AutoLock status={status} busy={busy} run={run} />
            {note('autolock')}
            <section className="sec-section">
              <h3 className="sec-h">Lock now</h3>
              <p className="t-caption">Drops the key from memory immediately. You'll need the password again.</p>
              <button
                className="btn"
                disabled={!!busy}
                onClick={() => run('lock', async () => {
                  await api.vault.lock();
                  notifyVaultLocked();
                  return 'Locked.';
                })}
              >
                <Lock size={15} /> Lock Reverie
              </button>
              {note('lock')}
            </section>
            <TurnOff busy={busy} run={run} />
            {note('off', true)}
          </>
        ) : (
          <>
            <TurnOn busy={busy} run={run} />
            {note('on', true)}
          </>
        )}
      </div>
    </>
  );
}

type Run = (key: string, fn: () => Promise<string>) => Promise<void>;

/** Always holds its row, so the first keystroke does not move the form. */
function Strength({ password }: { password: string }) {
  const strength = passwordStrength(password);
  return (
    <div className="vault-strength" style={{ visibility: password ? 'visible' : 'hidden' }}>
      <div className="vault-strength-track">
        <div className={`vault-strength-bar s${strength.score}`} style={{ width: `${(strength.score + 1) * 20}%` }} />
      </div>
      <span>{strength.label || '\u00a0'}</span>
    </div>
  );
}

/** Says so once the two can no longer match, not on the first character. */
function Mismatch({ password, confirm }: { password: string; confirm: string }) {
  return (
    <SoftReveal show={!!confirm && confirm !== password && !password.startsWith(confirm)}>
      <p className="vault-error" role="alert">Passwords don't match.</p>
    </SoftReveal>
  );
}

function ChangePassword({ busy, run }: { busy: string; run: Run }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const ready = !!current && next.length >= 8 && next === confirm && next !== current && !busy;

  return (
    <section className="sec-section">
      <h3 className="sec-h">Change password</h3>
      <p className="t-caption">
        Instant — only the 32-byte master key is re-wrapped, so your chats are never rewritten.
      </p>
      <input className="input" type="password" autoComplete="current-password" placeholder="Current password"
        value={current} onChange={(e) => setCurrent(e.target.value)} />
      <input className="input" type="password" autoComplete="new-password" placeholder="New password"
        value={next} onChange={(e) => setNext(e.target.value)} />
      <Strength password={next} />
      <input className="input" type="password" autoComplete="new-password" placeholder="Confirm new password"
        value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      <Mismatch password={next} confirm={confirm} />
      <button
        className="btn btn-primary"
        disabled={!ready}
        onClick={() =>
          run('password', async () => {
            await api.vault.changePassword(current, next, confirm);
            setCurrent('');
            setNext('');
            setConfirm('');
            return 'Password changed.';
          })
        }
      >
        {busy === 'password' ? <><GlobeLoader size={15} /> Working…</> : 'Change password'}
      </button>
    </section>
  );
}

function AutoLock({ status, busy, run }: { status: VaultStatus | null; busy: string; run: Run }) {
  const mins = status?.autoLockMinutes ?? 0;
  return (
    <section className="sec-section">
      <h3 className="sec-h">Auto-lock when idle</h3>
      <p className="t-caption">Forgets the key after a quiet period, so a walked-away-from machine re-locks itself.</p>
      <div className="sec-chips">
        {AUTO_LOCK_CHOICES.map((m) => (
          <button
            key={m}
            className={`chip ${mins === m ? 'active' : ''}`}
            disabled={!!busy}
            onClick={() =>
              run('autolock', async () => {
                await api.vault.setAutoLock(m);
                return m ? `Auto-lock set to ${m} minutes.` : 'Auto-lock turned off.';
              })
            }
          >
            {m === 0 ? 'Never' : m < 60 ? `${m} min` : `${m / 60} hr`}
          </button>
        ))}
      </div>
    </section>
  );
}

function TurnOn({ busy, run }: { busy: string; run: Run }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [ack, setAck] = useState(false);
  const ready = password.length >= 8 && password === confirm && ack && !busy;

  return (
    <section className="sec-section">
      <h3 className="sec-h">Turn on encryption</h3>
      <p className="t-caption">
        Seals every existing file, then asks for this password each time Reverie starts.
        Long passphrases of a few unrelated words beat short complicated ones.
      </p>
      <input className="input" type="password" autoComplete="new-password" placeholder="Password"
        value={password} onChange={(e) => setPassword(e.target.value)} />
      <Strength password={password} />
      <input className="input" type="password" autoComplete="new-password" placeholder="Confirm password"
        value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      <Mismatch password={password} confirm={confirm} />
      <label className="vault-check">
        <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
        <span>I understand there is no recovery if I lose this password.</span>
      </label>
      <button
        className="btn btn-primary"
        disabled={!ready}
        onClick={() =>
          run('on', async () => {
            const r = await api.vault.setup(password, confirm);
            setPassword('');
            setConfirm('');
            setAck(false);
            return `Encryption on — ${r.encrypted} files sealed.`;
          })
        }
      >
        {busy === 'on' ? <><GlobeLoader size={15} /> Encrypting…</> : 'Encrypt my data'}
      </button>
    </section>
  );
}

function TurnOff({ busy, run }: { busy: string; run: Run }) {
  const [password, setPassword] = useState('');
  const [open, setOpen] = useState(false);

  return (
    <section className="sec-section sec-danger">
      <h3 className="sec-h">Turn off encryption</h3>
      <SoftReveal show={!open}>
        <button className="btn btn-ghost" onClick={() => setOpen(true)}>Decrypt everything…</button>
      </SoftReveal>
      <SoftReveal show={open}>
          <p className="t-caption">
            Writes every file back out as readable plaintext on this computer. Only do this if you
            want the data portable and unprotected.
          </p>
          <input className="input" type="password" autoComplete="current-password" placeholder="Confirm with your password"
            value={password} onChange={(e) => setPassword(e.target.value)} />
          <button
            className="btn btn-danger"
            disabled={!password || !!busy}
            onClick={() =>
              run('off', async () => {
                const r = await api.vault.disable(password);
                setPassword('');
                setOpen(false);
                return `Encryption off — ${r.decrypted} files decrypted.`;
              })
            }
          >
            {busy === 'off' ? <><GlobeLoader size={15} /> Decrypting…</> : 'Turn off encryption'}
          </button>
          <button type="button" className="btn btn-ghost" disabled={!!busy} onClick={() => { setOpen(false); setPassword(''); }}>
            Cancel
          </button>
      </SoftReveal>
    </section>
  );
}
