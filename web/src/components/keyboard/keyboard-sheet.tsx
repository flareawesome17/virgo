'use client';

/**
 * The keyboard sheet: ? (or Ctrl /) on any screen shows its keys.
 *
 * The host sits once at the root. Screens with keys of their own say so with
 * `useKeyScope`, and the sheet opens on the last one that did (the editor
 * over the Library opens on the editor). The rows come from the one keymap
 * in `lib/keymap`, so the sheet shows what the keys do.
 *
 * While it is open no key reaches the screen behind it: keys stop at the
 * sheet, and Esc or ? closes it.
 */
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode,
} from 'react';
import { Search, X } from 'lucide-react';
import { IS_DESKTOP } from '@/lib/desktop';
import { cn } from '@/lib/utils';
import {
  inField, isKey, isMac, rowMatches, SCOPE_NAMES, SHEET_COLUMNS, shortcutsIn, shownKeys, type Scope, type ShortcutRow,
} from '@/lib/keymap';

interface ScopeEntry {
  id: number;
  scope: Scope;
  /** For the editor: opened from the Library, so its cull keys apply. */
  library?: boolean;
}

interface SheetApi {
  open: (scope?: Scope) => void;
  register: (entry: Omit<ScopeEntry, 'id'>) => () => void;
  isOpen: boolean;
}

const SheetContext = createContext<SheetApi | null>(null);

/** Tells the sheet this screen has keys; returns a function that opens it here. */
export function useKeyScope(scope: Scope, options: { library?: boolean } = {}) {
  const api = useContext(SheetContext);
  const register = api?.register;
  const { library } = options;
  useEffect(() => register?.({ scope, library }), [register, scope, library]);
  const open = api?.open;
  return useCallback(() => open?.(scope), [open, scope]);
}

/** Opens the sheet, for a button on a screen that has already said which keys it has. */
export function useOpenKeys() {
  const open = useContext(SheetContext)?.open;
  return useCallback((scope?: Scope) => open?.(scope), [open]);
}

/** Whether the sheet is over the screen. */
export function useKeySheetOpen(): boolean {
  return useContext(SheetContext)?.isOpen ?? false;
}

const TABS: Scope[] = IS_DESKTOP ? ['library', 'editor', 'everywhere'] : ['editor', 'everywhere'];

