// Run: node --experimental-strip-types --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/photo-edit/presets.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { crc32, deflateRawSync } from 'node:zlib';
import { fromCameraRaw, kelvinToTemp, parseLrTemplate, parseXmp, readPresetFiles } from './lightroom.ts';
import {
  APPLY_DEFAULTS,
  VIRGO_PRESETS,
  REIMPORT_MASKS_NOTE,
  applyPreset,
  changedGroups,
  crsGroup,
  currentNotes,
  describeSettings,
  pasteGroups,
  presetFromApi,
  readPresetSettings,
  settingsFrom,
} from './presets.ts';
import { crsDrawn } from './crs.ts';
import { freshRecipe, normaliseRecipe, sameRecipe } from './recipe.ts';
import { unzip } from './zip.ts';

const XMP = `<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Adobe XMP Core 7.0">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
   crs:PresetType="Normal"
   crs:Version="16.0"
   crs:ProcessVersion="15.4"
   crs:WhiteBalance="Custom"
   crs:IncrementalTemperature="+12"
   crs:IncrementalTint="-3"
   crs:Exposure2012="+0.35"
   crs:Contrast2012="-14"
   crs:Highlights2012="-40"
   crs:Shadows2012="+25"
   crs:Vibrance="+10"
   crs:Clarity2012="+8"
   crs:ColorGradeMidtoneHue="30"
   crs:ColorGradeMidtoneSat="12"
   crs:HueAdjustmentOrange="-6"
   crs:GrainAmount="20"
   crs:LensProfileEnable="1"
   crs:LensProfileName="Sony FE 85mm F1.8"
   crs:ConvertToGrayscale="False"
   crs:HasSettings="True">
   <crs:Name>
    <rdf:Alt>
     <rdf:li xml:lang="x-default">Golden 02 &#183; film</rdf:li>
    </rdf:Alt>
   </crs:Name>
   <crs:Group>
    <rdf:Alt>
     <rdf:li xml:lang="x-default">Wedding Pack</rdf:li>
    </rdf:Alt>
   </crs:Group>
   <crs:Look>
    <rdf:Description crs:Name="Adobe Color" crs:Amount="1">
     <crs:Parameters><rdf:Description crs:Version="16.0" crs:Exposure2012="+9"/></crs:Parameters>
    </rdf:Description>
   </crs:Look>
   <crs:ToneCurvePV2012>
    <rdf:Seq>
     <rdf:li>0, 18</rdf:li>
     <rdf:li>128, 132</rdf:li>
     <rdf:li>255, 245</rdf:li>
    </rdf:Seq>
   </crs:ToneCurvePV2012>
   <crs:MaskGroupBasedCorrections>
    <rdf:Seq><rdf:li><rdf:Description crs:LocalExposure2012="+1"/></rdf:li></rdf:Seq>
   </crs:MaskGroupBasedCorrections>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>`;

const LRTEMPLATE = `s = {
	id = "9C1F3B0E-0000-4000-8000-000000000001",
	internalName = "Matte pastel",
	title = ZSTR "$$$/AgDevelop/Presets/Matte=Matte pastel",
	type = "Develop",
	value = {
		settings = {
			Exposure2012 = 0.2,
			Contrast2012 = -20,
			Saturation = -10,
			WhiteBalance = "Custom",
			Temperature = 6500,
			Tint = 15,
			ToneCurvePV2012 = { 0, 30, 255, 240, },
			ParametricShadows = 10,
			GradientBasedCorrections = { { What = "Correction", CorrectionAmount = 1, }, },
			-- a comment
			ProcessVersion = "11.0",
		},
		uuid = "9C1F3B0E-0000-4000-8000-000000000002",
	},
	version = 0,
}
`;

/** A zip, as the tests need one: stored or deflated entries. */
function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, text, deflate] of files) {
    const raw = Buffer.from(text);
    const body = deflate ? deflateRawSync(raw) : raw;
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x800, 8);
    entry.writeUInt16LE(deflate ? 8 : 0, 10);
    entry.writeUInt32LE(crc32(raw), 16);
    entry.writeUInt32LE(body.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, body);
    central.push(entry, nameBytes);
    offset += 30 + nameBytes.length + body.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

