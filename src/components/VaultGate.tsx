/**
 * VaultGate — the app's front door.
 *
 * Nothing under it renders until the server holds a decryption key, and any
 * 423 from the API (auto-lock, restart, manual lock) snaps straight back here.
 * The password is only ever held in this component's state and posted once; it
 * is never stored, cached, or written anywhere.
 */
import { Presence } from './motion/Presence';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Lock, ShieldCheck } from 'lucide-react';
import { GlobeLoader } from './GlobeLoader';
import { SoftReveal } from './SoftReveal';
import { smoothHeight } from './motion/smoothHeight';
import { api, onVaultLocked, type VaultStatus } from '../api';
import { BrandLogo } from './BrandLogo';
import { passwordStrength } from '../lib/passwordStrength';
import { isLayoutQa } from '../lib/useMediaQuery';

type Phase = 'checking' | 'setup' | 'locked' | 'open' | 'offline';

export function VaultGate({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('checking');
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [error, setError] = useState('');
  const [probing, setProbing] = useState(false);

  const probe = useCallback(async () => {
    setProbing(true);
    try {
      const s = await api.vault.status();
      setStatus(s);
      setPhase(s.state === 'unlocked' ? 'open' : s.state === 'locked' ? 'locked' : 'setup');
    } catch (err: any) {
      setError(err?.message || 'Cannot reach the Reverie server.');
      setPhase('offline');
    } finally {
      setProbing(false);
    }
  }, []);

  useEffect(() => { probe(); }, [probe]);

  // Server dropped its key mid-session → back to the lock screen.
  useEffect(
    () =>
      onVaultLocked(() => {
        setPhase((p) => (p === 'open' ? 'locked' : p));
      }),
    [],
  );

  const open = phase === 'open' || isLayoutQa();

  return (
    <>
    {open ? children : null}
    <Presence>{open ? null : (
    <div className="vault-gate m-scrim">
      <div className="vault-card m-dialog" ref={smoothHeight}>
        <div className="vault-brand">
          <BrandLogo size="lg" />
        </div>

        {phase === 'checking' && (
          <p className="vault-hint vault-center">
            <GlobeLoader size={16} /> Checking vault…
          </p>
        )}

        {phase === 'offline' && (
          <div className="vault-step m-fade">
            <h1 className="vault-title">Server unreachable</h1>
            <p className="vault-hint">{error}</p>
            <button className="vault-btn" onClick={probe} disabled={probing}>
              {probing ? <><GlobeLoader size={15} /> Reconnecting…</> : 'Retry'}
            </button>
          </div>
        )}

        {phase === 'locked' && <UnlockForm status={status} onOpen={probe} />}
        {phase === 'setup' && <SetupForm onDone={probe} onSkip={() => setPhase('open')} />}
      </div>
    </div>
    )}</Presence>
    </>
  );
}

// ---------- unlock ----------

function UnlockForm({ status, onOpen }: { status: VaultStatus | null; onOpen: () => void }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [cooldown, setCooldown] = useState(Math.ceil((status?.lockoutUntil ?? 0) / 1000));
  const inputRef = useRef<HTMLInputElement>(null);

  // Also after an attempt: the field is disabled while busy, so focus has to wait for it.
  useEffect(() => { if (!busy && cooldown === 0) inputRef.current?.focus(); }, [busy, cooldown]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [cooldown]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || cooldown > 0 || !password) return;
    // The previous message stays put until there is a new answer, so the card
    // does not shrink and grow again on every attempt.
    setBusy(true);
    try {
      await api.vault.unlock(password);
      setPassword('');
      onOpen();
    } catch (err: any) {
      setError(err?.message || 'Unlock failed.');
      const wait = /in (\d+)s/.exec(err?.message || '');
      if (wait) setCooldown(Number(wait[1]));
      else {
        const s = await api.vault.status().catch(() => null);
        if (s?.lockoutUntil) setCooldown(Math.ceil(s.lockoutUntil / 1000));
      }
      setPassword('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="vault-step m-fade" onSubmit={submit}>
      <h1 className="vault-title"><Lock size={18} /> Reverie is locked</h1>
      <p className="vault-hint">
        Your chats, characters and API keys are encrypted on disk. Enter your password to open them.
      </p>
      <input
        ref={inputRef}
        className="vault-input"
        type="password"
        autoComplete="current-password"
        placeholder="Password"
        aria-label="Password"
        aria-invalid={!!error}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        disabled={busy || cooldown > 0}
      />
      <SoftReveal show={!!error}>
        <p className="vault-error" role="alert">{error}</p>
      </SoftReveal>
      <button className="vault-btn" type="submit" disabled={busy || cooldown > 0 || !password}>
        {busy ? <><GlobeLoader size={15} /> Unlocking…</> : cooldown > 0 ? `Wait ${cooldown}s` : 'Unlock'}
      </button>
      <p className="vault-fineprint">
        There is no recovery. If the password is lost the data cannot be read by anyone, including you.
      </p>
    </form>
  );
}

// ---------- first-run setup ----------

function SetupForm({ onDone, onSkip }: { onDone: () => void; onSkip: () => void }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [choosing, setChoosing] = useState(false);

  const strength = passwordStrength(password);
  const ready = password.length >= 8 && password === confirm && ack && !busy;
  const [confirmLeft, setConfirmLeft] = useState(false);
  // Not on the first letter: once they stop matching for real, or the field is left.
  const mismatch = !!confirm && confirm !== password && (confirmLeft || !password.startsWith(confirm));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError('');
    try {
      await api.vault.setup(password, confirm);
      setPassword('');
      setConfirm('');
      onDone();
    } catch (err: any) {
      setError(err?.message || 'Could not set up encryption.');
    } finally {
      setBusy(false);
    }
  }

  if (!choosing) {
    return (
      <div key="intro" className="vault-step m-fade">
        <h1 className="vault-title"><ShieldCheck size={18} /> Encrypt your data</h1>
        <p className="vault-hint">
          Set a password and everything in <code>data/</code> — chats, group chats, characters,
          personas, lorebooks, portraits and API keys — is sealed with AES-256. Without the
          password the files are unreadable to anyone with access to this computer.
        </p>
        <button className="vault-btn" onClick={() => setChoosing(true)}>Set a password</button>
        <button className="vault-btn vault-btn-ghost" onClick={onSkip}>
          Not now — keep data unencrypted
        </button>
        <p className="vault-fineprint">You can turn this on later from Security in the sidebar.</p>
      </div>
    );
  }

  return (
    <form key="choose" className="vault-step m-fade" onSubmit={submit}>
      <h1 className="vault-title"><ShieldCheck size={18} /> Choose a password</h1>
      <p className="vault-hint">
        Long beats complicated. Four or five unrelated words are far harder to crack than
        <code>P@ssw0rd!</code> and much easier to remember.
      </p>
      <input
        className="vault-input"
        type="password"
        autoComplete="new-password"
        placeholder="New password"
        aria-label="New password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoFocus
      />
      {/* Always present, so the first keystroke does not move anything. */}
      <div className="vault-strength" aria-live="polite">
        <div className="vault-strength-track">
          <div
            className={`vault-strength-bar s${strength.score}`}
            style={{ width: password ? `${(strength.score + 1) * 20}%` : 0 }}
          />
        </div>
        <span className="m-stack vault-strength-label">
          <span data-off={password.length >= 8 ? '' : undefined}>At least 8 characters</span>
          <span data-off={password.length >= 8 ? undefined : ''}><Check size={12} /> {strength.label}</span>
        </span>
      </div>
      <input
        className="vault-input"
        type="password"
        autoComplete="new-password"
        placeholder="Confirm password"
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
        onBlur={() => setConfirmLeft(true)}
        aria-label="Confirm password"
        aria-invalid={mismatch}
      />
      <SoftReveal show={mismatch}>
        <p className="vault-error" role="alert">Passwords don't match.</p>
      </SoftReveal>
      <label className="vault-check">
        <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
        <span>I understand there is no recovery — if I lose this password, the data is gone for good.</span>
      </label>
      <SoftReveal show={!!error}>
        <p className="vault-error" role="alert">{error}</p>
      </SoftReveal>
      <button className="vault-btn" type="submit" disabled={!ready}>
        {busy ? <><GlobeLoader size={15} /> Encrypting your data…</> : 'Encrypt and continue'}
      </button>
      <button className="vault-btn vault-btn-ghost" type="button" onClick={() => setChoosing(false)} disabled={busy}>
        Back
      </button>
    </form>
  );
}
