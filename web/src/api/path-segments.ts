/**
 * A path segment that is nothing but dots: `.` or `..`, written plainly or
 * percent-encoded. A URL parser resolves these rather than sending them.
 */
const DOT_SEGMENT = /^(?:\.|%2e){1,2}$/i;

/**
 * `path` with every all-dot segment made inert. The query, if any, is left
 * alone.
 *
 * Every id an endpoint puts into a path goes through encodeURIComponent, which
 * keeps a `/`, `?` or `#` from a link inside the id's own segment. It cannot
 * do that for an id made only of dots. `.` and `..` come out unchanged, and
 * the URL parser resolves them even as `%2E`, so a section id of `..` would
 * turn DELETE `/albums/:id/sections/:sectionId` into DELETE `/albums/:id`.
 *
 * No real id is only dots. Such a segment is sent as the literal text `%2E`
 * (encoded once more, as `%252E`): the server finds nothing under it and
 * refuses, as it would any id it does not know.
 */
export function withoutDotSegments(path: string): string {
  const end = path.search(/[?#]/);
  const route = end === -1 ? path : path.slice(0, end);
  const rest = end === -1 ? '' : path.slice(end);
  return (
    route
      .split('/')
      .map((segment) => (DOT_SEGMENT.test(segment) ? segment.replace(/\.|%2e/gi, () => '%252E') : segment))
      .join('/') + rest
  );
}
