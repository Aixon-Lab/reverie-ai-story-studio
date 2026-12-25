/** Shared slide-over drawer — smooth enter/exit; chat stays mounted underneath. */
import { useCallback, useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { DrawerId } from '@shared/types';
import { useApp } from '../../store';
import { fade, spring } from '../../lib/motion';
import { SoftReveal } from '../SoftReveal';
import { mayClose, StatusText, type Status } from './drawerKit';
import { ApiDrawer } from './ApiDrawer';
import { PresetDrawer } from './PresetDrawer';
import { FormattingDrawer } from './FormattingDrawer';
import { WorldInfoDrawer } from './WorldInfoDrawer';
import { PersonaDrawer } from './PersonaDrawer';
import { CharactersDrawer } from './CharactersDrawer';
import { ComposerDrawer } from './ComposerDrawer';
import { RegexDrawer } from './RegexDrawer';
import { QuickReplyDrawer } from './QuickReplyDrawer';
import { AppearanceDrawer } from './AppearanceDrawer';
import { SecurityDrawer } from './SecurityDrawer';
import { BrainDrawer } from './BrainDrawer';
import { TerminalDrawer } from './TerminalDrawer';
import { SkillsDrawer } from './SkillsDrawer';

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]):not([hidden]), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';

export function DrawerHost({ children }: { children: ReactNode }) {
  const { openDrawer, setDrawer } = useApp();
  const panel = useRef<HTMLElement | null>(null);
  const isOpen = !!openDrawer;

  const requestClose = useCallback(() => {
    void mayClose().then((ok) => { if (ok) setDrawer(null); });
  }, [setDrawer]);

  useEffect(() => {
    if (!openDrawer) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) requestClose(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [openDrawer, requestClose]);

  // Focus moves into the drawer and returns to whatever opened it.
  useEffect(() => {
    if (!isOpen) return;
    const opener = document.activeElement as HTMLElement | null;
    if (!panel.current?.contains(opener)) panel.current?.focus({ preventScroll: true });
    return () => { if (opener?.isConnected) opener.focus({ preventScroll: true }); };
  }, [isOpen]);

  function trap(e: ReactKeyboardEvent<HTMLElement>) {
    if (e.key !== 'Tab' || !panel.current) return;
    const items = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.closest('[inert]'));
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const at = document.activeElement;
    if (e.shiftKey && (at === first || at === panel.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
  }

  const wide = openDrawer === 'presetComposer';

  return (
    <>
      {children}
      <AnimatePresence>
        {openDrawer && (
          <div className="drawer-root" key="drawer-root">
            <motion.div
              className="drawer-backdrop"
              role="presentation"
              onClick={requestClose}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={fade.slow}
            />
            <motion.aside
              ref={panel}
              className={`drawer-panel ${wide ? 'drawer-wide' : ''}`}
              role="dialog"
              aria-modal="true"
              aria-label="Settings drawer"
              tabIndex={-1}
              onKeyDown={trap}
              onClick={(e) => e.stopPropagation()}
              initial={{ x: '100%' }}
              animate={{ x: 0, transition: spring.large }}
              exit={{ x: '100%', transition: spring.base }}
            >
              <div className="drawer-page m-fade" key={openDrawer}>
                <DrawerBody id={openDrawer} onClose={requestClose} />
              </div>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}

function DrawerBody({ id, onClose }: { id: NonNullable<DrawerId>; onClose: () => void }) {
  if (id === 'api') return <ApiDrawer onClose={onClose} />;
  if (id === 'preset') return <PresetDrawer onClose={onClose} />;
  if (id === 'formatting') return <FormattingDrawer onClose={onClose} />;
  if (id === 'worldinfo') return <WorldInfoDrawer onClose={onClose} />;
  if (id === 'persona') return <PersonaDrawer onClose={onClose} />;
  if (id === 'characters') return <CharactersDrawer onClose={onClose} />;
  if (id === 'presetComposer') return <ComposerDrawer onClose={onClose} />;
  if (id === 'regex') return <RegexDrawer onClose={onClose} />;
  if (id === 'quickreply') return <QuickReplyDrawer onClose={onClose} />;
  if (id === 'appearance') return <AppearanceDrawer onClose={onClose} />;
  if (id === 'security') return <SecurityDrawer onClose={onClose} />;
  if (id === 'brain') return <BrainDrawer onClose={onClose} />;
  if (id === 'skills') return <SkillsDrawer onClose={onClose} />;
  if (id === 'terminal') return <TerminalDrawer onClose={onClose} />;
  return null;
}

export function DrawerHeader({ title, onClose, status }: { title: string; onClose: () => void; status?: Status | null }) {
  // A failed settings save is reported in whichever drawer is open, until it goes through.
  const failed = useApp((s) => s.settingsError);
  const retry = useApp((s) => s.retrySettings);
  const dismiss = useApp((s) => s.dismissSettingsError);
  const own = status?.tone === 'error' ? status : null;
  const problem: Status | null = own ?? (failed
    ? { text: `Not saved. ${failed.message}`, tone: 'error', retry: () => void retry() }
    : null);
  return (
    <>
      <div className="drawer-header">
        <h2 className="t-heading">{title}</h2>
        <StatusText status={own ? null : status} />
        <button className="icon-btn" onClick={onClose} aria-label="Close" title="Close">×</button>
      </div>
      {/* Errors get a row of their own: they must be readable in full. */}
      <SoftReveal show={!!problem}>
        {problem && (
          <div className="drawer-alert">
            <StatusText status={problem} />
            {!own && <button type="button" className="btn btn-ghost btn-sm" onClick={dismiss}>Dismiss</button>}
          </div>
        )}
      </SoftReveal>
    </>
  );
}
