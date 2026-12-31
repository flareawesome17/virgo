import { YEAR_COLOURS, STAGE, type YearScene as Scene } from '@/lib/year-wrap';
import { cn } from '@/lib/utils';
import { Confetti, NightSky, PrintedPhoto } from './year-art';

/** Everything a scene says, as one sentence for somebody who cannot see it. */
export function sceneWords(scene: Scene): string {
  const words = [scene.headline.join(' '), scene.sub];
  if (scene.kind === 'people') words.push(scene.faces.map((face) => face.name).join(', '));
  if (scene.kind === 'albums' && scene.album) {
    words.push(`Your biggest one: ${scene.album.name}, ${scene.album.line}`);
  }
  return words
    .filter((part): part is string => !!part)
    .map((part) => (/[.!?]$/.test(part) ? part : `${part}.`))
    .join(' ');
}

/** Where the headline starts, what size the line under it is, and the space between. */
function wordsLayout(kind: Scene['kind']) {
  switch (kind) {
    case 'open':
      return { top: 134, sub: 18, subLine: 25, gap: 8, weight: 500 };
    case 'month':
      return { top: 128, sub: 22, subLine: 28, gap: 6, weight: 600 };
    case 'people':
      return { top: 128, sub: 18, subLine: 24, gap: 2, weight: 600 };
    case 'end':
      return { top: 574, sub: 16, subLine: 22, gap: 8, weight: 500 };
    default:
      return { top: 128, sub: 22, subLine: 28, gap: 8, weight: 600 };
  }
}

/**
 * One scene of the clip, on a 390 x 844 stage; whoever plays it scales the
 * stage to fit. Hidden from a screen reader: the player says the scene's words
 * once, instead of a pile of photographs with no names.
 */
export function YearScene({ scene, active }: { scene: Scene; active: boolean }) {
  const colours = YEAR_COLOURS[scene.ground];
  const layout = wordsLayout(scene.kind);
  const line = Math.round(scene.headlineSize * 1.04);
  const middle = scene.kind === 'end';

  return (
    <div
      aria-hidden
      className={cn(
        'absolute inset-0 overflow-hidden transition-opacity duration-500 motion-reduce:transition-none',
        !active && 'pointer-events-none opacity-0',
      )}
      style={{ width: STAGE.width, height: STAGE.height, background: colours.ground, color: colours.ink }}
    >
      {scene.kind === 'open' && <Confetti on="open" />}
      {scene.kind === 'month' && <Confetti on="month" />}
      {scene.kind === 'end' && <NightSky />}

      <div
        className={cn('absolute', middle && 'text-center')}
        // Wider than the 342 the lines are sized for, so a heavy letter or two
        // never pushes the last word onto a line of its own.
        style={{ top: layout.top, left: middle ? 5 : 24, width: middle ? 380 : 362 }}
      >
        <p
          className="font-extrabold tracking-[-0.04em]"
          style={{ fontSize: scene.headlineSize, lineHeight: `${line}px`, fontVariantNumeric: 'proportional-nums' }}
        >
          {scene.headline.map((words) => (
            <span key={words} className="block whitespace-nowrap">
              {words}
            </span>
          ))}
        </p>
        {scene.sub && (
          <p
            className="text-pretty"
            style={{
              marginTop: layout.gap,
              maxWidth: middle ? undefined : 342,
              fontSize: layout.sub,
              lineHeight: `${layout.subLine}px`,
              fontWeight: layout.weight,
              color: colours.soft,
            }}
          >
            {scene.sub}
          </p>
        )}
      </div>

      {scene.prints.map((print, i) => (
        <PrintedPhoto
          key={print.photo.fileKey}
          src={print.width >= 180 ? print.photo.url : print.photo.thumbUrl}
          blur={print.photo.blurDataUrl}
          turn={print.turn}
          border={print.border}
          settle={active}
          order={i}
          style={{ left: print.x, top: print.y, width: print.width, height: print.height }}
        />
      ))}

      {scene.kind === 'people' &&
        scene.faces.map((face, i) => (
          <PrintedPhoto
            key={face.id}
            src={face.avatarUrl}
            turn={face.turn}
            border={8}
            caption={face.name}
            captionSize={17}
            settle={active}
            order={i}
            style={{ left: face.x, top: face.y, width: face.width, height: face.height }}
          >
            <span className="text-[56px] font-extrabold" style={{ color: YEAR_COLOURS.bark.ground }}>
              {face.name.slice(0, 1).toUpperCase()}
            </span>
          </PrintedPhoto>
        ))}

      {scene.kind === 'albums' && scene.album && (
        <div className="absolute left-6" style={{ top: 684, width: 346 }}>
          <p className="text-[17px] font-semibold leading-[22px]" style={{ color: colours.soft }}>
            Your biggest one
          </p>
          <p
            className="mt-0.5 truncate pb-0.5 font-extrabold tracking-[-0.04em]"
            style={{ fontSize: albumNameSize(scene.album.name), lineHeight: '37px' }}
          >
            {scene.album.name}
          </p>
          <p className="mt-0.5 text-[17px] font-medium leading-6" style={{ color: colours.soft }}>
            {scene.album.line}
          </p>
        </div>
      )}
    </div>
  );
}

/** A long album name gets smaller before it is cut short. */
const albumNameSize = (name: string) => Math.max(20, Math.min(32, Math.floor(346 / (name.length * 0.52))));
