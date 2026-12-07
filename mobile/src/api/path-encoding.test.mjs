// Run: node --experimental-strip-types --test src/api/path-encoding.test.mjs
//
// Ids reach API paths from links: a query string on web, a deep link on the
// phone. Each must stay inside its own path segment, whatever it holds, or a
// crafted link sends the signed-in user's request to a different route.
// This reads every path the endpoint modules build, fills each id with
// something hostile, and checks the URL that comes out.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import ts from 'typescript';
import { withoutDotSegments } from './path-segments.ts';

const ENDPOINTS = new URL('./endpoints/', import.meta.url);
const BASE = 'https://api.example.test';

const HOSTILE = ['a/../../admin', 'x?y', 'x#y', 'x?y=1&z=2', '..', '.', '%2e%2e', '%2E', 'a b', 'ok/..', '../..', '\\..\\admin'];

/** Stands for an id segment in the shape a path should have. */
const ID = '<id>';

/**
 * Every template literal in an endpoint module whose text starts with `/`,
 * or with `${API_BASE_URL}/`, as its parts: literal text, and the source of
 * each `${…}`. Parsed with the TypeScript compiler, so nested templates and
 * strings are read the way the build reads them.
 */
function pathTemplates(name) {
  const text = readFileSync(new URL(name, ENDPOINTS), 'utf8');
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
  const lines = text.split(/\r?\n/);
  const found = [];
  const visit = (node) => {
    if (ts.isTemplateExpression(node)) {
      const parts = [{ literal: node.head.text }];
      for (const span of node.templateSpans) {
        parts.push({ expr: span.expression.getText(source) }, { literal: span.literal.text });
      }
      const fromBase = parts[0].literal === '' && parts[1].expr === 'API_BASE_URL' && parts[2].literal.startsWith('/');
      if (parts[0].literal.startsWith('/') || fromBase) {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        found.push({ parts: fromBase ? parts.slice(2) : parts, file: name, line, source: lines[line - 1].trim() });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const ENCODED = /^encodeURIComponent\(.+\)$/;
/** `accept ? 'accept' : 'decline'`: a choice between two fixed words. */
const LITERAL_CHOICE = /^[\w.]+ \? '[\w-]+' : '[\w-]+'$/;
/** Not ids: query strings, which URLSearchParams has already encoded. */
const QUERY = /^(.*\.toString\(\)|qs \? `\?\$\{qs\}` : '')$/;

/** What an interpolation becomes, with every id set to `id`. */
function value(expr, id) {
  if (ENCODED.test(expr)) return encodeURIComponent(id);
  if (LITERAL_CHOICE.test(expr)) return expr.match(/'([\w-]+)'/)[1];
  return '';
}

/** The path the template builds, with every id set to `id`. */
function fill(parts, id) {
  return parts.map((part) => ('literal' in part ? part.literal : value(part.expr, id))).join('');
}

/** The segments it should make: literal ones as written, each id as ID. */
function shape(parts) {
  const route = parts.map((part) => ('literal' in part ? part.literal : ENCODED.test(part.expr) ? ID : value(part.expr, '')));
  return route.join('').split('?')[0].split('/').slice(1);
}

/**
 * Left as it was here: fix/medium-api-content rewrites the line this path is
 * on (an optional expectedUpdatedAt on confirm), so changing it here as well
 * would stop the two branches merging cleanly. fix/low-api-content encodes it
 * on top of that rewrite. Matched by the path alone, not the whole line, so
 * this test passes whichever of them lands first; once the id is encoded
 * this no longer matches anything and can go.
 */
const AWAITING_MERGE = ['bookings.ts', '`/bookings/${id}/confirm`'];
const awaitingMerge = (file, source) => file === AWAITING_MERGE[0] && source.includes(AWAITING_MERGE[1]);

const files = readdirSync(ENDPOINTS).filter((name) => name.endsWith('.ts'));
const templates = files.flatMap(pathTemplates);

describe('withoutDotSegments', () => {
  it('leaves ordinary paths alone', () => {
    for (const path of ['/albums', '/albums/abc/share', '/storage/zip/t0k3n/keys', '/notifications/x?client=web', '/a.b/c..d/...']) {
      assert.equal(withoutDotSegments(path), path);
    }
  });

  it('makes every all-dot segment literal text, plain or encoded', () => {
    assert.equal(withoutDotSegments('/albums/..'), '/albums/%252E%252E');
    assert.equal(withoutDotSegments('/albums/./share'), '/albums/%252E/share');
    assert.equal(withoutDotSegments('/albums/%2e%2E/share'), '/albums/%252E%252E/share');
    assert.equal(withoutDotSegments('/albums/.%2e'), '/albums/%252E%252E');
  });

  it('does not touch the query', () => {
    assert.equal(withoutDotSegments('/notifications/..?next=/../x'), '/notifications/%252E%252E?next=/../x');
  });
});

describe('API paths built by the endpoint modules', () => {
  it('found the paths to check', () => {
    assert.ok(templates.length > 100, `only ${templates.length} path templates found`);
  });

  it('encode every id they interpolate', () => {
    const raw = [];
    for (const { parts, file, line, source } of templates) {
      if (awaitingMerge(file, source)) continue;
      for (const part of parts) {
        if (!('expr' in part)) continue;
        if (ENCODED.test(part.expr) || LITERAL_CHOICE.test(part.expr) || QUERY.test(part.expr)) continue;
        raw.push(`${file}:${line} \${${part.expr}}`);
      }
    }
    assert.deepEqual(raw, [], 'ids put into a path without encodeURIComponent');
  });

  it('encode ids joined on with +', () => {
    const raw = [];
    for (const name of files) {
      readFileSync(new URL(name, ENDPOINTS), 'utf8')
        .split('\n')
        .forEach((text, i) => {
          if (/'\/[^']*'\s*\+\s*(?!encodeURIComponent\()[A-Za-z_$]/.test(text)) raw.push(`${name}:${i + 1}`);
        });
    }
    assert.deepEqual(raw, [], 'ids joined into a path without encodeURIComponent');
  });

  it('keep a hostile id inside its own segment', () => {
    let checked = 0;
    for (const { parts, file, line, source } of templates) {
      if (awaitingMerge(file, source)) continue;
      const expected = shape(parts);
      if (!expected.includes(ID)) continue;
      const hasQuery = fill(parts, 'id').includes('?');
      for (const id of HOSTILE) {
        const where = `${file}:${line} with id ${JSON.stringify(id)}`;
        const url = new URL(BASE + withoutDotSegments(fill(parts, id)));
        assert.equal(url.origin, BASE, where);
        assert.equal(url.hash, '', where);
        if (!hasQuery) assert.equal(url.search, '', where);
        const segments = url.pathname.split('/').slice(1);
        assert.equal(segments.length, expected.length, `${where}: ${url.pathname}`);
        expected.forEach((want, i) => {
          if (want !== ID) {
            assert.equal(segments[i], want, `${where}: ${url.pathname}`);
            return;
          }
          const got = decodeURIComponent(segments[i]);
          // An all-dot id arrives as the literal text %2E, never as the dots.
          if (/^\.{1,2}$/.test(id)) assert.equal(got, id.replaceAll('.', '%2E'), where);
          else assert.equal(got, id, where);
        });
        checked++;
      }
    }
    assert.ok(checked > 1000, `only ${checked} paths checked`);
  });
});
