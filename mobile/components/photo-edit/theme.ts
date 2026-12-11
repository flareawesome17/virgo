/**
 * The editor's colours: the photo viewer's black and its sheet, whichever
 * theme the app is in, so the photograph is judged against the same dark
 * surround every time (boards 185–192).
 */
export const EDITOR = {
  background: '#0E0D0C',
  panel: '#141210',
  sheet: '#1C1917',
  raised: '#272320',
  line: '#2B2724',
  text: '#FFFFFF',
  soft: 'rgba(255,255,255,0.78)',
  muted: 'rgba(255,255,255,0.55)',
  faint: 'rgba(255,255,255,0.3)',
  track: 'rgba(255,255,255,0.22)',
  accent: '#E79A6F',
  fill: '#A85D35',
  danger: '#F2A9A0',
} as const;

export const TRACKS = {
  temp: ['#4F7FD6', '#D9D3C4', '#E8B33E'],
  tint: ['#4FB060', '#D3CDD3', '#C84FC8'],
  hue: ['#4A62E0', '#3AB8C8', '#5ABF4A', '#E0C23A', '#E0503A', '#C44AE0', '#4A62E0'],
} as const;