describe('reading .xmp presets', () => {
  const parsed = parseXmp(XMP);

  it('reads the name, group and settings, and nothing from inside the look', () => {
    assert.equal(parsed.name, 'Golden 02 · film');
    assert.equal(parsed.group, 'Wedding Pack');
    assert.equal(parsed.settings.Exposure2012, 0.35);
    assert.equal(parsed.settings.ConvertToGrayscale, false);
    assert.deepEqual(parsed.settings.ToneCurvePV2012, [0, 18, 128, 132, 255, 245]);
    assert.deepEqual(parsed.look, { name: 'Adobe Color', amount: 1 });
    assert.equal(parsed.masks, true);
    assert.equal(parsed.settings.LocalExposure2012, undefined, 'mask settings stay out');
  });

  it('turns it into a preset, with what shows now, what waits, and what is left out', () => {
    const preset = fromCameraRaw(parsed, 'Wedding Pack/Golden 02.xmp', 'xmp');
    assert.ok(!('message' in preset));
    assert.deepEqual(preset.settings.values, {
      exposure: 0.35,
      contrast: -14,
      highlights: -40,
      shadows: 25,
      temp: 12,
      tint: -3,
      vibrance: 10,
      mono: false,
    });
    assert.deepEqual(preset.now, ['light', 'whiteBalance', 'colour', 'curve', 'mixer', 'grading', 'effects', 'optics']);
    assert.deepEqual(preset.later, [], 'everything it sets is drawn');
    assert.equal(preset.settings.crs.CameraProfile, undefined, 'Adobe Color is the default, so each photo keeps its own');
    assert.equal(preset.settings.crs.LookName, undefined);
    assert.equal(preset.settings.crs.Clarity2012, 8);
    assert.equal(preset.settings.crs.LensProfileEnable, 1, 'lens corrections come on');
    assert.equal(preset.settings.crs.LensProfileName, undefined, 'but each photo finds its own lens');
    assert.equal(preset.settings.crs.LensProfileSetup, undefined);
    assert.equal(preset.notes.length, 1, preset.notes.join(' | '));
    assert.match(preset.notes[0], /mask is left out/);
  });

  it('refuses a profile', () => {
    const result = fromCameraRaw(parseXmp(XMP.replace('crs:PresetType="Normal"', 'crs:PresetType="Look"')), 'x.xmp', 'xmp');
    assert.match(result.message, /profile/);
  });

  it('refuses a file with no settings', () => {
    const result = fromCameraRaw(parseXmp('<x:xmpmeta><rdf:Description crs:Version="16.0"/></x:xmpmeta>'), 'x.xmp', 'xmp');
    assert.match(result.message, /no edit settings/);
  });
});

describe('reading .lrtemplate presets', () => {
  it('reads Lightroom’s older Lua format', () => {
    const parsed = parseLrTemplate(LRTEMPLATE);
    assert.equal(parsed.name, 'Matte pastel');
    assert.equal(parsed.type, 'Develop');
    assert.deepEqual(parsed.settings.ToneCurvePV2012, [0, 30, 255, 240]);
    assert.equal(parsed.masks, true);
    const preset = fromCameraRaw(parsed, 'Matte pastel.lrtemplate', 'lrtemplate');
    assert.equal(preset.settings.values.contrast, -20);
    assert.equal(preset.settings.values.temp, kelvinToTemp(6500));
    assert.equal(preset.settings.values.tint, 10);
    assert.ok(preset.now.includes('curve'));
    assert.deepEqual(preset.later, []);
    assert.match(preset.notes.join(' '), /raw photos/);
  });

  it('refuses a preset that is not a Develop preset', () => {
    const result = fromCameraRaw(parseLrTemplate(LRTEMPLATE.replace('"Develop"', '"Export"')), 'x.lrtemplate', 'lrtemplate');
    assert.match(result.message, /Export/);
  });

  it('says so when a file is not Lua at all', () => {
    assert.throws(() => parseLrTemplate('s = { value = { settings = { Exposure2012 = 1 '), /can’t be read/);
  });
});

describe('kelvin', () => {
  it('reads tungsten as cool, shade as warm, daylight as nothing', () => {
    assert.equal(kelvinToTemp(5500), 0);
    assert.ok(kelvinToTemp(3200) < -90);
    assert.ok(kelvinToTemp(7500) > 30 && kelvinToTemp(7500) < 50);
  });
});

