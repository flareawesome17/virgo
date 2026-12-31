import { Stack } from 'expo-router';

export default function AlbumMediaLayout() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      {/* Fades in and out rather than sliding in from the side: a photo
          opened from the grid is the same photo, larger, not a new page — and
          dragged down to close, the photo leaves downwards on its own, which
          a sideways slide of the whole screen then contradicted. */}
      <Stack.Screen name="viewer" options={{ animation: 'fade' }} />
      {/* Full screen and dark like the viewer it opens from; a drag down
          would throw away a crop being dragged, so it doesn't close that way. */}
      <Stack.Screen name="edit" options={{ animation: 'fade', gestureEnabled: false }} />
      {/* A form with an X and one Save, so it rises like the others (CREATE_FORMS). */}
      <Stack.Screen
        name="retention"
        options={{ presentation: 'fullScreenModal', animation: 'slide_from_bottom' }}
      />
      <Stack.Screen name="videos" />
      <Stack.Screen name="audio" />
    </Stack>
  );
}
