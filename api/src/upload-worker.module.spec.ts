import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { Logger, type Type } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { sign } from 'jsonwebtoken';
import { AppModule } from './app.module';
import { REQUEST_GUARDS } from './common/guards/request-guards';
import { bodyValidation, configureHttp } from './config/http';
import { DatabaseService } from './database/database.service';
import { StorageController } from './storage/storage.controller';
import { StorageService } from './storage/storage.service';
import { UploadsController } from './storage/uploads.controller';
import { ZipTicketController } from './storage/zip-ticket.controller';
import { UploadWorkerModule } from './upload-worker.module';

// archiver ships as ESM, which this jest setup does not transform.
jest.mock('archiver', () => ({ ZipArchive: class {} }));

const POST = 1;

/** Every address a controller answers, with its parameters filled in. */
function addresses(controller: Type): { path: string; method: number }[] {
  const base = Reflect.getMetadata('path', controller) as string;
  const proto = controller.prototype as Record<string, object>;
  return Object.getOwnPropertyNames(proto)
    .filter((name) => name !== 'constructor')
    .map((name) => proto[name])
    .filter((value) => typeof value === 'function' && Reflect.hasMetadata('path', value))
    .map((handler) => ({
      path: `/${base}/${Reflect.getMetadata('path', handler) as string}`.replace(/:\w+/g, 'x1y2'),
      method: Reflect.getMetadata('method', handler) as number,
    }));
}

/** deployment/uploads/nginx.conf decides by address who gets a request. */
describe('the load balancer', () => {
  const config = readFileSync(join(__dirname, '../../deployment/uploads/nginx.conf'), 'utf8');
  const patterns = [
    ...config.matchAll(
      /location (?:~ "([^"]+)"|= (\S+)) \{[^}]*?proxy_pass http:\/\/virgo_uploads;/g,
    ),
  ].map(([, pattern, exact]) => new RegExp(pattern ?? `^${exact}$`));
  const isUpload = (path: string) => patterns.some((pattern) => pattern.test(path));

  it('sends the workers every address they answer', () => {
    const served = addresses(UploadsController);
    expect(served).toHaveLength(11);
    expect(served.filter(({ path }) => !isUpload(path))).toEqual([]);
    // It counts on this: nginx does not repeat a POST a worker had taken.
    expect(served.filter(({ method }) => method !== POST)).toEqual([]);
  });

  it('asks the API again about anything but a saved edit', () => {
    const again = [...config.matchAll(/location ([^{]+) \{[^}]*error_page 502 = @api_answers;/g)];
    expect(again).toHaveLength(1);
    expect(again[0][1]).toContain('confirm');
    expect(again[0][1]).not.toContain('replace');
  });

  it('sends them nothing that only the API answers', () => {
    const others = [StorageController, ZipTicketController].flatMap(addresses);
    expect(others.length).toBeGreaterThan(8);
    expect(others.filter(({ path }) => isUpload(path))).toEqual([]);
  });
});

/** The worker answers signed-in people, so it has to refuse whoever the API would. */
describe('an upload worker', () => {
  const ME = '11111111-1111-4111-8111-111111111111';
  const KEY = `users/${ME}/albums/2026/12/44444444-4444-4444-8444-444444444444.jpg`;
  const SITE = 'https://web.virgo.test';
  const before = process.env.CORS_ORIGINS;
  let verified = true;
  const db = {
    ping: jest.fn(async () => true),
    query: jest.fn(async () => []),
    queryOne: jest.fn(async (sql: string) =>
      sql.includes('email_verified') ? { verified } : null,
    ),
  };
  let app: NestExpressApplication;
  let url: string;
  let secret: string;
  let stat: jest.SpyInstance;

  beforeAll(async () => {
    process.env.CORS_ORIGINS = SITE;
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const worker = await Test.createTestingModule({ imports: [UploadWorkerModule] })
      .overrideProvider(DatabaseService)
      .useValue(db)
      .compile();
    app = worker.createNestApplication<NestExpressApplication>();
    secret = app.get(ConfigService).getOrThrow<string>('JWT_ACCESS_SECRET');
    configureHttp(app, app.get(ConfigService), new Logger());
    app.useGlobalPipes(bodyValidation());
    stat = jest
      .spyOn(app.get(StorageService), 'statObject')
      .mockResolvedValue({ exists: true, size: 5, contentType: 'image/jpeg' });
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await app?.close();
    if (before === undefined) delete process.env.CORS_ORIGINS;
    else process.env.CORS_ORIGINS = before;
    jest.restoreAllMocks();
  });
  beforeEach(() => stat.mockClear());

  const confirm = (token?: string, body: object = { key: KEY }) =>
    fetch(`${url}/storage/confirm`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
  const inAMinute = () => Math.floor(Date.now() / 1000) + 60;
  const token = (claims: object = {}, key = secret) =>
    sign({ sub: ME, email: 'me@virgo.test', exp: inAMinute(), ...claims }, key);

  it('records an upload for whoever is signed in', async () => {
    const answer = await confirm(token());
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ exists: true, size: 5, contentType: 'image/jpeg' });
    expect(stat.mock.calls[0].slice(0, 2)).toEqual([ME, KEY]);
  });

  it.each([
    ['nobody', () => undefined],
    ['a token signed with another secret', () => token({}, `${secret}x`)],
    ['a console token', () => token({ aud: 'virgo-console' })],
    ['a token that ran out', () => token({ exp: 2 })],
  ])('refuses %s', async (_who, make) => {
    expect((await confirm(make())).status).toBe(401);
    expect(stat).not.toHaveBeenCalled();
  });

  it('refuses an account whose email is not confirmed', async () => {
    verified = false;
    // Another account: the answer for the first is remembered for a minute.
    const answer = await confirm(token({ sub: '22222222-2222-4222-8222-222222222222' }));
    verified = true;
    expect(answer.status).toBe(403);
    expect(stat).not.toHaveBeenCalled();
  });

  it('refuses a field it does not know', async () => {
    expect((await confirm(token(), { key: KEY, user_id: 'someone-else' })).status).toBe(400);
    expect(stat).not.toHaveBeenCalled();
  });

  it('answers what a browser asks first, for our own sites alone', async () => {
    const ask = async (origin: string) =>
      (
        await fetch(`${url}/storage/confirm`, {
          method: 'OPTIONS',
          headers: { origin, 'access-control-request-method': 'POST' },
        })
      ).headers.get('access-control-allow-origin');
    expect(await ask(SITE)).toBe(SITE);
    expect(await ask('https://elsewhere.test')).toBeNull();
  });

  it('has nothing of the rest of the API', async () => {
    const wipe = await fetch(`${url}/storage/wipe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token()}` },
      body: JSON.stringify({ confirm: 'DELETE' }),
    });
    expect(wipe.status).toBe(404);
    expect((await fetch(`${url}/health`)).status).toBe(200);
  });

  it('lets requests in by the same guards as the API, in the same order', () => {
    const guardsOf = (module: Type) =>
      (Reflect.getMetadata('providers', module) as { provide?: unknown }[]).filter(
        (provider) => provider.provide === APP_GUARD,
      );
    expect(guardsOf(UploadWorkerModule)).toEqual(REQUEST_GUARDS);
    expect(guardsOf(AppModule)).toEqual(REQUEST_GUARDS);
  });
});
