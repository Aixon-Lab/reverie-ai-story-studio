/** Home — the character shelf: portrait cards, drag & drop import, groups, recent chats. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Plus, Trash2 } from 'lucide-react';
import type { CharacterCard, ChatMeta, Group } from '@shared/types';
import { api, fileToBase64 } from '../api';
import { useApp } from '../store';
import { Avatar } from '../components/Avatar';
import { GroupMemberStrip } from '../components/GroupMemberStrip';
import { useConfirm } from '../components/ConfirmDialog';
import { GlobeLoader, PageLoader } from '../components/GlobeLoader';
import { SoftReveal } from '../components/SoftReveal';
import { Presence } from '../components/motion/Presence';
import { AsyncButton, fadeWhenLoaded, StatusPill, useStatus } from '../components/pageKit';

export function Home() {
  const nav = useNavigate();
  const confirm = useConfirm();
  const refreshCharacters = useApp((s) => s.refreshCharacters);
  const [characters, setCharacters] = useState<CharacterCard[]>(() => useApp.getState().characters);
  const [groups, setGroups] = useState<Group[]>(() => useApp.getState().groups);
  const [chats, setChats] = useState<ChatMeta[]>(() => useApp.getState().chats);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [importing, setImporting] = useState<{ done: number; total: number } | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const openingRef = useRef(false);
  const toast = useStatus();
  const [ready, setReady] = useState(() => useApp.getState().loaded);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  /** Debounce card click so double-click can open portrait without starting a chat. */
  const cardClickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reload = useCallback(async () => {
    try {
      const [cs, gs, hs] = await Promise.all([api.listCharacters(), api.listGroups(), api.listChats()]);
      setCharacters(cs);
      setGroups(gs);
      setChats(hs);
      // Keep global store current so chat group "+" sees new cards immediately
      useApp.setState({ characters: cs, groups: gs, chats: hs });
      setLoadError('');
    } catch (err: any) {
      setLoadError(err?.message ?? 'Could not load your library.');
    } finally {
      setReady(true);
    }
  }, []);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => () => { if (cardClickTimer.current) clearTimeout(cardClickTimer.current); }, []);

  const selectedCards = useMemo(
    () => selected.map((id) => characters.find((c) => c.id === id)).filter(Boolean) as CharacterCard[],
    [selected, characters],
  );

  async function importFiles(files: File[]) {
    setError('');
    const failed: string[] = [];
    let done = 0;
    for (const file of files) {
      setImporting({ done, total: files.length });
      try {
        if (/\.(png|json)$/i.test(file.name)) {
          await api.importCharacter(file.name, await fileToBase64(file));
        } else {
          failed.push(`${file.name}: only .png and .json character cards are accepted here.`);
        }
      } catch (err: any) {
        failed.push(`${file.name}: ${err.message}`);
      }
      done++;
    }
    await reload();
    await refreshCharacters().catch(() => {});
    setImporting(null);
    setError(failed.join('\n'));
    const ok = files.length - failed.length;
    if (ok > 0) toast.flash(`Imported ${ok} ${ok === 1 ? 'card' : 'cards'}`);
  }

  /** One navigation at a time; the pressed item shows it at once. */
  async function open(key: string, job: () => Promise<string>) {
    if (openingRef.current) return;
    openingRef.current = true;
    setOpening(key);
    try {
      nav(`/chat/${await job()}`);
    } catch (err: any) {
      setError(err?.message ?? 'Could not open that chat.');
    } finally {
      openingRef.current = false;
      setOpening(null);
    }
  }

  function startSolo(c: CharacterCard) {
    return open(c.id, async () => (await api.createChat({ characterId: c.id, title: c.name })).id);
  }

  async function createGroup() {
    if (selected.length < 2) return;
    const names = characters.filter((c) => selected.includes(c.id)).map((c) => c.name);
    try {
      const group = await api.createGroup({ name: names.slice(0, 3).join(' · '), members: selected, turnMode: 'director' });
      const chat = await api.createChat({ groupId: group.id, title: group.name });
      setSelecting(false);
      setSelected([]);
      nav(`/chat/${chat.id}`);
    } catch (err: any) {
      setError(err?.message ?? 'Could not form that group.');
    }
  }

  function openGroup(g: Group) {
    return open(g.id, async () => (chats.find((c) => c.groupId === g.id)
      ?? (await api.createChat({ groupId: g.id, title: g.name }))).id);
  }

  function toggleMember(c: CharacterCard) {
    setSelected((s) => (s.includes(c.id) ? s.filter((x) => x !== c.id) : [...s, c.id]));
  }

  function addMember(c: CharacterCard) {
    setSelected((s) => (s.includes(c.id) ? s : [...s, c.id]));
  }

  function removeMember(c: CharacterCard) {
    setSelected((s) => s.filter((x) => x !== c.id));
  }

  const filtered = characters.filter(
    (c) =>
      !search ||
      c.name.toLowerCase().includes(search.toLowerCase()) ||
      c.tags.some((t) => t.toLowerCase().includes(search.toLowerCase())),
  );

  if (!ready) return <PageLoader label="Opening your world…" />;

  return (
    <div
      className="page-scroll home-page"
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={(e) => {
        // ignore leave events that bubble from children
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (e.dataTransfer.files.length) void importFiles(Array.from(e.dataTransfer.files));
      }}
    >
      {/* Fixed overlay — does not push layout when dragging */}
      <Presence>
        {dragOver && (
          <div className="drop-overlay m-fade">
            <span className="t-heading" style={{ color: 'var(--accent)' }}>Drop to import cards</span>
          </div>
        )}
      </Presence>
      <StatusPill text={toast.text} error={toast.error} onDismiss={toast.clear} />

      <div style={{ maxWidth: 1128, margin: '0 auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 26, gap: 18, flexWrap: 'wrap' }}>
          <div>
            <h1 className="t-display-xl">Your World</h1>
            <p className="t-caption" style={{ marginTop: 6 }}>
              {characters.length
                ? `${characters.length} characters · ${groups.length} groups`
                : 'Drop a character card anywhere to begin'}
            </p>
          </div>
          <div className="btn-row">
            <input
              className="input"
              placeholder="Search…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ width: 160 }}
            />
            {selecting ? (
              <div key="selecting" className="btn-row m-fade">
                <button className="btn btn-ghost" onClick={() => { setSelecting(false); setSelected([]); }}>
                  Cancel
                </button>
              </div>
            ) : (
              <div key="browsing" className="btn-row m-fade">
                <button
                  className="btn btn-secondary"
                  onClick={() => setSelecting(true)}
                  disabled={characters.length < 2}
                  title={characters.length < 2 ? 'A group needs at least two characters' : undefined}
                >
                  New Group
                </button>
                <button className="btn btn-secondary" onClick={() => nav('/creator')}>
                  Character Creator
                </button>
                <label className="btn btn-primary" style={{ cursor: 'pointer' }} aria-busy={!!importing}>
                  <span className="m-stack">
                    <span data-off={importing ? '' : undefined}>Import Cards</span>
                    <span data-off={importing ? undefined : ''}>
                      {importing && <GlobeLoader size={13} />}
                      {importing ? `${importing.done + 1} of ${importing.total}` : ''}
                    </span>
                  </span>
                  <input
                    type="file"
                    multiple
                    accept=".png,.json"
                    style={{ display: 'none' }}
                    disabled={!!importing}
                    onChange={(e) => {
                      // Copy before clearing: the FileList empties with the input.
                      const files = Array.from(e.target.files ?? []);
                      e.target.value = '';
                      if (files.length) void importFiles(files);
                    }}
                  />
                </label>
              </div>
            )}
          </div>
        </div>

        <SoftReveal show={!!error}>
          <div className="page-error" role="alert">
            <p>{error}</p>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setError('')}>Dismiss</button>
          </div>
        </SoftReveal>
        <SoftReveal show={!!loadError && characters.length > 0}>
          <div className="page-error" role="alert">
            <p>{loadError}</p>
            <AsyncButton className="btn btn-secondary btn-sm" busyLabel="Retrying…" onClick={reload}>Retry</AsyncButton>
          </div>
        </SoftReveal>

        {/* ST-style group builder: member portraits + trailing + */}
        <SoftReveal show={selecting}>
          <div className="group-builder-bar">
            <div style={{ minWidth: 0, flex: 1 }}>
              <p className="field-label" style={{ marginBottom: 8 }}>Group cast</p>
              <GroupMemberStrip
                members={selectedCards}
                pool={characters}
                onAdd={addMember}
                onRemove={removeMember}
                size={48}
                canRemove
                emptyHint="Add at least two characters — tap + or cards below"
                addLabel="Add character to group"
              />
            </div>
            <div className="group-builder-go">
              <span className="t-caption">
                {selected.length < 2
                  ? `Need ${2 - selected.length} more`
                  : `${selected.length} members ready`}
              </span>
              <AsyncButton
                className="btn btn-primary btn-sm"
                disabled={selected.length < 2}
                busyLabel="Forming…"
                onClick={createGroup}
              >
                Form Group
              </AsyncButton>
            </div>
          </div>
        </SoftReveal>

        <SoftReveal show={groups.length > 0 && !selecting}>
          <section style={{ marginBottom: 35 }}>
            <h2 className="t-section" style={{ marginBottom: 12 }}>Groups</h2>
            <div className="group-shelf">
              {groups.map((g) => {
                const members = characters.filter((c) => g.members.includes(c.id));
                const groupChats = chats.filter((c) => c.groupId === g.id).length;
                return (
                  // Wrapper so the delete control is a sibling of the card button
                  // rather than nested inside it — a button inside a button is
                  // invalid and swallows the inner click.
                  <div key={g.id} className="group-card-wrap">
                  <button
                    className={`panel panel-clickable${opening === g.id ? ' is-opening' : ''}`}
                    aria-busy={opening === g.id}
                    onClick={() => void openGroup(g)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      padding: '14px 20px',
                      color: 'var(--ink)',
                      width: '100%',
                    }}
                  >
                    <div style={{ display: 'flex' }}>
                      {members.slice(0, 4).map((m, i) => (
                        <div key={m.id} style={{ marginLeft: i ? -12 : 0 }}>
                          <Avatar src={m.avatar} name={m.name} size={32} />
                        </div>
                      ))}
                      {/* Visual affordance that groups grow via + in chat Cast */}
                      <div
                        style={{
                          marginLeft: members.length ? -8 : 0,
                          width: 32,
                          height: 32,
                          borderRadius: 10,
                          border: '1.5px dashed var(--hairline-strong)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          color: 'var(--ink-muted)',
                          fontSize: 14,
                        }}
                        title="Open group to add members"
                      >
                        +
                      </div>
                    </div>
                    <span className="t-label">{g.name}</span>
                  </button>
                  <button
                    type="button"
                    className="group-card-delete"
                    title={`Delete group “${g.name}”`}
                    aria-label={`Delete group ${g.name}`}
                    onClick={async (e) => {
                      e.stopPropagation();
                      const ok = await confirm({
                        title: `Delete the group “${g.name || 'Untitled'}”?`,
                        body: groupChats
                          ? `This also deletes ${groupChats} group ${groupChats === 1 ? 'conversation' : 'conversations'} and everything the characters remembered in ${groupChats === 1 ? 'it' : 'them'}.\n\nThe characters themselves are not deleted.`
                          : 'No conversations are linked yet. The characters themselves are not deleted.',
                        confirmLabel: 'Delete group',
                        cancelLabel: 'Cancel',
                        danger: true,
                      });
                      if (!ok) return;
                      try {
                        await api.deleteGroup(g.id);
                        await reload();
                      } catch (err: any) {
                        setError(err.message ?? 'Could not delete that group.');
                      }
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                  </div>
                );
              })}
            </div>
          </section>
        </SoftReveal>

        <section>
          <SoftReveal show={selecting}>
            <p className="t-caption" style={{ marginBottom: 12 }}>
              Click a card to add or remove — same as ST&apos;s + on the character list. Or use the + on the cast strip above.
            </p>
          </SoftReveal>
          <div className="char-shelf">
            {filtered.map((c) => {
              const isSel = selected.includes(c.id);
              return (
                <div
                  key={c.id}
                  className={`char-card${selecting && isSel ? ' is-selected' : ''}${opening === c.id ? ' is-opening' : ''}${removing === c.id ? ' is-removing' : ''}`}
                  aria-busy={opening === c.id || removing === c.id}
                  onClick={() => {
                    if (selecting) {
                      toggleMember(c);
                      return;
                    }
                    if (cardClickTimer.current) clearTimeout(cardClickTimer.current);
                    if (!openingRef.current) setOpening(c.id);
                    cardClickTimer.current = setTimeout(() => {
                      cardClickTimer.current = null;
                      void startSolo(c);
                    }, 280);
                  }}
                  onDoubleClick={(e) => {
                    e.preventDefault();
                    if (cardClickTimer.current) {
                      clearTimeout(cardClickTimer.current);
                      cardClickTimer.current = null;
                    }
                    if (selecting) return;
                    if (!openingRef.current) setOpening(null);
                    useApp.getState().openPortrait({
                      src: c.avatar || undefined,
                      name: c.name,
                    });
                  }}
                  style={{
                    borderColor: selecting && isSel ? 'var(--accent)' : undefined,
                    boxShadow: selecting && isSel ? '0 0 0 1px var(--accent)' : undefined,
                  }}
                  title={selecting ? undefined : 'Click to chat · double-click portrait to float'}
                >
                  {c.avatar ? (
                    <img ref={fadeWhenLoaded} className="char-card-img" src={c.avatar} alt={c.name} draggable={false} />
                  ) : (
                    <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <span className="t-display-md t-faint">{c.name.slice(0, 1)}</span>
                    </div>
                  )}
                  {opening === c.id && <span className="char-card-wait"><GlobeLoader size={28} title="Opening chat" /></span>}
                  {selecting && (
                    <span className="char-card-add-badge m-fade" aria-hidden>
                      {isSel ? <Check size={14} strokeWidth={2.5} /> : <Plus size={14} strokeWidth={2.5} />}
                    </span>
                  )}
                  <div className="char-card-scrim">
                    <div className="t-label" style={{ fontSize: 14 }}>{c.name}</div>
                    {c.tags.length > 0 && (
                      <div className="t-caption" style={{ marginTop: 2 }}>{c.tags.slice(0, 3).join(' · ')}</div>
                    )}
                  </div>
                  <div className="char-card-action" style={{ display: 'flex', gap: 4 }}>
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        nav(`/creator/${c.id}`);
                      }}
                    >
                      Edit
                    </button>
                    {!selecting && (
                      <button
                        className="btn btn-ghost btn-sm btn-danger"
                        title="Permanently delete character"
                        onClick={async (e) => {
                          e.stopPropagation();
                          const ok = await confirm({
                            title: `Delete “${c.name || 'this character'}”?`,
                            body: 'Removes the card and its photos from disk. Chats that used them are not deleted.',
                            confirmLabel: 'Delete character',
                            cancelLabel: 'Cancel',
                            danger: true,
                          });
                          if (!ok) return;
                          setRemoving(c.id);
                          try {
                            await api.deleteCharacter(c.id);
                            await reload();
                            await refreshCharacters();
                          } catch (err: any) {
                            setError(err.message ?? 'Delete failed');
                          } finally {
                            setRemoving(null);
                          }
                        }}
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {!!characters.length && !filtered.length && (
            <p className="t-caption m-fade">No characters match “{search}”.</p>
          )}
          {!characters.length && !!loadError && (
            <div className="dropzone m-fade" role="alert" style={{ padding: 62, textAlign: 'center', marginTop: 18 }}>
              <p className="t-heading" style={{ marginBottom: 8 }}>Your library did not load</p>
              <p className="t-caption" style={{ marginBottom: 14 }}>{loadError}</p>
              <AsyncButton className="btn btn-secondary btn-sm" busyLabel="Retrying…" onClick={reload}>Retry</AsyncButton>
            </div>
          )}
          {!characters.length && !loadError && (
            <div className="dropzone" style={{ padding: 62, textAlign: 'center', marginTop: 18 }}>
              <p className="t-heading" style={{ marginBottom: 8 }}>An Empty Stage</p>
              <p className="t-caption">
                Drag character cards (.png / .json) here, or create one from scratch.
              </p>
            </div>
          )}
        </section>

        {chats.length > 0 && (
          <section style={{ marginTop: 35 }}>
            <h2 className="t-section" style={{ marginBottom: 12 }}>Recent Chats</h2>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {chats.slice(0, 8).map((ch) => (
                <button
                  key={ch.id}
                  onClick={() => nav(`/chat/${ch.id}`)}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    padding: '12px 4px',
                    borderBottom: '1px solid var(--hairline)',
                    cursor: 'pointer',
                    color: 'var(--ink)',
                    background: 'transparent',
                    borderLeft: 'none',
                    borderRight: 'none',
                    borderTop: 'none',
                    textAlign: 'left',
                    width: '100%',
                    font: 'inherit',
                  }}
                >
                  <span>{ch.title}</span>
                  <span className="t-caption">{new Date(ch.updatedAt).toLocaleDateString()}</span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
