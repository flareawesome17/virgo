import { Stack, useNavigationContainerRef, type ErrorBoundaryProps } from "expo-router";
import {
  DarkTheme,
  DefaultTheme,
  ThemeProvider as NavigationThemeProvider,
  type Theme,
} from "@react-navigation/native";
import { StatusBar } from "expo-status-bar";
import * as SplashScreen from "expo-splash-screen";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { useAuth, useOffline } from "../src/hooks";
import "@/global.css";
import { useEffect, useMemo, type ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { queryClient, persistOptions } from "@/src/lib/queryClient";
import { ThemeProvider, useTheme } from "@/src/providers/ThemeProvider";
import { PALETTES } from "@/theme";
import { wireQueryFocusToAppState } from "@/src/lib/query-focus";
import { wireOtaUpdates } from "@/src/lib/ota-updates";
import { reportInstall } from "@/src/lib/install-ping";
import { UploadProvider } from "@/src/providers/UploadProvider";
import { followNavigation, guardDoublePush } from '@/src/lib/navigation';
import { CrashScreen } from "@/components/CrashScreen";
import { ToastHost } from "@/components/ToastHost";
import { DiscardHost } from "@/components/DiscardHost";

/**
 * `index` resolves the session and redirects, so it must be the first route.
 * With `(auth)` first, the sign-in screen mounted on every cold start and only
 * gave way once auth resolved — the flash this replaces.
 */
export const unstable_settings = {
  initialRouteName: "index",
};

// Held until the session is known, so nothing is drawn before the destination
// is decided. Failures are ignored: if the splash cannot be held, the app
// should still start.
SplashScreen.preventAutoHideAsync().catch(() => {});

/**
 * The last line, for anything that throws outside a screen with a boundary of
 * its own — the providers and the auth gate included.
 *
 * It replaces this whole layout, so there is no navigator to go home with,
 * only a retry. And it has to let the splash go: the splash is held until
 * RootLayoutNav says the session is known, and RootLayoutNav is exactly what
 * this has replaced — without this an early crash sat behind the splash
 * forever, which looks like a hang rather than an error.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);
  return <CrashScreen error={error} onRetry={() => void retry()} />;
}

function RootLayoutNav() {
  // Initialize offline monitoring
  useOffline();

  const { isLoading } = useAuth();

  useEffect(() => {
    if (!isLoading) SplashScreen.hideAsync().catch(() => {});
  }, [isLoading]);

  // Here rather than in QueryProvider: this is about the app's own code being
  // current, not about its data. A no-op in Expo Go and development builds,
  // where the bundle comes from Metro.
  useEffect(() => wireOtaUpdates(), []);

  // So a link to a tab knows whether to switch to it or go back to it.
  const navigation = useNavigationContainerRef();
  useEffect(() => followNavigation(navigation), [navigation]);

  // Counts this installed copy for the console, once a day at most, signed in
  // or not.
  useEffect(() => {
    void reportInstall();
  }, []);

  // The navigators in the app's own colours. Without a theme React
  // Navigation paints every screen container its default near-white
  // (rgb(242, 242, 242)), so whenever a screen was momentarily transparent —
  // mid-transition, or before it has drawn — that white showed through, even
  // in dark mode.
  const { isDark } = useTheme();
  const navigationTheme = useMemo<Theme>(() => {
    const base = isDark ? DarkTheme : DefaultTheme;
    const palette = isDark ? PALETTES.dark : PALETTES.light;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: palette.primary,
        background: palette.background,
        card: palette.card,
        text: palette.foreground,
        border: palette.border,
        notification: palette.action,
      },
    };
  }, [isDark]);

  return (
    <NavigationThemeProvider value={navigationTheme}>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="(auth)" />
        <Stack.Screen name="(app)" />
      </Stack>
    </NavigationThemeProvider>
  );
}

const isDesigner = process.env.EXPO_PUBLIC_RAPIDNATIVE_MODE === "designer";

function QueryProvider({ children }: { children: ReactNode }) {
  // Once, app-wide. Without it `refetchOnWindowFocus` is inert on a phone —
  // there is no window, so React Query never hears about coming back to the
  // app and the screen keeps whatever it had when you locked it.
  useEffect(() => wireQueryFocusToAppState(), []);

  if (isDesigner) {
    return (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
  }
  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={persistOptions}
    >
      {children}
    </PersistQueryClientProvider>
  );
}
// Before anything can be tapped.
guardDoublePush();

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <QueryProvider>
            {/* Inside QueryProvider, because the queue invalidates album and
                usage queries as files land — and above the navigator, so an
                upload started on one screen is not owned by it. */}
            <UploadProvider>
              <RootLayoutNav />
              {/* Over every screen: "Saved", "Copied", "Couldn't set the cover". */}
              <ToastHost />
              {/* "Discard your changes?", from whichever form or sheet asks. */}
              <DiscardHost />
            </UploadProvider>
          </QueryProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
