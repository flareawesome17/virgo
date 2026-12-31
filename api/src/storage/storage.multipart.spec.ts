import { BadRequestException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectsCommand,
  HeadObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { QuotaService } from '../quota/quota.service';
import type { WorkspaceActivityService } from '../workspaces/workspace-activity.service';
import {
  CompleteMultipartDto,
  PartUrlDto,
  StartMultipartDto,
} from './dto/storage.dto';
import type { MediaLinkService } from './media-link.service';
import {
  MAX_VIDEO_BYTES,
  MULTIPART_MAX_BYTES,
  MULTIPART_MAX_PART_BYTES,
  MULTIPART_PART_BYTES,
  StorageConfig,
  multipartPartBytes,
} from './storage.config';
import { StorageService } from './storage.service';

/**
 * Multipart upload (docs/LARGE_UPLOADS.md), with the real StorageService and the
 * real presigner. Only B2's network calls are faked, so what is asserted is what
 * a client would actually be handed: URLs that name the right bucket, key,
 * upload and part, and refusals that happen before anything is signed.
 */
const ME = 'user-1';
const THEM = 'user-2';
const MB = 1024 * 1024;
const GB = 1024 * MB;

function setup() {
  const values: Record<string, string> = {
    B2_BUCKET_NAME: 'virgo-public',
    B2_MEDIA_BUCKET_NAME: 'virgo-media',
    B2_ENDPOINT: 's3.us-east-005.backblazeb2.com',
    B2_REGION: 'us-east-005',
    B2_KEY_ID: 'test-key-id',
    B2_APPLICATION_KEY: 'test-application-key',
    CDN_BASE_URL: 'https://cdn.virgo.test',
  };
  const config = new StorageConfig({
    get: (key: string, fallback?: string) => values[key] ?? fallback,
  } as unknown as ConfigService);
  const quota = {
    assertCanStore: jest.fn(async () => undefined),
    accessForAlbum: jest.fn(async () => 'owner'),
    albumOwner: jest.fn(async () => null),
    reserveUpload: jest.fn(async () => undefined),
    releaseUpload: jest.fn(async () => undefined),
    renewMultipartReservation: jest.fn(
      async (): Promise<{
        uploadId: string | null;
        partCount: number | null;
        sizeBytes?: number | null;
      } | null> => null,
    ),
    isRecorded: jest.fn(async () => true),
  };
  const storage = new StorageService(
    config,
    quota as unknown as QuotaService,
    {} as unknown as MediaLinkService,
    {} as unknown as WorkspaceActivityService,
  );
  return { storage, quota };
}

describe('multipart upload', () => {
  let sent: unknown[];
  let respond: (command: unknown) => unknown;

  beforeEach(() => {
    sent = [];
    respond = () => ({});
    jest.spyOn(S3Client.prototype, 'send').mockImplementation((async (command: unknown) => {
      sent.push(command);
      return respond(command);
    }) as never);
  });

  afterEach(() => jest.restoreAllMocks());

  const input = (over: Record<string, unknown> = {}) => ({
    contentType: 'video/mp4',
    scope: 'albums' as const,
    contentLength: 4 * GB,
    ...over,
  });

  describe('start', () => {
    it('opens an upload in the media bucket and splits the file into 16 MB parts', async () => {
      respond = (c) => (c instanceof CreateMultipartUploadCommand ? { UploadId: 'up-1' } : {});
      const { storage, quota } = setup();

      const start = await storage.startMultipart(ME, input());

      // Counted against the storage until it is confirmed (migration 124), and
      // remembered as the upload and part count it was started with.
      expect(quota.reserveUpload).toHaveBeenCalledWith(
        expect.objectContaining({
          key: start.key,
          billedTo: ME,
          uploaderId: ME,
          sizeBytes: 4 * GB,
          uploadId: 'up-1',
          partCount: 256,
        }),
      );

      expect(start.uploadId).toBe('up-1');
      expect(start.partSize).toBe(MULTIPART_PART_BYTES);
      // 4 GiB / 16 MiB
      expect(start.partCount).toBe(256);
      expect(start.key).toMatch(new RegExp(`^users/${ME}/albums/\\d{4}/\\d{2}/[0-9a-f-]{36}\\.mp4$`));

      const create = sent[0] as CreateMultipartUploadCommand;
      expect(create.input.Bucket).toBe('virgo-media');
      expect(create.input.Key).toBe(start.key);
      expect(create.input.ContentType).toBe('video/mp4');
    });

    it('takes a film over 10 GB, the old ceiling', async () => {
      respond = () => ({ UploadId: 'up-1' });
      const { storage } = setup();
      const start = await storage.startMultipart(ME, input({ contentLength: 12 * GB }));
      expect(start.partSize).toBe(MULTIPART_PART_BYTES);
      expect(start.partCount).toBe(768);
    });

    it('sends a film past 12.5 GB in larger parts, never more than 800 of them', async () => {
      respond = () => ({ UploadId: 'up-1' });
      const { storage } = setup();
      const thirty = await storage.startMultipart(ME, input({ contentLength: 30 * GB }));
      // 30 GiB / 800 = 38.4 MiB, rounded up to whole megabytes.
      expect(thirty.partSize).toBe(39 * MB);
      expect(thirty.partCount).toBe(Math.ceil((30 * GB) / (39 * MB)));
      expect(thirty.partCount).toBeLessThanOrEqual(800);

      const fifty = await storage.startMultipart(ME, input({ contentLength: MAX_VIDEO_BYTES }));
      expect(fifty.partSize).toBe(64 * MB);
      expect(fifty.partCount).toBe(800);
    });

    it('rounds the last, shorter part up', async () => {
      respond = () => ({ UploadId: 'up-1' });
      const { storage } = setup();
      const start = await storage.startMultipart(ME, input({ contentLength: 17 * MB }));
      expect(start.partCount).toBe(2);
    });

    it('refuses what a single PUT would, before touching storage', async () => {
      const { storage, quota } = setup();

      await expect(storage.startMultipart(ME, input({ contentType: 'text/html' }))).rejects.toThrow(
        'Unsupported content type',
      );
      await expect(
        storage.startMultipart(ME, input({ contentLength: MAX_VIDEO_BYTES + 1 })),
      ).rejects.toThrow('Videos can be up to 50 GB, and other files up to 10 GB');
      // Only films get the higher ceiling.
      await expect(
        storage.startMultipart(
          ME,
          input({ contentType: 'image/tiff', contentLength: MULTIPART_MAX_BYTES + 1 }),
        ),
      ).rejects.toThrow('That file is too large');
      await expect(storage.startMultipart(ME, input({ contentLength: 0 }))).rejects.toThrow(
        'File size must be between',
      );
      expect(sent).toHaveLength(0);
      expect(quota.assertCanStore).not.toHaveBeenCalled();
    });

    it.each(['avatars', 'covers'] as const)('never sends a %s in parts', async (scope) => {
      const { storage } = setup();
      await expect(
        storage.startMultipart(ME, input({ scope, contentType: 'image/jpeg', contentLength: 200 * MB })),
      ).rejects.toThrow('A profile photo is not sent in parts.');
      expect(sent).toHaveLength(0);
    });

    it('checks the owner has room for the whole file before opening anything', async () => {
      const { storage, quota } = setup();
      quota.assertCanStore.mockRejectedValueOnce(new Error('Storage full'));
      await expect(storage.startMultipart(ME, input())).rejects.toThrow('Storage full');
      expect(quota.assertCanStore).toHaveBeenCalledWith(ME, 4 * GB);
      expect(sent).toHaveLength(0);
    });

    it("bills a collaborator's upload to the album owner, and refuses without upload access", async () => {
      respond = () => ({ UploadId: 'up-1' });
      const { storage, quota } = setup();
      quota.accessForAlbum.mockResolvedValue('view' as never);
      await expect(storage.startMultipart(ME, input({ albumId: 'a1' }))).rejects.toThrow(
        'You cannot add media to that album',
      );

      quota.accessForAlbum.mockResolvedValue('upload' as never);
      quota.albumOwner.mockResolvedValue(THEM as never);
      await storage.startMultipart(ME, input({ albumId: 'a1' }));
      expect(quota.assertCanStore).toHaveBeenCalledWith(THEM, 4 * GB, 'album-owner');
    });

    it('says storage is unreachable when B2 gives no upload id', async () => {
      respond = () => ({});
      const { storage } = setup();
      await expect(storage.startMultipart(ME, input())).rejects.toThrow('Could not reach storage');
    });
  });

  describe('part urls', () => {
    const key = `users/${ME}/albums/2026/10/abc.mp4`;

    it('signs one part against the right bucket, key, upload and number', async () => {
      const { storage } = setup();
      const ticket = await storage.createPartUrl(ME, {
        key,
        uploadId: 'up-1',
        partNumber: 7,
        contentLength: MULTIPART_PART_BYTES,
      });

      const url = new URL(ticket.uploadUrl);
      expect(url.hostname.split('.')[0]).toBe('virgo-media');
      expect(url.pathname).toBe(`/${key}`);
      expect(url.searchParams.get('uploadId')).toBe('up-1');
      expect(url.searchParams.get('partNumber')).toBe('7');
      expect(url.searchParams.get('X-Amz-Signature')).toBeTruthy();
      expect(ticket.requiredHeaders['Content-Length']).toBe(String(MULTIPART_PART_BYTES));
    });

    it('holds parts to the upload the key was started as, and to its part count', async () => {
      const { storage, quota } = setup();
      quota.renewMultipartReservation.mockResolvedValue({ uploadId: 'up-1', partCount: 3 });
      const base = { key, contentLength: MB };

      await expect(
        storage.createPartUrl(ME, { ...base, uploadId: 'up-1', partNumber: 3 }),
      ).resolves.toBeDefined();
      // Declared as three parts: a fourth is the 160 GB-for-free trick.
      await expect(
        storage.createPartUrl(ME, { ...base, uploadId: 'up-1', partNumber: 4 }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        storage.createPartUrl(ME, { ...base, uploadId: 'someone-else', partNumber: 1 }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(quota.renewMultipartReservation).toHaveBeenCalledWith(ME, key, expect.any(Number));
    });

    it('holds a part to the part size its upload was started with', async () => {
      const { storage, quota } = setup();
      const base = { key, uploadId: 'up-1', partNumber: 1 };

      quota.renewMultipartReservation.mockResolvedValue({ uploadId: 'up-1', partCount: 256, sizeBytes: 4 * GB });
      await expect(
        storage.createPartUrl(ME, { ...base, contentLength: MULTIPART_PART_BYTES }),
      ).resolves.toBeDefined();
      await expect(
        storage.createPartUrl(ME, { ...base, contentLength: MULTIPART_PART_BYTES + 1 }),
      ).rejects.toThrow('Invalid part size');

      quota.renewMultipartReservation.mockResolvedValue({ uploadId: 'up-1', partCount: 800, sizeBytes: 50 * GB });
      await expect(
        storage.createPartUrl(ME, { ...base, contentLength: 64 * MB }),
      ).resolves.toBeDefined();
    });

    it("will not sign into another account's prefix or a traversal", async () => {
      const { storage } = setup();
      const base = { uploadId: 'up-1', partNumber: 1, contentLength: MB };
      await expect(
        storage.createPartUrl(ME, { ...base, key: `users/${THEM}/albums/2026/10/x.mp4` }),
      ).rejects.toThrow('You do not have access to that object');
      await expect(
        storage.createPartUrl(ME, { ...base, key: `users/${ME}/../${THEM}/x.mp4` }),
      ).rejects.toThrow('Invalid object key');
    });

    it.each([0, -1, 10_001, 1.5])('refuses part number %s', async (partNumber) => {
      const { storage } = setup();
      await expect(
        storage.createPartUrl(ME, { key, uploadId: 'up-1', partNumber, contentLength: MB }),
      ).rejects.toThrow('Invalid part number');
    });

    it.each([0, MULTIPART_MAX_PART_BYTES + 1])('refuses a part of %s bytes', async (contentLength) => {
      const { storage } = setup();
      await expect(
        storage.createPartUrl(ME, { key, uploadId: 'up-1', partNumber: 1, contentLength }),
      ).rejects.toThrow('Invalid part size');
    });
  });

  describe('complete', () => {
    const key = `users/${ME}/albums/2026/10/abc.mp4`;
    const parts = [
      { partNumber: 2, etag: '"b"' },
      { partNumber: 1, etag: '"a"' },
    ];

    function b2(size: number) {
      respond = (c) => (c instanceof HeadObjectCommand ? { ContentLength: size } : {});
    }

    it('assembles the parts in order and reports the size B2 actually holds', async () => {
      b2(20 * MB);
      const { storage, quota } = setup();

      const done = await storage.completeMultipart(ME, { key, uploadId: 'up-1', parts });

      expect(done).toEqual({ key, size: 20 * MB });
      const complete = sent.find(
        (c) => c instanceof CompleteMultipartUploadCommand,
      ) as CompleteMultipartUploadCommand;
      expect(complete.input.UploadId).toBe('up-1');
      expect(complete.input.MultipartUpload?.Parts).toEqual([
        { PartNumber: 1, ETag: '"a"' },
        { PartNumber: 2, ETag: '"b"' },
      ]);
      // Its reservation is the same file, so it is left out of the sum.
      expect(quota.assertCanStore).toHaveBeenCalledWith(ME, 20 * MB, 'yours', key);
    });

    it.each([
      ['no parts', []],
      ['a gap', [{ partNumber: 1, etag: 'a' }, { partNumber: 3, etag: 'c' }]],
      ['not starting at 1', [{ partNumber: 2, etag: 'b' }]],
      ['a repeated number', [{ partNumber: 1, etag: 'a' }, { partNumber: 1, etag: 'b' }]],
    ])('refuses %s without calling B2', async (_name, bad) => {
      const { storage } = setup();
      await expect(
        storage.completeMultipart(ME, { key, uploadId: 'up-1', parts: bad }),
      ).rejects.toThrow('The parts are incomplete');
      expect(sent).toHaveLength(0);
    });

    it('deletes an object that turns out bigger than the ceiling, and bills nothing', async () => {
      b2(MAX_VIDEO_BYTES + 1);
      const { storage, quota } = setup();

      await expect(
        storage.completeMultipart(ME, { key, uploadId: 'up-1', parts }),
      ).rejects.toThrow('That file is too large');

      const removed = sent.find((c) => c instanceof DeleteObjectsCommand) as DeleteObjectsCommand;
      expect(removed.input.Delete?.Objects).toEqual([{ Key: key }]);
      expect(quota.assertCanStore).not.toHaveBeenCalled();
    });

    it('holds an assembled file to its own type\'s ceiling, read from the key', async () => {
      b2(MULTIPART_MAX_BYTES + 1);
      const { storage } = setup();
      // A film of 10 GB and a byte is fine…
      await expect(
        storage.completeMultipart(ME, { key, uploadId: 'up-1', parts }),
      ).resolves.toEqual({ key, size: MULTIPART_MAX_BYTES + 1 });
      // …a TIFF of the same size is not.
      const tiff = `users/${ME}/albums/2026/10/abc.tif`;
      await expect(
        storage.completeMultipart(ME, { key: tiff, uploadId: 'up-1', parts }),
      ).rejects.toThrow('That file is too large');
    });

    it('deletes an object the owner has no room for, rather than leave it unbilled', async () => {
      b2(5 * GB);
      const { storage, quota } = setup();
      quota.assertCanStore.mockRejectedValueOnce(new Error('Storage full'));

      await expect(
        storage.completeMultipart(ME, { key, uploadId: 'up-1', parts }),
      ).rejects.toThrow('Storage full');
      expect(sent.some((c) => c instanceof DeleteObjectsCommand)).toBe(true);
    });

    it('answers the same when it is asked again after the file was assembled', async () => {
      respond = (c) => {
        if (c instanceof CompleteMultipartUploadCommand) {
          throw Object.assign(new Error('NoSuchUpload'), { $metadata: { httpStatusCode: 404 } });
        }
        return c instanceof HeadObjectCommand ? { ContentLength: 20 * MB } : {};
      };
      const { storage, quota } = setup();
      const again = () => storage.completeMultipart(ME, { key, uploadId: 'up-1', parts });

      quota.isRecorded.mockResolvedValueOnce(false);
      await expect(again()).resolves.toEqual({ key, size: 20 * MB });
      expect(quota.assertCanStore).toHaveBeenCalledTimes(1);

      // Confirmed meanwhile, so it is in the storage used. Held to what is
      // left of it, the file would be refused and deleted.
      quota.assertCanStore.mockRejectedValue(new Error('Storage full'));
      await expect(again()).resolves.toEqual({ key, size: 20 * MB });
      expect(sent.some((c) => c instanceof DeleteObjectsCommand)).toBe(false);
    });

    it('turns a B2 rejection of the parts into a retryable 400, not a 500', async () => {
      respond = (c) => {
        const status = c instanceof CompleteMultipartUploadCommand ? 400 : 404;
        throw Object.assign(new Error('InvalidPart'), { $metadata: { httpStatusCode: status } });
      };
      const { storage } = setup();
      await expect(
        storage.completeMultipart(ME, { key, uploadId: 'up-1', parts }),
      ).rejects.toThrow('The upload could not be assembled');
    });

    it("refuses another account's key", async () => {
      const { storage } = setup();
      await expect(
        storage.completeMultipart(ME, {
          key: `users/${THEM}/albums/2026/10/x.mp4`,
          uploadId: 'up-1',
          parts,
        }),
      ).rejects.toThrow('You do not have access to that object');
      expect(sent).toHaveLength(0);
    });
  });

  describe('abort', () => {
    const key = `users/${ME}/albums/2026/10/abc.mp4`;

    it('releases the parts', async () => {
      const { storage } = setup();
      await storage.abortMultipart(ME, { key, uploadId: 'up-1' });
      const abort = sent[0] as AbortMultipartUploadCommand;
      expect(abort).toBeInstanceOf(AbortMultipartUploadCommand);
      expect(abort.input).toMatchObject({ Bucket: 'virgo-media', Key: key, UploadId: 'up-1' });
    });

    it('counts an upload that is already gone as aborted', async () => {
      respond = () => {
        throw Object.assign(new Error('NoSuchUpload'), { $metadata: { httpStatusCode: 404 } });
      };
      const { storage } = setup();
      await expect(storage.abortMultipart(ME, { key, uploadId: 'up-1' })).resolves.toBeUndefined();
    });

    it("refuses another account's key", async () => {
      const { storage } = setup();
      await expect(
        storage.abortMultipart(ME, { key: `users/${THEM}/albums/2026/10/x.mp4`, uploadId: 'u' }),
      ).rejects.toThrow('You do not have access to that object');
      expect(sent).toHaveLength(0);
    });
  });

  describe('request validation', () => {
    const errors = async (cls: new () => object, body: object) =>
      (await validate(plainToInstance(cls, body) as object)).map((e) => e.property);

    it('accepts a 4 GB start and refuses one over the ceiling', async () => {
      const ok = { contentType: 'video/mp4', scope: 'albums', contentLength: 4 * GB };
      expect(await errors(StartMultipartDto, ok)).toEqual([]);
      expect(
        await errors(StartMultipartDto, { ...ok, contentLength: MAX_VIDEO_BYTES + 1 }),
      ).toEqual(['contentLength']);
      expect(await errors(StartMultipartDto, { ...ok, contentLength: 20 * GB })).toEqual([]);
    });

    it('holds a part to the largest part size and a number to 1..10000', async () => {
      expect(MULTIPART_MAX_PART_BYTES).toBe(multipartPartBytes(MAX_VIDEO_BYTES));
      const ok = { key: 'k', uploadId: 'u', partNumber: 1, contentLength: MULTIPART_MAX_PART_BYTES };
      expect(await errors(PartUrlDto, ok)).toEqual([]);
      expect(await errors(PartUrlDto, { ...ok, contentLength: MULTIPART_MAX_PART_BYTES + 1 })).toEqual([
        'contentLength',
      ]);
      expect(await errors(PartUrlDto, { ...ok, partNumber: 10_001 })).toEqual(['partNumber']);
    });

    it('validates every part inside a complete request', async () => {
      const ok = { key: 'k', uploadId: 'u', parts: [{ partNumber: 1, etag: '"a"' }] };
      expect(await errors(CompleteMultipartDto, ok)).toEqual([]);
      expect(
        await errors(CompleteMultipartDto, { ...ok, parts: [{ partNumber: 0, etag: '' }, { etag: 5 }] }),
      ).toEqual(['parts']);
    });
  });
});
