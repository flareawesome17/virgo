// Run: node --experimental-strip-types --test src/lib/upload-limits.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isTooLarge,
  MAX_FILE_BYTES,
  MAX_VIDEO_BYTES,
  maxUploadBytesFor,
  tooLargeHeading,
} from './upload-limits.ts';

const MB = 1024 * 1024;
const GB = 1024 * MB;

describe('upload limits', () => {
  it('takes the films that were refused at 500 MB', () => {
    assert.equal(isTooLarge({ mimeType: 'video/quicktime', sizeBytes: 600 * MB }), false);
    assert.equal(isTooLarge({ mimeType: 'video/mp4', sizeBytes: 1.5 * GB }), false);
    assert.equal(isTooLarge({ mimeType: 'video/mp4', sizeBytes: 12 * GB }), false);
  });

  it('holds a film to 50 GB and anything else to 10 GB', () => {
    assert.equal(maxUploadBytesFor('video/webm'), MAX_VIDEO_BYTES);
    assert.equal(maxUploadBytesFor('VIDEO/MP4'), MAX_VIDEO_BYTES);
    assert.equal(maxUploadBytesFor('image/jpeg'), MAX_FILE_BYTES);
    assert.equal(maxUploadBytesFor(''), MAX_FILE_BYTES);
    assert.equal(maxUploadBytesFor(undefined), MAX_FILE_BYTES);
    assert.equal(isTooLarge({ mimeType: 'video/mp4', sizeBytes: MAX_VIDEO_BYTES }), false);
    assert.equal(isTooLarge({ mimeType: 'video/mp4', sizeBytes: MAX_VIDEO_BYTES + 1 }), true);
    assert.equal(isTooLarge({ mimeType: 'image/tiff', sizeBytes: MAX_FILE_BYTES + 1 }), true);
  });

  it('names the limit that applied', () => {
    assert.equal(tooLargeHeading([{ mimeType: 'video/mp4' }]), 'Over the 50 GB limit for a video:');
    assert.equal(tooLargeHeading([{ mimeType: 'image/tiff' }]), 'Over the 10 GB limit:');
    assert.match(
      tooLargeHeading([{ mimeType: 'video/mp4' }, { mimeType: 'application/pdf' }]),
      /videos up to 50 GB, other files up to 10 GB/,
    );
  });
});