describe('zip packs', () => {
  it('unpacks stored and deflated files', async () => {
    const entries = await unzip(zip([['a.txt', 'hello', false], ['b/c.txt', 'world '.repeat(50), true]]));
    assert.deepEqual(entries.map((e) => e.name), ['a.txt', 'b/c.txt']);
    assert.equal(new TextDecoder().decode(entries[1].bytes), 'world '.repeat(50));
  });

  it('reads every preset in a pack, skips the Mac’s litter, and names the group after the zip', async () => {
    const pack = zip([
      ['Wedding Pack/Golden 02.xmp', XMP, true],
      ['Wedding Pack/Matte.lrtemplate', LRTEMPLATE, true],
      ['__MACOSX/Wedding Pack/._Golden 02.xmp', 'junk', false],
      ['Wedding Pack/readme.txt', 'hi', false],
    ]);
    const result = await readPresetFiles([{ name: 'Wedding Pack.zip', bytes: pack }]);
    assert.deepEqual(result.presets.map((p) => p.name), ['Golden 02 · film', 'Matte pastel']);
    assert.deepEqual(result.failures, []);
    assert.equal(result.suggestedGroup, 'Imported · Wedding Pack');
  });

  it('reports a damaged zip and a file that is not a preset', async () => {
    const result = await readPresetFiles([
      { name: 'broken.zip', bytes: new Uint8Array([1, 2, 3]) },
      { name: 'photo.jpg', bytes: new Uint8Array([1]) },
    ]);
    assert.equal(result.presets.length, 0);
    assert.deepEqual(result.failures.map((f) => f.file), ['broken.zip', 'photo.jpg']);
  });
});

describe('applying presets', () => {
  const preset = fromCameraRaw(parseXmp(XMP), 'g.xmp', 'xmp').settings;

  it('puts the preset on, keeping crop and white balance unless asked', () => {
    const base = { ...freshRecipe(), temp: -20, exposure: 0.5 };
    const result = applyPreset(base, preset);
    assert.equal(result.exposure, 0.35);
    assert.equal(result.temp, -20, 'kept my white balance');
    assert.equal(result.crs.ColorGradeMidtoneHue, 30);
    const all = applyPreset(base, preset, { ...APPLY_DEFAULTS, keepWhiteBalance: false, keepExposure: true });
    assert.equal(all.temp, 12);
    assert.equal(all.exposure, 0.5, 'kept my exposure');
  });

  it('mixes by Amount, from the photo’s own values', () => {
    const base = { ...freshRecipe(), contrast: 20 };
    const half = applyPreset(base, preset, { ...APPLY_DEFAULTS, amount: 0.5 });
    assert.equal(half.contrast, 3);
    assert.equal(half.crs.Clarity2012, 4);
    assert.deepEqual(half.crs.ToneCurvePV2012, [0, 9, 128, 130, 255, 250]);
    assert.ok(sameRecipe(applyPreset(base, preset, { ...APPLY_DEFAULTS, amount: 0 }), base));
    assert.equal(applyPreset(base, preset, { ...APPLY_DEFAULTS, amount: 2 }).highlights, -80);
  });

  it('leaves out the settings a preset did not set', () => {
    const exposureOnly = readPresetSettings({ v: 1, groups: ['light'], values: { exposure: 1 } });
    const result = applyPreset({ ...freshRecipe(), contrast: 30 }, exposureOnly);
    assert.equal(result.exposure, 1);
    assert.equal(result.contrast, 30);
  });

  it('replaces a later group’s settings rather than mixing two presets', () => {
    const first = applyPreset(freshRecipe(), preset);
    const second = applyPreset(first, readPresetSettings({ v: 1, groups: ['effects'], crs: { GrainAmount: 50 } }));
    assert.equal(second.crs.GrainAmount, 50);
    assert.equal(second.crs.Clarity2012, undefined);
    assert.equal(second.crs.ColorGradeMidtoneHue, 30, 'other groups stay');
  });

  it('reads stored settings defensively', () => {
    const read = readPresetSettings({ v: 1, groups: ['light', 'nonsense'], values: { exposure: 99, contrast: 'x' }, crs: { 'bad key': 1, Clarity2012: 5 } });
    assert.deepEqual(read.groups, ['light']);
    assert.deepEqual(read.values, { exposure: 5, contrast: 0 });
    assert.deepEqual(read.crs, {});
  });

  it('describes what it changes', () => {
    const lines = describeSettings(preset);
    assert.deepEqual(lines.map((l) => [l.label, l.drawn]), [
      ['Light', true],
      ['White balance', true],
      ['Colour', true],
      ['Curve', true],
      ['Colour mixer', true],
      ['Colour grading', true],
      ['Effects', true],
      ['Optics', true],
    ]);
  });

  it('draws another Lightroom profile with the nearest Virgo look', () => {
    const landscape = fromCameraRaw(parseXmp(XMP.replace('crs:Name="Adobe Color" crs:Amount="1"', 'crs:Name="Adobe Landscape" crs:Amount="0.6"')), 'x.xmp', 'xmp');
    assert.equal(landscape.settings.crs.CameraProfile, 'Virgo Landscape');
    assert.equal(landscape.settings.crs.LookAmount, 0.6);
    assert.ok(landscape.now.includes('profile'));
    assert.deepEqual(landscape.later, []);
    const line = describeSettings(landscape.settings).find((l) => l.label === 'Profile');
    assert.deepEqual([line.detail, line.drawn], ['Landscape', true]);
    assert.ok(landscape.notes.some((note) => /“Adobe Landscape”.*Landscape, the nearest/.test(note)), landscape.notes.join(' | '));

    const odd = fromCameraRaw(parseXmp(XMP.replace('crs:Name="Adobe Color"', 'crs:Name="Vintage 07"')), 'x.xmp', 'xmp');
    assert.equal(odd.settings.crs.CameraProfile, 'Virgo Standard');
    assert.ok(odd.notes.some((note) => /“Vintage 07”.*isn’t here/.test(note)), odd.notes.join(' | '));
  });

  it('has Virgo’s own presets that only use what the editor draws', () => {
    for (const p of VIRGO_PRESETS) {
      assert.ok(p.settings.groups.length > 0, p.name);
      const result = applyPreset(freshRecipe(), p.settings);
      assert.ok(!sameRecipe(result, freshRecipe()), p.name);
      for (const name of Object.keys(result.crs)) assert.ok(crsDrawn(name), `${p.name}: ${name}`);
    }
  });
});

