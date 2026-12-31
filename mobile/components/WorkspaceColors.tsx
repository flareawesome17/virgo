import { Pressable, View } from 'react-native';
import { CheckIcon } from 'lucide-react-native';
import { ACCENT_COLORS } from '@/src/lib/workspaces';

/**
 * The colours a workspace can wear, on New workspace and Workspace settings.
 *
 * The chosen one has a ring standing clear of it, in the page's own ink, so
 * it shows whatever the colour is, and a tick on it. Each form had its own:
 * one a ring with no tick, the other a tick inside an edge the colour of the
 * page.
 */
export function WorkspaceColors({ value, onChange }: { value: string; onChange: (hex: string) => void }) {
  return (
    <View className="flex-row flex-wrap gap-3.5 py-1" accessibilityRole="radiogroup" accessibilityLabel="Colour">
      {ACCENT_COLORS.map((color) => {
        const on = color.hex.toLowerCase() === value.toLowerCase();
        return (
          <Pressable
            key={color.hex}
            onPress={() => onChange(color.hex)}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={color.name}
            className={`w-11 h-11 rounded-full items-center justify-center border-2 active:opacity-60 ${
              on ? 'border-foreground' : 'border-transparent'
            }`}
          >
            <View
              className="items-center justify-center"
              style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: color.hex }}
            >
              {on ? <CheckIcon size={18} strokeWidth={3} color="white" /> : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}
