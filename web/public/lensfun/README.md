# Lens table

`lenses.json` holds the cameras and lens calibrations that the photo editor's
lens corrections use (web/src/lib/photo-edit/lens.ts). The computer and the
phone both read this file.

It is built from the Lensfun database, version 1 XML files, by
`web/scripts/lensfun-table.mjs`. The source was the `data/db` folder of
https://github.com/lensfun/lensfun at commit
f6becae1fff2016dd4efeaef9373b4d43b995a4c. Fisheye distortion is left out,
numbers are rounded to six significant figures, and for vignetting only the
farthest focus distance is kept.

## Licence

The Lensfun database is © the Lensfun contributors and is licensed under the
Creative Commons Attribution-ShareAlike 3.0 licence
(https://creativecommons.org/licenses/by-sa/3.0/). `lenses.json` is a
reworking of it, shared under the same licence. The editor's lens picker
credits Lensfun and links to https://lensfun.github.io.

## Rebuilding

```
node scripts/lensfun-table.mjs <folder of Lensfun XML files> <commit>
```

Run it from `web/`. It rewrites `public/lensfun/lenses.json`.
