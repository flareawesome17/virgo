/**
 * Presets by group, as the phone's group list shows them (board 215): Recent,
 * then the person's own, then those brought in from Lightroom, then Virgo's.
 */
import type { Preset } from './presets';

export const RECENT = 'Recent';

/** Where a person's own presets go unless they pick a group, as on the computer. */
export const OWN_GROUP = 'Yours';

export type GroupKind = 'recent' | 'yours' | 'brought' | 'virgo';

export interface PresetGroup {
  name: string;
  kind: GroupKind;
  presets: Preset[];
  /** Brought in, and some of what Lightroom did is drawn close rather than exactly. */
  approximate: boolean;
}

export function presetGroups(presets: readonly Preset[], recentIds: readonly string[]): PresetGroup[] {
  const byName = new Map<string, Preset[]>();
  for (const preset of presets) {
    const list = byName.get(preset.group);
    if (list) list.push(preset);
    else byName.set(preset.group, [preset]);
  }
  const groups: PresetGroup[] = [];
  for (const [name, list] of byName) {
    const kind: GroupKind = list.every((preset) => preset.builtIn) ? 'virgo' : list.every((preset) => preset.source) ? 'brought' : 'yours';
    groups.push({ name, kind, presets: list, approximate: kind === 'brought' && list.some((preset) => (preset.source?.notes.length ?? 0) > 0) });
  }
  const rank: Record<GroupKind, number> = { recent: 0, yours: 1, brought: 2, virgo: 3 };
  groups.sort((a, b) => {
    if (a.kind !== b.kind) return rank[a.kind] - rank[b.kind];
    // Virgo's keep their own order; the person's go Yours first, then A to Z.
    if (a.kind === 'virgo') return 0;
    if (a.name === OWN_GROUP) return -1;
    if (b.name === OWN_GROUP) return 1;
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  });
  const recent = recentIds.map((id) => presets.find((preset) => preset.id === id)).filter((preset): preset is Preset => !!preset);
  if (recent.length) groups.unshift({ name: RECENT, kind: 'recent', presets: recent, approximate: false });
  return groups;
}

/** The names of the person's own groups (made here or brought in), for Move and New preset. */
export function ownGroupNames(presets: readonly Preset[]): string[] {
  const names = new Set<string>([OWN_GROUP]);
  for (const preset of presets) if (!preset.builtIn) names.add(preset.group);
  return [...names].sort((a, b) => (a === OWN_GROUP ? -1 : b === OWN_GROUP ? 1 : a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })));
}
