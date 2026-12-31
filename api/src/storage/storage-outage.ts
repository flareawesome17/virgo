/** Failures of the connection to storage, by the code Node or the SDK gives them. */
const UNREACHABLE_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'EPIPE',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
]);

/**
 * Whether this says storage could not be reached, rather than anything about
 * the file that was asked for.
 *
 * The difference matters wherever tries are counted. Five tries is plenty for
 * a photograph that cannot be decoded, and nothing at all for one that was
 * never read: an outage of a day used up every try of 176 photographs that
 * had nothing wrong with them.
 *
 * A missing object (404) or a refusal (403) is an answer, so it is not one of
 * these; storage's own 5xx and "slow down" are.
 */
export function isStorageUnreachable(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { name, code, message, $metadata } = error as {
    name?: string;
    code?: string;
    message?: string;
    $metadata?: { httpStatusCode?: number };
  };
  if (name === 'TimeoutError' || name === 'AbortError' || name === 'StorageStalledError') return true;
  if (code && UNREACHABLE_CODES.has(code)) return true;
  const status = $metadata?.httpStatusCode;
  if (status !== undefined && (status >= 500 || status === 429)) return true;
  // How Node words a connection cut part way through the body.
  return message === 'aborted' || message === 'socket hang up';
}
