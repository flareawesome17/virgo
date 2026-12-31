import { isStorageUnreachable } from './storage-outage';

const named = (name: string, message = name) => Object.assign(new Error(message), { name });
const coded = (code: string) => Object.assign(new Error(`read ${code}`), { code });
const answered = (httpStatusCode: number, name: string) =>
  Object.assign(named(name), { $metadata: { httpStatusCode } });

describe('isStorageUnreachable', () => {
  it.each([
    ['no connection in time', named('TimeoutError', 'the request socket did not establish a connection')],
    ['a read stopped for taking too long to start', named('AbortError', 'Request aborted')],
    ['a read that stalled', named('StorageStalledError')],
    ['a connection reset', coded('ECONNRESET')],
    ['a name that does not resolve', coded('ENOTFOUND')],
    ['a connection cut part way', new Error('aborted')],
    ['storage failing', answered(503, 'ServiceUnavailable')],
    ['storage asking for less', answered(429, 'SlowDown')],
  ])('is %s', (_what, error) => {
    expect(isStorageUnreachable(error)).toBe(true);
  });

  it.each([
    ['a file that is not there', answered(404, 'NoSuchKey')],
    ['a refusal', answered(403, 'AccessDenied')],
    ['a picture that cannot be decoded', new Error('Input buffer contains unsupported image format')],
    ['a decode that took too long', new Error('ffmpeg timed out')],
    ['nothing', undefined],
    ['a string', 'ECONNRESET'],
  ])('is not %s', (_what, error) => {
    expect(isStorageUnreachable(error)).toBe(false);
  });
});
