import { useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { MoreHorizontalIcon, PlusIcon } from 'lucide-react-native';
import type { ReorderableSection } from '@/components/AlbumReorderSheet';
import { BottomSheet } from '@/components/BottomSheet';
import { Button, IconButton } from '@/components/Button';
import { FormCard } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { SheetHeader } from '@/components/SheetHeader';

const filesIn = (section: ReorderableSection) =>
  `${section.count.toLocaleString()} ${section.count === 1 ? 'file' : 'files'}`;

/**
 * An album's sections in one list, from its ⋯ (board 385): each with its own
 * ⋯ for a client link, a new name or deleting it, and Reorder and Add section
 * under them.
 *
 * All of that was only behind holding a section's chip, which nothing on the
 * screen said. Holding one still works.
 *
 * What is chosen runs once the sheet has gone, since each opens a sheet or a
 * question of its own and iOS shows one at a time.
 */
export function AlbumSectionsSheet({
  visible,
  sections,
  canShare,
  onLink,
  onRename,
  onDelete,
  onReorder,
  onAdd,
  onClose,
}: {
  visible: boolean;
  sections: ReorderableSection[];
  /** Whether this person may make client links. */
  canShare: boolean;
  onLink: (section: ReorderableSection) => void;
  onRename: (section: ReorderableSection) => void;
  /** Asks before it deletes. */
  onDelete: (section: ReorderableSection) => void;
  onReorder: () => void;
  onAdd: () => void;
  onClose: () => void;
}) {
  /** The section whose ⋯ was tapped: the same sheet, one step in. */
  const [openId, setOpenId] = useState<string | null>(null);
  const open = sections.find((section) => section.id === openId);
  const chosen = useRef<(() => void) | null>(null);
  const choose = (run: () => void) => {
    chosen.current = run;
    onClose();
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      onClosed={() => {
        setOpenId(null);
        const run = chosen.current;
        chosen.current = null;
        run?.();
      }}
    >
      {open ? (
        <View className="pb-3">
          <SheetHeader title={open.name} note={filesIn(open)} onBack={() => setOpenId(null)} />
          {canShare ? <ListRow sheet title="Client link…" onPress={() => choose(() => onLink(open))} /> : null}
          <ListRow sheet title="Rename" onPress={() => choose(() => onRename(open))} />
          <ListRow sheet danger title="Delete section" onPress={() => choose(() => onDelete(open))} />
          <Button size="lg" tone="quiet" label="Cancel" onPress={onClose} className="mx-5 mt-3" />
        </View>
      ) : (
        <View className="pb-3" style={{ flexShrink: 1 }}>
          <SheetHeader
            title="Sections"
            note={sections.length > 0 ? 'Files in a deleted section stay in the album.' : undefined}
          />
          {sections.length > 0 ? (
            <ScrollView style={{ flexShrink: 1 }} contentContainerClassName="px-5" alwaysBounceVertical={false}>
              <FormCard>
                {sections.map((section, index) => (
                  <View
                    key={section.id}
                    className={`min-h-[52px] flex-row items-center pl-4 pr-1 ${index > 0 ? 'border-t border-border/40' : ''}`}
                  >
                    <View
                      className="flex-1 min-w-0 py-2.5"
                      accessible
                      accessibilityLabel={`${section.name}, ${filesIn(section)}`}
                    >
                      <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
                        {section.name}
                      </Text>
                      <Text className="text-muted-foreground text-meta">{filesIn(section)}</Text>
                    </View>
                    <IconButton
                      icon={MoreHorizontalIcon}
                      label={`${section.name} options`}
                      onPress={() => setOpenId(section.id)}
                    />
                  </View>
                ))}
              </FormCard>
            </ScrollView>
          ) : (
            <Text className="px-5 text-muted-foreground text-body">
              No sections yet. Add one for each part of the day, like Prep, Ceremony and Reception.
            </Text>
          )}
          <View className="mx-5 mt-4 flex-row gap-3">
            {sections.length > 1 ? (
              <Button tone="quiet" label="Reorder" onPress={() => choose(onReorder)} className="flex-1" />
            ) : null}
            <Button icon={PlusIcon} label="Add section" onPress={() => choose(onAdd)} className="flex-1" />
          </View>
        </View>
      )}
    </BottomSheet>
  );
}
