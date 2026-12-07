/**
 * Checks a Node download against the SHASUMS256.txt that nodejs.org publishes
 * beside every release.
 *
 * The cross-built Intel Mac app ships a Node binary fetched at build time, and
 * that binary is then code-signed as ours. Without a check, whatever answered
 * the download would be signed and shipped. Kept apart from stage-web.mjs,
 * which does its work the moment it is imported, so the check can be tested.
 */
import { createHash } from 'node:crypto';

/**
 * The SHA-256 that `shasums` lists for `fileName`, lower-case hex.
 *
 * Each line is `<64 hex>  <file name>`. Throws when the file is not listed
 * exactly once, so a missing entry can never read as "nothing to check".
 */
export function expectedSha256(shasums, fileName) {
  const found = [];
  for (const line of shasums.split(/\r?\n/)) {
    const match = /^([0-9a-fA-F]{64})\s+\*?(\S+)$/.exec(line.trim());
    if (match && match[2] === fileName) found.push(match[1].toLowerCase());
  }
  if (found.length !== 1) {
    throw new Error(
      found.length === 0
        ? `SHASUMS256.txt has no entry for ${fileName}.`
        : `SHASUMS256.txt lists ${fileName} more than once.`,
    );
  }
  return found[0];
}

/** Throws unless `bytes` hash to `expected`. */
export function assertSha256(bytes, expected, label) {
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== expected.toLowerCase()) {
    throw new Error(
      `${label} does not match its published checksum (expected ${expected}, got ${actual}). ` +
        'Refusing to stage it.',
    );
  }
}
