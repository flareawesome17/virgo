// Run: node --experimental-strip-types --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/photo-edit/lightroom-masks.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fromCameraRaw, parseLrTemplate, parseXmp } from './lightroom.ts';
import { maskNotes, masksFromLightroom } from './lightroom-masks.ts';
import { fitMasks } from './masks.ts';
import { APPLY_DEFAULTS, applyPreset, describeSettings } from './presets.ts';
import { freshRecipe } from './recipe.ts';

const xmp = (corrections, extra = '') => `<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
   crs:PresetType="Normal" crs:Version="16.0" crs:Exposure2012="+0.20" crs:HasSettings="True">
   <crs:Name><rdf:Alt><rdf:li xml:lang="x-default">Moody</rdf:li></rdf:Alt></crs:Name>
   ${corrections}
   ${extra}
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>`;

/** Lightroom 11+ masking: one correction, its parts. */
const group = (attrs, parts) => `<crs:MaskGroupBasedCorrections>
 <rdf:Seq>
  <rdf:li>
   <rdf:Description crs:What="Correction" crs:CorrectionActive="true" ${attrs}>
    <crs:CorrectionMasks>
     <rdf:Seq>
      ${parts.map((p) => `<rdf:li><rdf:Description ${p}/></rdf:li>`).join('\n')}
     </rdf:Seq>
    </crs:CorrectionMasks>
   </rdf:Description>
  </rdf:li>
 </rdf:Seq>
</crs:MaskGroupBasedCorrections>`;

const RADIAL = 'crs:What="Mask/CircularGradient" crs:MaskActive="true" crs:MaskBlendMode="0" crs:MaskInverted="false" crs:MaskValue="1" crs:Top="0.2" crs:Left="0.1" crs:Bottom="0.8" crs:Right="0.7" crs:Angle="0" crs:Midpoint="50" crs:Roundness="0" crs:Feather="60" crs:Flipped="true" crs:Version="2"';
const LINEAR = 'crs:What="Mask/Gradient" crs:MaskActive="true" crs:MaskBlendMode="0" crs:MaskInverted="false" crs:MaskValue="1" crs:ZeroX="0.5" crs:ZeroY="0.6" crs:FullX="0.5" crs:FullY="0.1"';

const imported = (text, kind = 'xmp') => fromCameraRaw(kind === 'xmp' ? parseXmp(text) : parseLrTemplate(text), `Moody.${kind}`, kind);

