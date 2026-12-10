/**
 * Camera Matching's fits (photo-edit/camera-match.ts) as the desktop app keeps
 * them, for the editor to draw with. Fitting them is the Library's
 * (components/library/camera-fitting.ts).
 */
import { useQuery } from '@tanstack/react-query';
import type { CameraFit } from '@/lib/photo-edit/camera-match';
import { IS_DESKTOP } from '@/lib/desktop';

export interface FitCamera {
  name: string;
  raws: number;
  sample: number[];
}

export interface CameraFits {
  fits: CameraFit[];
  cameras: FitCamera[];
}

export const cameraFitsKey = ['library', 'camera-fits'] as const;

export async function loadCameraFits(): Promise<CameraFits> {
  const response = await fetch('/desktop-library/camera-fits', { headers: { 'X-Virgo-Library': '1' }, cache: 'no-store' });
  if (!response.ok) throw new Error('The camera fits couldn’t be read.');
  return (await response.json()) as CameraFits;
}

/** The fits, on the desktop app; nothing anywhere else. */
export function useCameraFits(): CameraFit[] {
  const query = useQuery({ queryKey: cameraFitsKey, queryFn: loadCameraFits, enabled: IS_DESKTOP, staleTime: 5 * 60_000, retry: false });
  return query.data?.fits ?? [];
}
