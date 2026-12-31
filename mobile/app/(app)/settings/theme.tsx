import { View, Text, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CalendarIcon, FolderIcon, MessageCircleIcon } from 'lucide-react-native';
import { useTheme } from '@/src/hooks';
import { FormCard } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { PickRow } from '@/components/PickRow';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import type { ThemePreference } from '@/src/lib/themePreference';
import { PALETTES, softFill, type Palette } from '@/theme';

const OPTIONS: {
  key: ThemePreference;
  label: string;
  /** Which palette the swatch shows. `system` reads as split. */
  swatch: 'light' | 'dark' | 'split';
}[] = [
  { key: 'light', label: 'Light', swatch: 'light' },
  { key: 'dark', label: 'Dark', swatch: 'dark' },
  { key: 'system', label: 'System', swatch: 'split' },
];

/**
 * A miniature of a real Virgo screen, drawn in a given palette.
 *
 * Replaces three abstract grey bars that told you nothing about what you were
 * choosing. Every colour comes from `PALETTES`, the same values the app runs
 * on, so what this shows is genuinely what you get.
 *
 * A picture, so its sizes are its own and a screen reader passes over it: it
 * read out three workspaces and 128 photos that are not anybody's.
 */
function Preview({ palette }: { palette: Palette }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        backgroundColor: palette.background,
        borderRadius: 20,
        borderWidth: 1,
        borderColor: palette.border,
        overflow: 'hidden',
      }}
    >
      {/* Header */}
      <View style={{ paddingHorizontal: 14, paddingTop: 14, paddingBottom: 10, flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: palette.foreground, fontSize: 15, fontWeight: '700', letterSpacing: -0.3 }}>
            Workspaces
          </Text>
          <Text style={{ color: palette.mutedForeground, fontSize: 10, marginTop: 2 }}>
            3 active · 128 photos
          </Text>
        </View>
        <View
          style={{
            width: 26, height: 26, borderRadius: 13,
            backgroundColor: softFill(palette.primary),
            alignItems: 'center', justifyContent: 'center',
          }}
        >
          <Text style={{ color: palette.primary, fontSize: 11, fontWeight: '700' }}>A</Text>
        </View>
      </View>

      {/* An album card */}
      <View
        style={{
          marginHorizontal: 14,
          backgroundColor: palette.card,
          borderRadius: 12,
          padding: 10,
          flexDirection: 'row',
          gap: 10,
          alignItems: 'center',
        }}
      >
        <View
          style={{
            width: 34, height: 34, borderRadius: 9,
            backgroundColor: softFill(palette.primary),
            alignItems: 'center', justifyContent: 'center',
          }}
        >
          <FolderIcon size={16} color={palette.primary} />
        </View>
        <View style={{ flex: 1, gap: 5 }}>
          <View style={{ height: 7, width: '62%', borderRadius: 4, backgroundColor: palette.foreground, opacity: 0.75 }} />
          <View style={{ height: 5, width: '40%', borderRadius: 3, backgroundColor: palette.mutedForeground, opacity: 0.6 }} />
        </View>
        <View style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 7, backgroundColor: palette.action }}>
          <Text style={{ color: palette.actionForeground, fontSize: 9, fontWeight: '700' }}>Open</Text>
        </View>
      </View>

      {/* A muted secondary row, so the third surface is visible too */}
      <View
        style={{
          margin: 14,
          marginBottom: 10,
          backgroundColor: palette.muted,
          borderRadius: 10,
          paddingHorizontal: 10,
          paddingVertical: 8,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <CalendarIcon size={12} color={palette.mutedForeground} />
        <View style={{ height: 5, flex: 1, borderRadius: 3, backgroundColor: palette.mutedForeground, opacity: 0.4 }} />
      </View>

      {/* Tab bar */}
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-around',
          alignItems: 'center',
          paddingVertical: 9,
          backgroundColor: palette.card,
          borderTopWidth: 1,
          borderTopColor: palette.border,
        }}
      >
        <FolderIcon size={14} color={palette.primary} />
        <CalendarIcon size={14} color={palette.mutedForeground} />
        <MessageCircleIcon size={14} color={palette.mutedForeground} />
      </View>
    </View>
  );
}

/** The colour chip that leads an option's row. */
function Swatch({ kind, size = 40 }: { kind: 'light' | 'dark' | 'split'; size?: number }) {
  const half = size / 2;
  const chip = (palette: Palette, style: object) => (
    <View style={[{ backgroundColor: palette.background }, style]}>
      <View
        style={{
          position: 'absolute',
          left: size * 0.16,
          top: size * 0.28,
          width: size * 0.5,
          height: size * 0.16,
          borderRadius: 99,
          backgroundColor: palette.card,
        }}
      />
      <View
        style={{
          position: 'absolute',
          left: size * 0.16,
          top: size * 0.54,
          width: size * 0.32,
          height: size * 0.16,
          borderRadius: 99,
          backgroundColor: palette.action,
        }}
      />
    </View>
  );

  if (kind === 'split') {
    // Two halves, because System is genuinely both depending on the device.
    return (
      <View style={{ width: size, height: size, borderRadius: 12, overflow: 'hidden', flexDirection: 'row' }}>
        <View style={{ width: half, overflow: 'hidden' }}>
          {chip(PALETTES.light, { width: size, height: size })}
        </View>
        <View style={{ width: half, overflow: 'hidden' }}>
          <View style={{ marginLeft: -half }}>
            {chip(PALETTES.dark, { width: size, height: size })}
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={{ width: size, height: size, borderRadius: 12, overflow: 'hidden' }}>
      {chip(PALETTES[kind], { width: size, height: size })}
    </View>
  );
}

/**
 * Appearance.
 *
 * The old screen stacked three large cards that each hardcoded a white or
 * espresso background, so in dark mode two of them sat on the page as bright
 * white slabs, and the System card always previewed light regardless of what
 * the device was set to. This shows one honest preview of the *selected*
 * theme, with the three choices as rows under it, each led by its swatch.
 */
export default function AppearanceScreen() {
  const { preference, setPreference, isDark } = useTheme();
  const bottom = usePageBottom();

  // What the app is actually rendering right now — for System that is the
  // device's answer, which is the only truthful thing to preview.
  const resolved: 'light' | 'dark' = isDark ? 'dark' : 'light';
  const palette = preference === 'system' ? PALETTES[resolved] : PALETTES[preference];

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      <ScreenHeader title="Appearance" subtitle="How Virgo looks on this device" />
      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: PAGE_MARGIN,
          paddingTop: 12,
          paddingBottom: bottom,
          gap: SECTION_GAP,
        }}
      >
        <Preview palette={palette} />

        <FormCard>
          <View accessibilityRole="radiogroup">
            {OPTIONS.map((option, i) => (
              <PickRow
                key={option.key}
                first={i === 0}
                lead={<Swatch kind={option.swatch} />}
                title={option.label}
                on={preference === option.key}
                onPress={() => setPreference(option.key)}
              />
            ))}
          </View>
        </FormCard>

        {/* What the choice means */}
        <FormCard>
          <ListRow
            first
            lines={2}
            title={
              preference === 'system'
                ? `Following your device — ${resolved === 'dark' ? 'Dark' : 'Light'} right now`
                : preference === 'dark'
                  ? 'Always dark'
                  : 'Always light'
            }
            note={
              preference === 'system'
                ? 'Switches with your device, including on a schedule if you have one set.'
                : 'Stays this way whatever your device is set to. Saved on this device.'
            }
          />
        </FormCard>
      </ScrollView>
    </SafeAreaView>
  );
}
