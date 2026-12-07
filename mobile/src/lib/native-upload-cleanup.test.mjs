// Run: node --experimental-strip-types --test src/lib/native-upload-cleanup.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  iosPartsDirectory,
  ORPHANED_PART_AGE_MS,
  orphanedParts,
  partFileName,
} from './native-upload-cleanup.ts';

const NOW = 10_000_000_000;
const OLD = NOW - ORPHANED_PART_AGE_MS;
const FRESH = NOW - 1000;

describe('iosPartsDirectory', () => {
  it('is Application Support next to Documents, as the module puts it', () => {
    assert.equal(
      iosPartsDirectory('file:///var/mobile/Containers/Data/Application/AB-12/Documents/'),
      'file:///var/mobile/Containers/Data/Application/AB-12/Library/Application%20Support/VirgoUploads/parts/',
    );
    assert.equal(
      iosPartsDirectory('file:///var/mobile/Containers/Data/Application/AB-12/Documents'),
      'file:///var/mobile/Containers/Data/Application/AB-12/Library/Application%20Support/VirgoUploads/parts/',
    );
  });

  it('guesses nothing from a folder of another shape', () => {
    assert.equal(iosPartsDirectory(null), null);
    assert.equal(iosPartsDirectory(''), null);
    // Expo Go keeps each project's documents in a folder of its own.
    assert.equal(iosPartsDirectory('file:///var/x/Documents/ExponentExperienceData/abc/'), null);
    assert.equal(iosPartsDirectory('/var/x/Documents/'), null);
  });
});

describe('partFileName', () => {
  it('names a part as VirgoUploadSession.swift does', () => {
    assert.equal(partFileName('1733600000000-k3j9x2a#3'), '1733600000000_k3j9x2a_3.part');
    assert.equal(partFileName('1733600000000-k3j9x2a'), '1733600000000_k3j9x2a.part');
  });
});

describe('orphanedParts', () => {
  const held = ['111-aaa#1', '111-aaa#2'];

  it('leaves the parts of transfers the system still holds', () => {
    const files = [
      { name: '111_aaa_1.part', modifiedMs: OLD },
      { name: '111_aaa_2.part', modifiedMs: OLD },
    ];
    assert.deepEqual(orphanedParts(files, held, NOW), []);
  });

  it('takes an old part that no transfer holds', () => {
    const files = [
      { name: '111_aaa_1.part', modifiedMs: OLD },
      { name: '222_bbb_4.part', modifiedMs: OLD },
    ];
    assert.deepEqual(orphanedParts(files, held, NOW), ['222_bbb_4.part']);
  });

  it('leaves a part that may be being cut this moment', () => {
    assert.deepEqual(orphanedParts([{ name: '333_ccc_1.part', modifiedMs: FRESH }], held, NOW), []);
  });

  it('leaves a part whose age is unknown', () => {
    assert.deepEqual(orphanedParts([{ name: '333_ccc_1.part', modifiedMs: null }], [], NOW), []);
    assert.deepEqual(orphanedParts([{ name: '333_ccc_1.part', modifiedMs: Number.NaN }], [], NOW), []);
  });

  it('touches nothing that is not a part file', () => {
    assert.deepEqual(orphanedParts([{ name: 'results.json', modifiedMs: OLD }], [], NOW), []);
  });

  it('takes every old part once the system holds nothing', () => {
    const files = [
      { name: '111_aaa_1.part', modifiedMs: OLD },
      { name: '111_aaa_2.part', modifiedMs: OLD - 1 },
    ];
    assert.deepEqual(orphanedParts(files, [], NOW), ['111_aaa_1.part', '111_aaa_2.part']);
  });
});