export function KeyboardSheetHost({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [scopes, setScopes] = useState<ScopeEntry[]>([]);
  const [tab, setTab] = useState<Scope | null>(null);
  const nextId = useRef(1);

  const register = useCallback((entry: Omit<ScopeEntry, 'id'>) => {
    const id = nextId.current++;
    setScopes((list) => [...list, { ...entry, id }]);
    return () => setScopes((list) => list.filter((e) => e.id !== id));
  }, []);

  const top = scopes[scopes.length - 1]?.scope ?? 'everywhere';
  const open = useCallback((scope?: Scope) => setTab(scope ?? top), [top]);
  const now = useRef({ top, pathname, router });
  useEffect(() => {
    now.current = { top, pathname, router };
  });

  // The keys that work on every screen.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || inField(e.target, e.key)) return;
      if (isKey(e, 'app.keys')) {
        e.preventDefault();
        setTab((was) => (was ? null : now.current.top));
      } else if (isKey(e, 'app.settings')) {
        e.preventDefault();
        now.current.router.push('/settings');
      } else if (IS_DESKTOP && isKey(e, 'app.library') && !(now.current.pathname ?? '').startsWith('/library')) {
        e.preventDefault();
        now.current.router.push('/library');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const libraryEditor = IS_DESKTOP && scopes.some((s) => s.scope === 'library' || (s.scope === 'editor' && s.library));
  const api = useMemo<SheetApi>(() => ({ open, register, isOpen: tab !== null }), [open, register, tab]);

  return (
    <SheetContext.Provider value={api}>
      {children}
      {tab && <KeyboardSheet tab={tab} onTab={setTab} onClose={() => setTab(null)} libraryEditor={libraryEditor} />}
    </SheetContext.Provider>
  );
}

function KeyboardSheet({
  tab, onTab, onClose, libraryEditor,
}: {
  tab: Scope;
  onTab: (scope: Scope) => void;
  onClose: () => void;
  libraryEditor: boolean;
}) {
  const [term, setTerm] = useState('');
  const mac = useMemo(() => isMac(), []);
  const dialogRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const titleId = useId();

  // Focus into the sheet, and back where it was after.
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    searchRef.current?.focus({ preventScroll: true });
    return () => {
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    // Nothing behind the sheet hears a key while it is open.
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      if (term) setTerm('');
      else onClose();
      return;
    }
    if (isKey(e.nativeEvent, 'app.keys') && !inField(e.target, e.key)) {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'Tab') {
      const items = [...(dialogRef.current?.querySelectorAll<HTMLElement>('button, a[href], input') ?? [])].filter((el) => !el.hasAttribute('disabled'));
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  const searching = term.trim().length > 0;
  // Searching looks through every screen's keys, each under its screen's name.
  const columns = useMemo(() => {
    const keep = (row: ShortcutRow) => {
      if (row.only === 'album' && libraryEditor) return false;
      if (row.only === 'library' && !libraryEditor) return false;
      return true;
    };
    if (searching) {
      const found = TABS.flatMap((scope) => shortcutsIn(scope).filter(keep).filter((row) => rowMatches(row, term, mac)));
      return TABS
        .map((scope) => ({ title: SCOPE_NAMES[scope], rows: found.filter((r) => r.scope === scope) }))
        .filter((g) => g.rows.length)
        .map((g) => [g]);
    }
    const rows = shortcutsIn(tab).filter(keep);
    return SHEET_COLUMNS[tab].map((groups) =>
      groups
        .map((group) => ({ title: group === 'In the Virgo app only' && IS_DESKTOP ? 'Presets and versions' : group, rows: rows.filter((r) => r.group === group) }))
        .filter((g) => g.rows.length),
    );
  }, [libraryEditor, mac, searching, tab, term]);

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-[rgba(12,10,9,.66)] p-6 text-[13px] text-[#ECEAE7]"
      style={{ colorScheme: 'dark' }}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={onKeyDown}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex max-h-full w-full max-w-[1060px] flex-col overflow-hidden rounded-[14px] border border-[#333] bg-[#1F1F1F] shadow-[0_24px_64px_rgba(0,0,0,.55)]"
      >
        <header className="flex flex-wrap items-center gap-3 border-b border-[#2E2E2E] py-3.5 pl-[22px] pr-4">
          <div className="mr-2 flex flex-col gap-0.5">
            <h2 id={titleId} className="text-[17px] font-bold text-[#F2EDE8]">Keyboard</h2>
            <span className="text-xs text-[#A19D97]">The same keys as Lightroom Classic</span>
          </div>
          <div role="group" aria-label="Screen" className={cn('flex gap-0.5 rounded-[9px] bg-[#262626] p-[3px]', searching && 'opacity-40')}>
            {TABS.map((scope) => (
              <button
                key={scope}
                type="button"
                aria-pressed={!searching && tab === scope}
                onClick={() => {
                  setTerm('');
                  onTab(scope);
                }}
                className={cn(
                  'h-[30px] rounded-[7px] px-3.5 font-semibold outline-none focus-visible:ring-2 focus-visible:ring-[#E09A6A]/70',
                  !searching && tab === scope ? 'bg-[#333] text-[#ECEAE7]' : 'text-[#A19D97] hover:text-[#ECEAE7]',
                )}
              >
                {SCOPE_NAMES[scope]}
              </button>
            ))}
          </div>
          <span className="flex-1" />
          <label className="flex h-8 w-60 items-center gap-2 rounded-lg bg-[#262626] px-2.5 shadow-[inset_0_0_0_1px_#363636] focus-within:ring-2 focus-within:ring-[#E09A6A]/70">
            <Search size={14} className="text-[#A19D97]" aria-hidden />
            <input
              ref={searchRef}
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder="Find a key or action"
              aria-label="Find a key or action"
              className="min-w-0 flex-1 bg-transparent text-[#ECEAE7] outline-none placeholder:text-[#A19D97]"
            />
          </label>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex size-8 items-center justify-center rounded-lg text-[#BCADA3] outline-none hover:bg-[#2A2A2A] focus-visible:ring-2 focus-visible:ring-[#E09A6A]/70"
          >
            <X size={16} aria-hidden />
          </button>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-1 gap-7 overflow-y-auto px-[22px] pb-5 pt-[18px] md:grid-cols-3">
          {columns.every((c) => c.length === 0) ? (
            <p className="col-span-full py-8 text-center text-[#A19D97]">No key does “{term.trim()}”.</p>
          ) : (
            columns.map((groups, i) => (
              <div key={i} className="flex min-w-0 flex-col gap-5">
                {groups.map((group) => (
                  <section key={group.title} className="flex flex-col gap-px">
                    <h3 className="mb-1 text-xs font-semibold text-[#A19D97]">{group.title}</h3>
                    {group.title === 'In the Virgo app only' && (
                      <p className="mb-1.5 max-w-[300px] text-xs leading-[1.45] text-[#A19D97]">
                        In a browser these keys belong to the browser ({mac ? '⇧⌘N' : 'Ctrl Shift N'} opens a private window). Use the buttons, or the Virgo app.
                      </p>
                    )}
                    {group.rows.map((row) => (
                      <div key={row.id} className={cn('flex min-h-[27px] items-center gap-2.5', row.appOnly && !IS_DESKTOP && 'opacity-60')}>
                        <span className="flex w-[104px] flex-none flex-wrap gap-1">
                          {shownKeys(row, mac).map((k) => <Kbd key={k}>{k}</Kbd>)}
                        </span>
                        <span className="min-w-0 flex-1 text-[#DAD6D1]">{row.label}</span>
                      </div>
                    ))}
                  </section>
                ))}
              </div>
            ))
          )}
        </div>

        <footer className="flex flex-wrap items-center gap-3.5 border-t border-[#2E2E2E] px-[22px] py-2.5 text-xs text-[#A19D97]">
          <span>Keys shown for {mac ? 'Mac' : 'Windows'} · {mac ? 'On Windows, ⌘ is Ctrl and ⌥ is Alt' : 'On a Mac, Ctrl is ⌘ and Alt is ⌥'}</span>
          <span className="flex-1" />
          <Link href="/settings/keyboard" onClick={onClose} className="text-[#E09A6A] outline-none hover:underline focus-visible:ring-2 focus-visible:ring-[#E09A6A]/70">
            All keys in Settings
          </Link>
          <span className="flex items-center gap-1.5"><Kbd>{mac ? 'esc' : 'Esc'}</Kbd>Close</span>
        </footer>
      </div>
    </div>
  );
}

/** A key, as on the sheet: a dark chip. */
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd className={cn('whitespace-nowrap rounded-[5px] bg-[#2E2E2E] px-[7px] py-0.5 font-sans text-[11.5px] font-semibold leading-4 text-[#ECEAE7] shadow-[inset_0_-1px_0_#444]', className)}>
      {children}
    </kbd>
  );
}
