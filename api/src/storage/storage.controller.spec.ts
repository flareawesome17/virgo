import { ConflictException } from '@nestjs/common';
import { WipeStorageDto } from './dto/storage.dto';
import { StorageController } from './storage.controller';
import type { StorageService } from './storage.service';

const ME = '11111111-1111-4111-8111-111111111111';
const COVER = `users/${ME}/covers/2026/09/22222222-2222-4222-8222-222222222222.jpg`;

function controllerOver({
  coverInUse = null,
}: {
  /** The object users.cover_url names, as StorageService works it out. */
  coverInUse?: string | null;
} = {}) {
  const storage = {
    deleteObject: jest.fn(async () => undefined),
    deleteMany: jest.fn(async (_id: string, keys: string[]) => ({
      deleted: keys.length,
      failed: 0,
    })),
    coverKeyOf: jest.fn(async () => coverInUse),
    wipeAll: jest.fn(async () => ({ deleted: 3, failed: 0, freedBytes: 9_000 })),
  };
  return { controller: new StorageController(storage as unknown as StorageService), storage };
}

describe('StorageController.wipe', () => {
  it('wipes everything, cover included', async () => {
    // The cover goes with the rest inside wipeAll, so account deletion gets
    // the same treatment as this route.
    const { controller, storage } = controllerOver();

    await expect(
      controller.wipe(ME, Object.assign(new WipeStorageDto(), { confirm: 'DELETE' })),
    ).resolves.toEqual({ deleted: 3, failed: 0, freedBytes: 9_000 });
    expect(storage.wipeAll).toHaveBeenCalledWith(ME);
  });
});

/**
 * Deleting the photo the profile is using as its cover.
 *
 * The app deletes a cover it has just uploaded when the save is refused, and
 * a save whose answer was lost looks refused while having landed. Deleting
 * then would leave the profile pointing at an object that is gone.
 */
describe('StorageController.remove and removeMany', () => {
  const OTHER = `users/${ME}/albums/2026/09/55555555-5555-4555-8555-555555555555.jpg`;
  const inUse = expect.objectContaining({
    response: expect.objectContaining({ statusCode: 409, code: 'COVER_IN_USE' }),
  });

  it('refuses to delete the cover in use, and says why', async () => {
    const { controller, storage } = controllerOver({ coverInUse: COVER });

    const deleting = controller.remove(ME, { key: COVER });
    await expect(deleting).rejects.toBeInstanceOf(ConflictException);
    await expect(deleting).rejects.toEqual(inUse);
    expect(storage.deleteObject).not.toHaveBeenCalled();
  });

  it('refuses a whole selection that holds it', async () => {
    const { controller, storage } = controllerOver({ coverInUse: COVER });

    await expect(controller.removeMany(ME, { keys: [OTHER, COVER] })).rejects.toEqual(inUse);
    expect(storage.deleteMany).not.toHaveBeenCalled();
  });

  it('deletes anything else, including a cover that is no longer the one in use', async () => {
    const replaced = `users/${ME}/covers/2026/08/66666666-6666-4666-8666-666666666666.webp`;
    const { controller, storage } = controllerOver({ coverInUse: COVER });

    await controller.remove(ME, { key: OTHER });
    await controller.remove(ME, { key: replaced });
    await expect(controller.removeMany(ME, { keys: [OTHER, replaced] })).resolves.toEqual({
      deleted: 2,
      failed: 0,
    });

    expect(storage.deleteObject).toHaveBeenNthCalledWith(1, ME, OTHER);
    expect(storage.deleteObject).toHaveBeenNthCalledWith(2, ME, replaced);
    expect(storage.deleteMany).toHaveBeenCalledWith(ME, [OTHER, replaced]);
  });

  it('deletes as before for an account with no cover', async () => {
    const { controller, storage } = controllerOver();

    await controller.remove(ME, { key: OTHER });

    expect(storage.coverKeyOf).toHaveBeenCalledWith(ME);
    expect(storage.deleteObject).toHaveBeenCalledWith(ME, OTHER);
  });
});

describe('StorageController rate limits', () => {
  const limitOf = (name: keyof StorageController) => {
    const handler = StorageController.prototype[name] as unknown as object;
    return {
      limit: Reflect.getMetadata('THROTTLER:LIMITdefault', handler),
      ttl: Reflect.getMetadata('THROTTLER:TTLdefault', handler),
    };
  };

  it('holds the destructive routes to a few', () => {
    expect(limitOf('wipe')).toEqual({ limit: 3, ttl: 3_600_000 });
    expect(limitOf('removeMany')).toEqual({ limit: 30, ttl: 60_000 });
  });
});
