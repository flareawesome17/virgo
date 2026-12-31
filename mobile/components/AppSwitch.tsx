import { Switch, type SwitchProps } from 'react-native';
import { useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';

/**
 * The app's on/off switch, in the theme's colours.
 *
 * Screens used to colour their own: four different "on" colours (an old
 * brown, the primary, the action colour, the system green) and off-tracks
 * that stayed a glaring beige in dark mode. On is the action colour, off is
 * the field border, and the thumb is white, in both themes.
 *
 * The photo editor keeps its own dark switches; everything else uses this.
 */
export function AppSwitch(props: Omit<SwitchProps, 'trackColor' | 'thumbColor' | 'ios_backgroundColor'>) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  return (
    <Switch
      {...props}
      // Yes or no, never undefined: Android goes on telling TalkBack that a
      // switch is disabled when it stops being told either way.
      disabled={!!props.disabled}
      trackColor={{ false: palette.input, true: palette.action }}
      ios_backgroundColor={palette.input}
      thumbColor="#FFFFFF"
      // react-native-web colours an "on" thumb from its own prop, teal unless
      // told otherwise; phones use thumbColor for both states.
      {...({ activeThumbColor: '#FFFFFF' } as object)}
    />
  );
}
