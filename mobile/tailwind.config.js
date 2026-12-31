/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: process.env.DARK_MODE ? process.env.DARK_MODE : 'class',
  content: [
    './app/**/*.{html,js,jsx,ts,tsx,mdx}',
    './components/**/*.{html,js,jsx,ts,tsx,mdx}',
    './utils/**/*.{html,js,jsx,ts,tsx,mdx}',
    './*.{html,js,jsx,ts,tsx,mdx}',
    './src/**/*.{html,js,jsx,ts,tsx,mdx}',
  ],
  presets: [require('nativewind/preset')],
  important: 'html',
  safelist: [
    {
      pattern:
        /(bg|border|text|stroke|fill)-(background|foreground|card|card-foreground|popover|popover-foreground|primary|primary-foreground|action|action-foreground|action-soft|action-soft-foreground|secondary|secondary-foreground|muted|muted-foreground|accent|accent-foreground|destructive|destructive-foreground|destructive-solid|success|warning|info|border|input|ring|chart-1|chart-2|chart-3|chart-4|chart-5|sidebar|sidebar-foreground|sidebar-primary|sidebar-primary-foreground|sidebar-accent|sidebar-accent-foreground|sidebar-border|sidebar-ring)/,
    },
  ],
  theme: {
    extend: {
      // The type scale: seven sizes, named for what they are for. Before it the
      // app used 21 sizes from 8pt to 34pt, picked by hand 1,533 times, and the
      // smallest were the explanations people most needed. No sentence goes
      // below `meta`; `eyebrow` is for counts and badges only.
      fontSize: {
        display: ['28px', { lineHeight: '34px' }],
        title: ['22px', { lineHeight: '28px' }],
        heading: ['17px', { lineHeight: '22px' }],
        control: ['16px', { lineHeight: '22px' }],
        body: ['15px', { lineHeight: '21px' }],
        meta: ['13px', { lineHeight: '18px' }],
        eyebrow: ['11px', { lineHeight: '14px' }],
      },
      // True points for the steps a finger or a page margin depends on. A rem is
      // 14 on a phone and 16 in a browser, so h-11 came out 38.5 high rather than
      // 44, and px-5 sat 2.5 inside the cards laid out at 20.
      spacing: {
        5: '20px',
        9: '36px',
        10: '40px',
        11: '44px',
        12: '48px',
      },
      // Fixed for the same reason: --radius reaches a phone as text, which it
      // ignores, so these four drew square corners there.
      borderRadius: {
        DEFAULT: '6px',
        lg: '14px',
        md: '10px',
        sm: '4px',
      },
      colors: {
        // What dims a photo, or floats over one: dark in both themes. The text
        // colour did it in places, and turns cream in dark mode. SCRIM in theme.ts.
        scrim: 'rgb(20 16 13 / <alpha-value>)',

        // Core semantic colors (CSS variable-based from theme.ts)
        background: 'rgb(var(--background) / <alpha-value>)',
        foreground: 'rgb(var(--foreground) / <alpha-value>)',

        card: {
          DEFAULT: 'rgb(var(--card) / <alpha-value>)',
          foreground: 'rgb(var(--card-foreground) / <alpha-value>)',
        },

        popover: {
          DEFAULT: 'rgb(var(--popover) / <alpha-value>)',
          foreground: 'rgb(var(--popover-foreground) / <alpha-value>)',
        },

        primary: {
          DEFAULT: 'rgb(var(--primary) / <alpha-value>)',
          foreground: 'rgb(var(--primary-foreground) / <alpha-value>)',
        },

        action: {
          DEFAULT: 'rgb(var(--action) / <alpha-value>)',
          foreground: 'rgb(var(--action-foreground) / <alpha-value>)',
          soft: 'rgb(var(--action-soft) / <alpha-value>)',
          'soft-foreground': 'rgb(var(--action-soft-foreground) / <alpha-value>)',
        },

        secondary: {
          DEFAULT: 'rgb(var(--secondary) / <alpha-value>)',
          foreground: 'rgb(var(--secondary-foreground) / <alpha-value>)',
        },

        muted: {
          DEFAULT: 'rgb(var(--muted) / <alpha-value>)',
          foreground: 'rgb(var(--muted-foreground) / <alpha-value>)',
        },

        accent: {
          DEFAULT: 'rgb(var(--accent) / <alpha-value>)',
          foreground: 'rgb(var(--accent-foreground) / <alpha-value>)',
        },

        destructive: {
          DEFAULT: 'rgb(var(--destructive) / <alpha-value>)',
          foreground: 'rgb(var(--destructive-foreground) / <alpha-value>)',
          // Filled red under white text. `destructive` itself is the red for words.
          solid: 'rgb(var(--destructive-solid) / <alpha-value>)',
        },

        // Status, as text on the app's own surfaces — each clears 4.5:1 there
        // (design/tokens.json). Tint a background with /15 rather than using
        // these as fills.
        success: 'rgb(var(--success) / <alpha-value>)',
        warning: 'rgb(var(--warning) / <alpha-value>)',
        info: 'rgb(var(--info) / <alpha-value>)',

        border: 'rgb(var(--border) / <alpha-value>)',
        input: 'rgb(var(--input) / <alpha-value>)',
        ring: 'rgb(var(--ring) / <alpha-value>)',

        // Chart colors
        chart: {
          1: 'rgb(var(--chart-1) / <alpha-value>)',
          2: 'rgb(var(--chart-2) / <alpha-value>)',
          3: 'rgb(var(--chart-3) / <alpha-value>)',
          4: 'rgb(var(--chart-4) / <alpha-value>)',
          5: 'rgb(var(--chart-5) / <alpha-value>)',
        },

        // Sidebar colors
        sidebar: {
          'DEFAULT': 'rgb(var(--sidebar) / <alpha-value>)',
          'foreground': 'rgb(var(--sidebar-foreground) / <alpha-value>)',
          'primary': 'rgb(var(--sidebar-primary) / <alpha-value>)',
          'primary-foreground': 'rgb(var(--sidebar-primary-foreground) / <alpha-value>)',
          'accent': 'rgb(var(--sidebar-accent) / <alpha-value>)',
          'accent-foreground': 'rgb(var(--sidebar-accent-foreground) / <alpha-value>)',
          'border': 'rgb(var(--sidebar-border) / <alpha-value>)',
          'ring': 'rgb(var(--sidebar-ring) / <alpha-value>)',
        },
      },
      // Theme fonts - loaded via expo-font in _layout.tsx
      // Each theme defines its font families in theme.ts
      fontFamily: {
        // Semantic font families (use these in components)
        'heading': ['Inter_600SemiBold'],
        'heading-bold': ['Inter_700Bold'],
        'body': ['Inter_400Regular'],
        'body-medium': ['Inter_500Medium'],
        'mono': ['JetBrainsMono_400Regular'],
        'mono-medium': ['JetBrainsMono_500Medium'],
        // Direct font access
        'inter': ['Inter_400Regular'],
        'inter-medium': ['Inter_500Medium'],
        'inter-semibold': ['Inter_600SemiBold'],
        'inter-bold': ['Inter_700Bold'],
        'jetbrains': ['JetBrainsMono_400Regular'],
        'jetbrains-medium': ['JetBrainsMono_500Medium'],
      },
      fontWeight: {
        extrablack: '950',
      },
      boxShadow: {
        'hard-1': '-2px 2px 8px 0px rgba(38, 38, 38, 0.20)',
        'hard-2': '0px 3px 10px 0px rgba(38, 38, 38, 0.20)',
        'hard-3': '2px 2px 8px 0px rgba(38, 38, 38, 0.20)',
        'hard-4': '0px -3px 10px 0px rgba(38, 38, 38, 0.20)',
        'hard-5': '0px 2px 10px 0px rgba(38, 38, 38, 0.10)',
        'soft-1': '0px 0px 10px rgba(38, 38, 38, 0.1)',
        'soft-2': '0px 0px 20px rgba(38, 38, 38, 0.2)',
        'soft-3': '0px 0px 30px rgba(38, 38, 38, 0.1)',
        'soft-4': '0px 0px 40px rgba(38, 38, 38, 0.1)',
      },
    },
  },
};