describe('copying and pasting edits', () => {
  const source = normaliseRecipe({
    exposure: 0.4,
    temp: 10,
    mono: true,
    crop: { x: 0.1, y: 0, w: 0.8, h: 1 },
    aspect: 'free',
    crs: { Clarity2012: 12, ParametricShadows: 5 },
  });

  it('copies only the chosen groups', () => {
    const target = { ...freshRecipe(), contrast: 25, temp: -5 };
    const pasted = pasteGroups(target, source, ['light', 'effects']);
    assert.equal(pasted.exposure, 0.4);
    assert.equal(pasted.contrast, 0, 'light is copied whole');
    assert.equal(pasteGroups(target, { ...source, brightness: 30 }, ['light']).brightness, 30, 'Brightness travels with Light');
    const half = applyPreset(freshRecipe(), settingsFrom({ ...freshRecipe(), brightness: 40 }, ['light']), { ...APPLY_DEFAULTS, amount: 0.5 });
    assert.equal(half.brightness, 20, 'a preset at 50% moves Brightness halfway');
    assert.equal(pasted.temp, -5);
    assert.equal(pasted.mono, false);
    assert.deepEqual(pasted.crs, { Clarity2012: 12 });
    assert.deepEqual(pasted.crop, freshRecipe().crop);
  });

  it('pastes the crop when asked', () => {
    const pasted = pasteGroups(freshRecipe(), source, ['crop']);
    assert.deepEqual(pasted.crop, { x: 0.1, y: 0, w: 0.8, h: 1 });
  });

  it('knows which groups an edit touched', () => {
    assert.deepEqual(changedGroups(source), ['light', 'whiteBalance', 'colour', 'curve', 'effects', 'crop']);
    assert.deepEqual(settingsFrom(source, ['effects']).crs, { Clarity2012: 12 });
    assert.equal(crsGroup('ColorGradeShadowLum'), 'grading');
    assert.equal(crsGroup('Version'), null);
  });
});

describe('lens corrections in presets and paste (Phase 7)', () => {
  const withLens = (name, extra = {}) =>
    normaliseRecipe({ ...freshRecipe(), crs: { LensProfileEnable: 1, LensProfileSetup: 'Custom', LensProfileName: name, LensProfileFocalLength: 35, ...extra } });

  it('keeps "turn on, this much", never the photo’s own lens', () => {
    const settings = settingsFrom(withLens('Sony|FE 85mm f/1.8', { LensProfileDistortionScale: 60 }), ['optics']);
    assert.deepEqual(settings.crs, { LensProfileEnable: 1, LensProfileDistortionScale: 60 });
  });

  it('pastes onto a photo without taking away the lens chosen for it', () => {
    const source = withLens('Sony|FE 85mm f/1.8', { LensProfileVignettingScale: 150 });
    const target = withLens('Helios|Helios 44-2 58mm f/2');
    const pasted = pasteGroups(target, source, ['optics']);
    assert.equal(pasted.crs.LensProfileName, 'Helios|Helios 44-2 58mm f/2');
    assert.equal(pasted.crs.LensProfileFocalLength, 35);
    assert.equal(pasted.crs.LensProfileVignettingScale, 150);
    assert.equal(pasted.crs.LensProfileEnable, 1);
  });
});

