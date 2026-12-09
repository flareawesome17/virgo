# Third-party notices

Software Virgo ships that asks to be credited where it is used. Every npm
package also carries its own licence in `node_modules/<package>/`.

## LibRaw

Camera RAW files are read with LibRaw — in the desktop app, which develops
them for the photo editor with `virgo-raw`, a program built from LibRaw's
source (`desktop/raw`) and installed beside the app; and on the API, to take
the JPEG each camera stores inside its RAWs for thumbnails
(`api/src/storage/raw/raw-preview.worker.ts`).

- LibRaw 0.22.1, Copyright © 2008–2025 LibRaw LLC (https://www.libraw.org).
  Used under the Common Development and Distribution License 1.0 (CDDL-1.0),
  one of the two licences it is offered under. Unmodified; its source is at
  https://github.com/LibRaw/LibRaw, and the copy built into the desktop app
  is in `desktop/raw/libraw` with its licence (`LICENSE.CDDL`).
- LibRaw is based on dcraw by Dave Coffin.
- On the API, the WebAssembly build and its JavaScript wrapper are
  `@colorhythm/libraw-wasm` 1.1.1, MIT licence
  (https://www.npmjs.com/package/@colorhythm/libraw-wasm).
- `virgo-raw` includes zlib (https://zlib.net), Copyright © 1995–2024
  Jean-loup Gailly and Mark Adler, under the zlib licence, built by the
  `libz-sys` crate (MIT or Apache-2.0).
