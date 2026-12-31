const KB = 1024;
const MB = 1024 ** 2;
const GB = 1024 ** 3;
const TB = 1024 ** 4;

/**
 * A size, everywhere on the phone: "1.5 TB", "15 GB", "860 MB", "1.2 MB".
 *
 * There were two. The plan page had terabytes and the rest did not, so one
 * limit was "1500.0 GB" on You and "1.5 TB" on the plan, and a round one was
 * "15.0 GB". (`formatBytes` in the API client stays as it is: web shares it.)
 *
 * Pure, so `size-text.test.mjs` can run it in plain node.
 */
export function sizeText(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  // Rounded before the unit is chosen: 1,023.97 GB is "1 TB", not "1024 GB".
  const short = (n: number) => Number(n.toFixed(1));
  if (short(bytes / GB) >= 1024) return `${short(bytes / TB)} TB`;
  if (Math.round(bytes / MB) >= 1024) return `${short(bytes / GB)} GB`;
  if (Math.round(bytes / KB) >= 1024) {
    const mb = short(bytes / MB);
    return `${mb < 10 ? mb : Math.round(bytes / MB)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / KB))} KB`;
}
