import { Stack } from 'expo-router';

/** The Photo editor tab's own screens: one photo (board 224) and the editor. */
export default function PhoneEditorLayout() {
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#0E0D0C' } }}>
      <Stack.Screen name="view" options={{ animation: 'fade' }} />
      <Stack.Screen name="shoot" options={{ animation: 'fade' }} />
      <Stack.Screen name="edit" options={{ animation: 'fade', gestureEnabled: false }} />
    </Stack>
  );
}
