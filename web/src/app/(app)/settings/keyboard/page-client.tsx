'use client';

import { useMemo, useState, useSyncExternalStore } from 'react';
import { Search } from 'lucide-react';
import { PageHeader, Screen } from '@/components/app-shell';
import { Card, CardContent } from '@/components/ui/card';
import { IS_DESKTOP } from '@/lib/desktop';
import { cn } from '@/lib/utils';
import { isMac, rowMatches, SCOPE_NAMES, shortcutsIn, shownKeys, type Scope, type ShortcutRow } from '@/lib/keymap';

const SCOPES: Scope[] = ['library', 'editor', 'everywhere'];

const noChange = () => () => undefined;

/** Where a row works, as the Where column says it. */
function whereText(row: ShortcutRow): string {
  if (row.where) return row.where;
  if (row.only === 'library') return 'Editor, from the Library';
  if (row.only === 'album') return 'Editor, album photos';
  return SCOPE_NAMES[row.scope];
}

/**
 * Settings › Keyboard: every key in Virgo, for Windows or for a Mac.
 *
 * Read from the same keymap the screens use, so it cannot drift from what the
 * keys do. Read-only for now; the keymap is one list, so changing a key can
 * come later without touching the screens.
 */
export default function KeyboardSettings() {
  // The platform this is, after the first paint (the server can't know); the switch overrides it.
  const detected = useSyncExternalStore(noChange, isMac, () => false);
  const [chosen, setMac] = useState<boolean | null>(null);
  const mac = chosen ?? detected;
  const [term, setTerm] = useState('');

  const sections = useMemo(
    () =>
      SCOPES.map((scope) => {
        const rows = shortcutsIn(scope).filter((row) => rowMatches(row, term, mac));
        const groups = [...new Set(rows.map((r) => r.group))].map((group) => ({ group, rows: rows.filter((r) => r.group === group) }));
        return { scope, groups, count: rows.length };
      }).filter((s) => s.count > 0),
    [mac, term],
  );

  return (
    <Screen title="Keyboard">
      <PageHeader
        title="Keyboard"
        description="Virgo uses Lightroom Classic’s keys, so most of these are already in your hands. Press ? on any screen to see the keys for that screen."
      />

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div role="group" aria-label="Keys for" className="flex gap-0.5 rounded-lg bg-muted p-[3px]">
          {([['Windows', false], ['Mac', true]] as const).map(([name, value]) => (
            <button
              key={name}
              type="button"
              aria-pressed={mac === value}
              onClick={() => setMac(value)}
              className={cn(
                'h-8 rounded-md px-3.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                mac === value ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {name}
            </button>
          ))}
        </div>
        <label className="flex h-9 w-full max-w-[300px] items-center gap-2 rounded-lg border bg-background px-2.5 focus-within:ring-2 focus-within:ring-ring">
          <Search className="size-4 text-muted-foreground" aria-hidden />
          <input
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="Find a key or action"
            aria-label="Find a key or action"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </label>
        {!IS_DESKTOP && (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <AppOnly /> In a browser these keys belong to the browser. The Library is in the Virgo app.
          </p>
        )}
      </div>

      {sections.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">No key does “{term.trim()}”.</p>
      ) : (
        <div className="flex flex-col gap-8">
          {sections.map(({ scope, groups }) => (
            <section key={scope} aria-labelledby={`keys-${scope}`} className="flex flex-col gap-3">
              <h2 id={`keys-${scope}`} className="text-base font-semibold">
                {SCOPE_NAMES[scope]}
                {scope === 'library' && !IS_DESKTOP && <span className="ml-2 text-xs font-normal text-muted-foreground">in the Virgo app</span>}
              </h2>
              <div className="grid items-start gap-4 xl:grid-cols-2">
                {groups.map(({ group, rows }) => (
                  <Card key={group}>
                    <CardContent className="p-4 pb-2">
                      <h3 className="mb-1.5 text-sm font-semibold">{group}</h3>
                      {rows.map((row) => (
                        <div key={row.id} className="flex min-h-[38px] items-center gap-3 border-t py-1 text-sm">
                          <span className="min-w-0 flex-1">{row.label}</span>
                          {row.appOnly && !IS_DESKTOP && <AppOnly />}
                          <span className="hidden w-36 flex-none text-xs text-muted-foreground sm:block">{whereText(row)}</span>
                          <span className="flex w-32 flex-none flex-wrap justify-end gap-1">
                            {shownKeys(row, mac).map((k) => (
                              <kbd key={k} className="whitespace-nowrap rounded-md border border-b-2 bg-muted px-1.5 py-px font-sans text-xs font-semibold text-foreground">
                                {k}
                              </kbd>
                            ))}
                          </span>
                        </div>
                      ))}
                    </CardContent>
                  </Card>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </Screen>
  );
}

function AppOnly() {
  return <span className="flex-none rounded-full bg-muted px-2 py-px text-[11px] font-semibold text-muted-foreground">App only</span>;
}