describe('presets imported before profiles and masks settled (desktop review, 2026-12-11)', () => {
  const OLD_PROFILE = 'Uses the “Default Color” profile, which can’t be read here. The colour may differ a little.';
  const OLD_MASKS = 'Its masks are left out for now: masks come in a later update. Import it again then to bring them.';

  it('reads “Default Color” as the photo’s own profile, on import and in presets already saved', () => {
    const imported = fromCameraRaw(parseXmp(XMP.replace('crs:Name="Adobe Color"', 'crs:Name="Default Color"')), 'Dark Moody.xmp', 'xmp');
    assert.equal(imported.settings.crs.CameraProfile, undefined);
    assert.ok(!imported.settings.groups.includes('profile'));
    assert.ok(!imported.notes.some((note) => /profile/.test(note)), imported.notes.join(' | '));

    const saved = readPresetSettings({ v: 1, groups: ['light', 'profile'], values: { exposure: 0.3 }, crs: { CameraProfile: 'Default Color' } });
    assert.equal(saved.crs.CameraProfile, undefined);
    assert.deepEqual(saved.groups, ['light']);
    // Applying it leaves the photo's own profile alone.
    const photo = { ...freshRecipe(), crs: { CameraProfile: 'Virgo Vivid' } };
    assert.equal(applyPreset(photo, saved).crs.CameraProfile, 'Virgo Vivid');
  });

  it('keeps a profile that is not a default one', () => {
    const saved = readPresetSettings({ v: 1, groups: ['profile'], values: {}, crs: { CameraProfile: 'Adobe Landscape' } });
    assert.equal(saved.crs.CameraProfile, 'Adobe Landscape');
    assert.deepEqual(saved.groups, ['profile']);
  });

  it('shows old notes as they would be written today', () => {
    const preset = presetFromApi({
      id: 'p1',
      name: 'Dark Moody',
      group: 'Imported · dark-moody',
      settings: { v: 1, groups: ['light'], values: { exposure: 0.3 }, crs: {} },
      source: { file: 'Dark Moody.lrtemplate', kind: 'lrtemplate', importedAt: '2026-12-10', notes: [OLD_PROFILE, OLD_MASKS, 'Uses Auto white balance, which is left out. Set it by hand with Temp and Tint.'] },
    });
    assert.deepEqual(preset.source.notes, [REIMPORT_MASKS_NOTE, 'Uses Auto white balance, which is left out. Set it by hand with Temp and Tint.']);
    assert.deepEqual(
      currentNotes(['Uses the “Adobe Portrait” profile, which can’t be read here. The colour may differ a little.']),
      ['Its “Adobe Portrait” profile is drawn with Virgo’s Portrait, the nearest look here.'],
    );
  });

  it('says a group with nothing in it puts the photo’s back to the start', () => {
    const changes = describeSettings({ v: 1, groups: ['grading', 'light'], values: { exposure: 0.3 }, crs: {} });
    assert.equal(changes.find((change) => change.group === 'light')?.detail, '1 setting');
    assert.equal(changes.find((change) => change.group === 'grading')?.detail, 'back to the start');
  });

  it('imports the .xmp alone when a pack carries the same preset as .lrtemplate too', async () => {
    const pack = zip([
      ['dark-moody/Dark Moody.lrtemplate', LRTEMPLATE.replace(/Matte pastel/g, 'Dark Moody'), true],
      ['dark-moody/Dark Moody.xmp', XMP, true],
      ['dark-moody/Other.lrtemplate', LRTEMPLATE, true],
    ]);
    const result = await readPresetFiles([{ name: 'dark-moody.zip', bytes: pack }]);
    assert.deepEqual(result.presets.map((p) => `${p.file} ${p.kind}`), ['dark-moody/Dark Moody.xmp xmp', 'dark-moody/Other.lrtemplate lrtemplate']);
    assert.deepEqual(result.skipped.map((s) => s.file), ['dark-moody/Dark Moody.lrtemplate']);
    assert.deepEqual(result.failures, []);
  });

  it('pairs them by title too, when the files are named differently', async () => {
    const result = await readPresetFiles([
      { name: 'Matte (old).lrtemplate', bytes: new TextEncoder().encode(LRTEMPLATE) },
      { name: 'matte.xmp', bytes: new TextEncoder().encode(XMP.replace('Golden 02 &#183; film', 'Matte pastel')) },
    ]);
    assert.deepEqual(result.skipped.map((s) => s.file), ['Matte (old).lrtemplate']);
  });
});
