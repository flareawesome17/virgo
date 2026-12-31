import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PublicAlbumController } from './albums/share/album-share.controller';
import { PublicDownloadsController } from './albums/share/public-downloads.controller';
import { IS_PUBLIC_KEY } from './auth/public.decorator';
import { DownloadWorkerModule } from './download-worker.module';
import { DownloadDutyService } from './storage/download-duty.service';
import { StorageController } from './storage/storage.controller';
import { UploadsController } from './storage/uploads.controller';
import { ZipCacheService } from './storage/zip-cache.service';
import { ZipTicketController } from './storage/zip-ticket.controller';

// archiver ships as ESM, which this jest setup does not transform.
jest.mock('archiver', () => ({ ZipArchive: class {} }));

/** Every GET address a controller answers, with its parameters filled in. */
function addresses(controller: Type): string[] {
  const base = Reflect.getMetadata('path', controller) as string;
  return handlers(controller)
    .filter((handler) => Reflect.getMetadata('method', handler) === 0)
    .map((handler) => `/${base}/${Reflect.getMetadata('path', handler) as string}`)
    .map((path) => path.replace(/:\w+/g, 'x1y2').replace(/\/$/, ''));
}

function handlers(controller: Type): object[] {
  const proto = controller.prototype as Record<string, object>;
  return Object.getOwnPropertyNames(proto)
    .filter((name) => name !== 'constructor')
    .map((name) => proto[name])
    .filter((value) => typeof value === 'function' && Reflect.hasMetadata('path', value));
}

describe('a download worker', () => {
  it('has everything its routes need, and is on duty', async () => {
    const worker = await Test.createTestingModule({ imports: [DownloadWorkerModule] }).compile();
    expect(worker.get(PublicDownloadsController)).toBeDefined();
    expect(worker.get(ZipTicketController)).toBeDefined();
    expect(worker.get(ZipCacheService).enabled).toBe(true);
    expect(worker.get(DownloadDutyService).worker).toBe(true);
    await worker.close();
  });

  it('serves public routes alone', () => {
    const controllers = Reflect.getMetadata('controllers', DownloadWorkerModule) as Type[];
    const served = controllers.flatMap(handlers);
    expect(served.length).toBeGreaterThan(5);
    const locked = served.filter((handler) => Reflect.getMetadata(IS_PUBLIC_KEY, handler) !== true);
    expect(locked.map((handler) => (handler as { name: string }).name)).toEqual([]);
  });
});

/** deployment/downloads/nginx.conf decides by address who gets a request. */
describe('the load balancer', () => {
  const config = readFileSync(
    join(__dirname, '../../deployment/downloads/nginx.conf'),
    'utf8',
  );
  const downloads = [...config.matchAll(/location ~ "([^"]+)" \{\s*proxy_pass http:\/\/virgo_downloads;/g)].map(
    ([, pattern]) => new RegExp(pattern),
  );
  const isDownload = (path: string) => downloads.some((pattern) => pattern.test(path));

  it('sends the workers every address they answer', () => {
    const paths = [PublicDownloadsController, ZipTicketController].flatMap(addresses);
    expect(paths).toHaveLength(6);
    expect(paths.filter((path) => !isDownload(path))).toEqual([]);
  });

  it('sends them nothing that only the API answers', () => {
    const paths = [PublicAlbumController, StorageController, UploadsController].flatMap(addresses);
    expect(paths.length).toBeGreaterThan(2);
    expect(paths.filter(isDownload)).toEqual([]);
  });
});
