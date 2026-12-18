// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

// A colour typed by hand. Screens drew with 644 of them, from an older
// palette that the tokens had since moved past: a brown that was no longer
// the brand, reds four shades apart, a beige switch track that glared in dark
// mode. Colours come from the theme (classes, or `PALETTES` from '@/theme').
// Black and white (with or without an alpha) stay allowed, for photos,
// video, scrims and shadows.
const HEX = '#(?!(?:000|fff|000000|ffffff)(?:[0-9a-fA-F]{2})?\\b)[0-9a-fA-F]{3,8}\\b';
const HAND_TYPED_COLOUR = 'Use a theme colour (a class such as text-primary, or PALETTES from @/theme) instead of a hex value.';

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*'],
  },
  {
    files: ['app/**/*.{ts,tsx}', 'components/**/*.{ts,tsx}'],
    // The photo editor keeps its own dark palette, drawn to sit around a
    // photo whatever the app's theme; Google's button keeps Google's colours.
    ignores: [
      'components/photo-edit/**',
      'app/(app)/photo-editor/**',
      'app/(app)/(tabs)/photo-editor.tsx',
      'app/(app)/albums/[[]albumId]/edit.tsx',
      'components/auth/GoogleButton.tsx',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: `Literal[value=/${HEX}/i]`, message: HAND_TYPED_COLOUR },
        { selector: `TemplateElement[value.raw=/${HEX}/i]`, message: HAND_TYPED_COLOUR },
      ],
    },
  },
]);