describe('Lightroom masks on import', () => {
  it('reads a radial gradient with its sliders, kept per side of the frame', () => {
    const preset = imported(xmp(group('crs:CorrectionName="Face light" crs:CorrectionAmount="1" crs:LocalExposure2012="0.5" crs:LocalContrast2012="-0.25" crs:LocalTemperature="0.1"', [RADIAL])));
    assert.deepEqual(preset.notes, []);
    assert.ok(preset.settings.groups.includes('masks'));
    const [mask] = preset.settings.values.masks;
    assert.equal(mask.name, 'Face light');
    assert.deepEqual(mask.adjust, { exposure: 2, contrast: -25, temp: 10 });
    assert.equal(mask.invert, false, 'inside the ellipse');
    assert.equal(mask.amount, 100);
    const [radial] = mask.parts;
    assert.deepEqual({ ...radial, id: 'x' }, { id: 'x', kind: 'radial', mode: 'add', cx: 0.4, cy: 0.5, rx: 0.3, ry: 0.3, angle: 0, feather: 60, frame: true });
    assert.deepEqual(describeSettings(preset.settings).find((c) => c.group === 'masks')?.detail, '1 mask');
  });

  it('fits the radial to the photo it is applied to', () => {
    const preset = imported(xmp(group('crs:LocalExposure2012="0.25"', [RADIAL])));
    const across = applyPreset(freshRecipe(), preset.settings, { ...APPLY_DEFAULTS, size: { width: 6000, height: 4000 } });
    const upright = applyPreset(freshRecipe(), preset.settings, { ...APPLY_DEFAULTS, size: { width: 4000, height: 6000 } });
    const unknown = applyPreset(freshRecipe(), preset.settings, APPLY_DEFAULTS);
    const r = (recipe) => recipe.masks[0].parts[0];
    // 0.3 of the width and 0.3 of the height, in fractions of the longer side.
    assert.deepEqual([r(across).rx, r(across).ry], [0.3, 0.2]);
    assert.deepEqual([r(upright).rx, r(upright).ry], [0.2, 0.3]);
    assert.deepEqual([r(unknown).rx, r(unknown).ry], [0.3, 0.2], 'taken as 3:2 across');
    for (const recipe of [across, upright, unknown]) assert.equal('frame' in r(recipe), false, 'a photo’s own masks never keep it');
    assert.equal(across.masks[0].adjust.exposure, 1);
  });

  it('reads a linear gradient: full at Full, nothing at Zero', () => {
    const preset = imported(xmp(group('crs:LocalDehaze="0.3" crs:LocalSaturation="-0.2"', [LINEAR])));
    const [mask] = preset.settings.values.masks;
    const [linear] = mask.parts;
    assert.deepEqual([linear.kind, linear.x0, linear.y0, linear.x1, linear.y1], ['linear', 0.5, 0.1, 0.5, 0.6]);
    assert.deepEqual(mask.adjust, { dehaze: 30, saturation: -20 });
    assert.equal(mask.name, 'Linear gradient');
  });

  it('reads Select Subject, Select Sky and the subject turned around', () => {
    const subject = 'crs:What="Mask/Image" crs:MaskSubType="1" crs:MaskBlendMode="0"';
    const preset = imported(
      xmp(
        `<crs:MaskGroupBasedCorrections><rdf:Seq>
          <rdf:li><rdf:Description crs:What="Correction" crs:LocalShadows2012="0.2"><crs:CorrectionMasks><rdf:Seq><rdf:li><rdf:Description ${subject}/></rdf:li></rdf:Seq></crs:CorrectionMasks></rdf:Description></rdf:li>
          <rdf:li><rdf:Description crs:What="Correction" crs:LocalExposure2012="-0.1"><crs:CorrectionMasks><rdf:Seq><rdf:li><rdf:Description crs:What="Mask/Image" crs:MaskSubType="2"/></rdf:li></rdf:Seq></crs:CorrectionMasks></rdf:Description></rdf:li>
          <rdf:li><rdf:Description crs:What="Correction" crs:LocalClarity2012="-0.3"><crs:CorrectionMasks><rdf:Seq><rdf:li><rdf:Description ${subject} crs:MaskInverted="true"/></rdf:li></rdf:Seq></crs:CorrectionMasks></rdf:Description></rdf:li>
        </rdf:Seq></crs:MaskGroupBasedCorrections>`,
      ),
    );
    assert.deepEqual(preset.notes, []);
    assert.deepEqual(preset.settings.values.masks.map((m) => [m.parts[0].kind, m.invert]), [['subject', false], ['sky', false], ['background', false]]);
    assert.deepEqual(preset.settings.values.masks.map((m) => m.adjust), [{ shadows: 20 }, { exposure: -0.4 }, { clarity: -30 }]);
  });

  it('combines parts as Lightroom does, and leaves out what Virgo’s masks can’t make', () => {
    const minusRadial = RADIAL.replace('crs:MaskBlendMode="0"', 'crs:MaskBlendMode="1"');
    const keptWhereRadialIsnt = RADIAL.replace('crs:MaskBlendMode="0"', 'crs:MaskBlendMode="2"').replace('crs:MaskInverted="false"', 'crs:MaskInverted="true"');
    const two = imported(xmp(group('crs:LocalExposure2012="0.1"', [LINEAR, minusRadial])));
    assert.deepEqual(two.settings.values.masks[0].parts.map((p) => `${p.kind} ${p.mode}`), ['linear add', 'radial subtract']);
    const turned = imported(xmp(group('crs:LocalExposure2012="0.1"', [LINEAR, keptWhereRadialIsnt])));
    assert.deepEqual(turned.settings.values.masks[0].parts.map((p) => `${p.kind} ${p.mode}`), ['linear add', 'radial subtract'], 'kept where a turned-around radial is = the radial taken away');
    const meets = imported(xmp(group('crs:LocalExposure2012="0.1"', [LINEAR, RADIAL.replace('crs:MaskBlendMode="0"', 'crs:MaskBlendMode="2"')])));
    assert.equal(meets.settings.values.masks, undefined);
    assert.deepEqual(meets.notes, ['Its mask is left out: Virgo can’t make parts combined the way they are. Make it again in Masks.']);
    const outside = imported(xmp(group('crs:LocalExposure2012="-0.2"', [RADIAL.replace('crs:MaskInverted="false"', 'crs:MaskInverted="true"')])));
    assert.equal(outside.settings.values.masks[0].invert, true, 'one radial turned around is the mask turned around');
  });

  it('reads a luminance range, and says which masks it left out', () => {
    const range = 'crs:What="Mask/RangeMask" crs:MaskBlendMode="2"';
    const text = xmp(`<crs:MaskGroupBasedCorrections><rdf:Seq>
      <rdf:li><rdf:Description crs:What="Correction" crs:LocalHighlights2012="-0.4"><crs:CorrectionMasks><rdf:Seq>
        <rdf:li><rdf:Description ${LINEAR}/></rdf:li>
        <rdf:li><rdf:Description ${range}><crs:CorrectionRangeMask crs:Type="2" crs:Version="3" crs:LumRange="0.5 0.7 1 1"/></rdf:Description></rdf:li>
      </rdf:Seq></crs:CorrectionMasks></rdf:Description></rdf:li>
      <rdf:li><rdf:Description crs:What="Correction" crs:LocalExposure2012="0.1"><crs:CorrectionMasks><rdf:Seq><rdf:li><rdf:Description crs:What="Mask/Paint" crs:MaskValue="1" crs:Radius="0.1"/></rdf:li></rdf:Seq></crs:CorrectionMasks></rdf:Description></rdf:li>
      <rdf:li><rdf:Description crs:What="Correction" crs:LocalExposure2012="0.1"><crs:CorrectionMasks><rdf:Seq><rdf:li><rdf:Description crs:What="Mask/RangeMask"><crs:CorrectionRangeMask crs:Type="1"/></rdf:Description></rdf:li></rdf:Seq></crs:CorrectionMasks></rdf:Description></rdf:li>
    </rdf:Seq></crs:MaskGroupBasedCorrections>`);
    const preset = imported(text);
    const [mask] = preset.settings.values.masks;
    assert.deepEqual(mask.parts.map((p) => `${p.kind} ${p.mode}`), ['linear add', 'brightness intersect']);
    const band = mask.parts[1];
    assert.deepEqual([band.lo, band.hi], [70, 100]);
    assert.ok(band.smooth > 25 && band.smooth < 35, String(band.smooth));
    assert.deepEqual(preset.notes, ['2 of its 3 masks are left out: Virgo can’t read Lightroom’s brushes and colour ranges. Make them again in Masks.']);
  });

  it('reads the older radial filter, which acts outside unless flipped', () => {
    const old = `<crs:CircularGradientBasedCorrections><rdf:Seq><rdf:li><rdf:Description crs:What="Correction" crs:CorrectionAmount="0.5" crs:LocalExposure2012="-0.25">
      <crs:CorrectionMasks><rdf:Seq><rdf:li crs:What="Mask/CircularGradient" crs:MaskValue="1" crs:Top="0.1" crs:Left="0.2" crs:Bottom="0.9" crs:Right="0.8" crs:Angle="0" crs:Midpoint="50" crs:Roundness="0" crs:Feather="80"/></rdf:Seq></crs:CorrectionMasks>
    </rdf:Description></rdf:li></rdf:Seq></crs:CircularGradientBasedCorrections>`;
    const [vignette] = imported(xmp(old)).settings.values.masks;
    assert.equal(vignette.invert, true, 'outside');
    assert.equal(vignette.amount, 50);
    assert.equal(vignette.parts[0].feather, 40, 'the older feather is twice as soft');
    const [flipped] = imported(xmp(old.replace('crs:Feather="80"', 'crs:Feather="80" crs:Flipped="true"'))).settings.values.masks;
    assert.equal(flipped.invert, false);
  });

  it('reads an .lrtemplate’s graduated filter, and a brush that only rubs out', () => {
    const lr = `s = {
	title = "Sky fade",
	type = "Develop",
	value = {
		settings = {
			Exposure2012 = 0.1,
			GradientBasedCorrections = {
				{
					What = "Correction",
					CorrectionAmount = 1,
					CorrectionActive = true,
					LocalExposure2012 = -0.25,
					LocalTemperature = -0.15,
					CorrectionMasks = {
						{ What = "Mask/Gradient", MaskValue = 1, ZeroX = 0.5, ZeroY = 0.55, FullX = 0.5, FullY = 0.05, },
						{ What = "Mask/Paint", MaskValue = 0, Radius = 0.08, Flow = 1, CenterWeight = 0, Dabs = { "d 0.5 0.2", }, },
					},
				},
			},
		},
	},
}
`;
    const preset = imported(lr, 'lrtemplate');
    const [mask] = preset.settings.values.masks;
    assert.deepEqual([mask.parts.length, mask.parts[0].kind, mask.parts[0].y0, mask.parts[0].y1], [1, 'linear', 0.05, 0.55]);
    assert.deepEqual(mask.adjust, { exposure: -1, temp: -15 });
    assert.deepEqual(preset.notes, ['Brush touch-ups on its masks are left out, so a mask may reach a little further.']);
  });

  it('imports a preset that is only masks, and refuses one whose masks can’t be read', () => {
    const only = xmp(group('crs:LocalExposure2012="0.25"', [LINEAR])).replace(' crs:Exposure2012="+0.20"', '');
    const preset = imported(only);
    assert.deepEqual(preset.settings.groups, ['masks']);
    const brush = imported(xmp(group('crs:LocalExposure2012="0.25"', ['crs:What="Mask/Paint" crs:MaskValue="1"'])).replace(' crs:Exposure2012="+0.20"', ''));
    assert.match(brush.message, /none of them can be read/);
  });

  it('notes sliders Virgo’s masks lack, and leaves a mask that does nothing quietly', () => {
    const read = masksFromLightroom([
      { from: 'MaskGroupBasedCorrections', data: { What: 'Correction', LocalExposure2012: 0.1, LocalMoire: 0.3, CorrectionMasks: [{ What: 'Mask/Gradient', ZeroX: 0, ZeroY: 1, FullX: 0, FullY: 0 }] } },
      { from: 'MaskGroupBasedCorrections', data: { What: 'Correction', LocalExposure2012: 0, CorrectionMasks: [{ What: 'Mask/Gradient', ZeroX: 0, ZeroY: 1, FullX: 0, FullY: 0 }] } },
    ]);
    assert.equal(read.masks.length, 1);
    assert.equal(read.total, 1);
    assert.deepEqual(maskNotes(read), ['Some of its mask settings (such as moiré or defringe) aren’t in Virgo’s masks and are left out.']);
  });

  it('keeps a photo’s own masks as they are', () => {
    const own = [{ id: 'a', name: 'Mine', invert: false, amount: 100, off: false, adjust: { exposure: 1 }, parts: [{ id: 'b', kind: 'radial', mode: 'add', cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.1, angle: 0, feather: 50 }] }];
    assert.deepEqual(fitMasks(own, { width: 2, height: 3 }), own);
  });
});

describe('the note on masks left out', () => {
  it('counts one left out of several in the singular', () => {
    const notes = maskNotes({ masks: [], total: 3, left: 1, reasons: ['brushes'], trimmed: false, extras: false });
    assert.deepEqual(notes, ['1 of its 3 masks is left out: Virgo can’t read Lightroom’s brushes. Make it again in Masks.']);
  });
});
