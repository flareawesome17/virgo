#!/usr/bin/env node
/**
 * Fails unless every updater signature was made by the key whose public half
 * the app ships with (`plugins.updater.pubkey` in tauri.conf.json).
 *
 *   node scripts/check-updater-sigs.mjs src-tauri/tauri.conf.json <file.sig>...
 *
 * The release build signs with a throwaway key so the real one never sits in
 * the environment of a build that runs third-party code; the real signatures
 * are made afterwards, in a step of their own. If that step were skipped or
 * signed the wrong files, the throwaway signatures would ship, and every
 * installed copy would download the update and refuse it. Tauri only warns
 * about a key mismatch, so this is what turns it into a failed release.
 *
 * It compares minisign key ids, which is what tells the two keys apart. It is
 * not a cryptographic verification of the signature.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * The 8-byte key id inside a Tauri-encoded minisign public key or signature,
 * as hex. Both are base64 of minisign's text file; its second line is base64
 * of a 2-byte algorithm tag, the key id, then the key or signature bytes.
 */
export function minisignKeyId(tauriEncoded) {
  const text = Buffer.from(tauriEncoded.trim(), 'base64').toString('utf8');
  const lines = text.split(/\r?\n/);
  if (!lines[0]?.startsWith('untrusted comment:') || !lines[1]) {
    throw new Error('Not a minisign key or signature.');
  }
  const raw = Buffer.from(lines[1].trim(), 'base64');
  if (raw.length < 10) throw new Error('Minisign line is too short to hold a key id.');
  return raw.subarray(2, 10).toString('hex');
}

/** The files whose signature was not made by `pubkey`, with the reason. */
export function mismatchedSignatures(pubkey, signatures) {
  const expected = minisignKeyId(pubkey);
  const bad = [];
  for (const { name, content } of signatures) {
    let actual;
    try {
      actual = minisignKeyId(content);
    } catch (error) {
      bad.push(`${name}: ${error.message}`);
      continue;
    }
    if (actual !== expected) bad.push(`${name}: signed by key ${actual}, the app trusts ${expected}`);
  }
  return bad;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [configPath, ...sigPaths] = process.argv.slice(2);
  if (!configPath || sigPaths.length === 0) {
    console.error('usage: check-updater-sigs.mjs <tauri.conf.json> <file.sig>...');
    process.exit(2);
  }
  const pubkey = JSON.parse(readFileSync(configPath, 'utf8'))?.plugins?.updater?.pubkey;
  if (!pubkey) {
    console.error(`${configPath} has no plugins.updater.pubkey.`);
    process.exit(1);
  }
  const bad = mismatchedSignatures(
    pubkey,
    sigPaths.map((name) => ({ name, content: readFileSync(name, 'utf8') })),
  );
  if (bad.length > 0) {
    for (const line of bad) console.error(`::error::${line}`);
    process.exit(1);
  }
  console.log(`${sigPaths.length} updater signature(s) made by the key the app trusts.`);
}
