/**
 * How far ffmpeg reads on through a forward seek instead of reconnecting.
 *
 * A fragmented MP4 (what screen recorders, editing apps and some phones
 * write) is a long run of small `moof` + `mdat` pairs, a few hundred KB
 * each. Opening one over HTTP, the mov demuxer walks every fragment header
 * and skips each `mdat` with a seek. With no read-through threshold, each of
 * those seeks closes the connection and opens a new one: a fresh TLS
 * handshake to B2 per fragment.
 *
 * The Alpine image's ffmpeg got away with it. Debian's 7.1, which the API
 * has run since the image moved for the mask finder (v1.20.83), took longer
 * than ffprobe's two minutes on a 33 MB, 6½-minute phone upload, so every
 * attempt timed out, the film sat on "Preparing", and after three it was
 * marked failed. Reading through gaps of up to 4 MB on the same connection
 * probed it in 13 s with the right length; a plain film is unchanged (~2 s).
 *
 * `-seekable 0` is not the answer: it is quick only because it stops after
 * the first fragment, and reported that same film as two seconds long.
 */
export const READ_THROUGH_BYTES = 4 * 1024 * 1024;

/**
 * Input options for an ffmpeg or ffprobe source, placed before its `-i` (or
 * before the URL, for ffprobe). Only for a URL: a local file has no
 * connection to keep, and the file protocol has no such option.
 */
export function remoteInputArgs(source: string): string[] {
  return /^https?:\/\//i.test(source)
    ? ['-short_seek_size', String(READ_THROUGH_BYTES)]
    : [];
}
