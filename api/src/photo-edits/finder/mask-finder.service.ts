/**
 * Finding a photo's subject, sky, people or an object on this server, for
 * phones (boards 238–243). Until now only a computer could: the models are
 * too big to download to a phone, so a phone waited for a computer to open
 * the photo and share what it found.
 *
 * The same model files and the same arithmetic as the computer
 * (web detect.worker.ts and native-finder.ts, detect-math.ts here), so a
 * matte found here is the one the computer would find, and a mask made from
 * it draws the same on every device.
 *
 * onnxruntime-node on the processor, one photo at a time: a second request
 * waits its turn, and past MAX_WAITING the caller is asked to try again,
 * rather than the server running out of memory. The models are downloaded
 * from the editor's CDN the first time (about 570 MB), checked against their
 * SHA-256, and kept on the media volume, so a new release does not fetch
 * them again.
 */
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { once } from 'node:events';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import sharp, { type Metadata } from 'sharp';
import { finishMatte, matteSize, softmaxPlanes, toTensor, toTensorSigned, bestMask } from './detect-math';
import {
  MATTE_EDGE,
  MODELS,
  PEOPLE_CLASSES,
  PERSON_AREAS,
  modelFiles,
  objectKey,
  type FinderModel,
  type ModelFile,
} from './finder-models';

/** One matte found: its name as photo_edit_mattes keeps it, and its PNG. */
export interface FoundMatte {
  model: string;
  width: number;
  height: number;
  png: Buffer;
}

/** A matte's PNG, at most: the size photo_edit_mattes takes (and the computer sends). */
export const MAX_FOUND_PNG = 73_728;
/** Requests that may wait behind the one running before the next is turned away. */
export const MAX_WAITING = 6;
/** How long a loaded model stays in memory with nothing to do. */
const KEEP_MS = 3 * 60_000;
/** Photos whose SAM study is kept, so a second box on the same photo is quick. */
const STUDIES_KEPT = 2;

// The parts of onnxruntime-node used here, typed by hand: it is loaded at run
// time, so a server without it still starts and says finding is unavailable.
type Tensor = { data: Float32Array; dims: readonly number[] };
type Session = {
  run(feeds: Record<string, unknown>): Promise<Record<string, Tensor>>;
  release(): Promise<void>;
  inputNames: readonly string[];
  outputNames: readonly string[];
};
type Runtime = {
  InferenceSession: { create(path: string, options: Record<string, unknown>): Promise<Session> };
  Tensor: new (type: 'float32' | 'int64', data: Float32Array | BigInt64Array, dims: number[]) => unknown;
};

interface Pixels {
  /** The photo squeezed to the model's square, RGBA. */
  input: Buffer;
  /** The photo at the matte's size, RGBA: the edges a matte is fitted to. */
  guide: Buffer;
  out: { width: number; height: number };
}

@Injectable()
export class MaskFinderService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MaskFinderService.name);
  private readonly enabled: boolean;
  private readonly dir: string;
  private readonly base: string;
  private readonly threads: number;
  private runtime: Runtime | null | undefined;
  private readonly sessions = new Map<string, { session: Promise<Session>; idle: ReturnType<typeof setTimeout> | null }>();
  private readonly downloads = new Map<string, Promise<string>>();
  private studies: { photo: string; embeddings: Record<string, unknown> }[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  private waiting = 0;

  constructor(config: ConfigService) {
    this.enabled = config.get<string>('MASK_FINDER', 'on') !== 'off';
    this.dir = config.get<string>('EDITOR_MODELS_DIR') || join(config.get<string>('MEDIA_ROOT', '/srv/media'), '.editor-models');
    this.base = (config.get<string>('EDITOR_MODELS_URL') || 'https://cdn.virgo.ph/editor-models').replace(/\/+$/, '');
    // Half the cores: the API, Postgres and the media worker share this machine.
    const asked = Number(config.get<string>('MASK_FINDER_THREADS', ''));
    this.threads = Number.isInteger(asked) && asked > 0 ? asked : Math.max(1, Math.floor(availableParallelism() / 2));
  }

  /** In production, fetch any model not on the volume yet, so the first photo doesn't wait for 570 MB. */
  onModuleInit(): void {
    if (!this.enabled || process.env.NODE_ENV !== 'production' || !this.loadRuntime()) return;
    void (async () => {
      for (const file of modelFiles()) {
        try {
          await this.modelPath(file);
        } catch (err) {
          this.logger.warn(`Could not fetch ${file.file} ahead of time: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    })();
  }

  async onModuleDestroy(): Promise<void> {
    for (const { session, idle } of this.sessions.values()) {
      if (idle) clearTimeout(idle);
      await session.then((s) => s.release()).catch(() => undefined);
    }
    this.sessions.clear();
  }

  /** Whether this server can find parts of photos at all. */
  available(): boolean {
    return this.enabled && !!this.loadRuntime();
  }

  /**
   * The mattes `model` finds in `photo` (any image sharp reads, turned as its
   * EXIF says): one for the subject or sky, the whole of people and each area
   * of them, or the object in `box` (left, top, right, bottom, 0–1). `study`
   * names the photo, so two boxes on it share SAM's look at the photo.
   */
  find(photo: Buffer, model: FinderModel, options: { box?: readonly number[]; study?: string } = {}): Promise<FoundMatte[]> {
    if (!this.available()) throw new ServiceUnavailableException('Finding masks isn’t available right now.');
    if (this.waiting >= MAX_WAITING) {
      throw new ServiceUnavailableException('Virgo is finding masks for other photos. Try again in a minute.');
    }
    this.waiting += 1;
    const job = this.queue.then(async () => {
      try {
        if (model === 'people') return await this.findPeople(photo);
        if (model === 'object') {
          if (!options.box) throw new UnprocessableEntityException('An object needs a box drawn round it.');
          return [await this.findObject(photo, options.box, options.study)];
        }
        return [await this.findOne(photo, model)];
      } finally {
        this.waiting -= 1;
      }
    });
    this.queue = job.catch(() => undefined);
    return job;
  }

  // ---- the models ----

  private async findOne(photo: Buffer, model: 'subject' | 'sky'): Promise<FoundMatte> {
    const spec = MODELS[model];
    const pixels = await this.pixels(photo, spec.input);
    const session = await this.session(spec);
    const ort = this.loadRuntime()!;
    const side = spec.input;
    const result = await this.run(session, { [session.inputNames[0]]: new ort.Tensor('float32', toTensor(pixels.input, side, side), [1, 3, side, side]) }, spec.label);
    const matte = finishMatte(result[session.outputNames[0]].data, side, pixels.out, spec.refine ? { rgba: pixels.guide } : undefined);
    return this.matte(model, matte, pixels.out);
  }

  /** People: everyone ("person"), then each area, from the model's one answer. */
  private async findPeople(photo: Buffer): Promise<FoundMatte[]> {
    const spec = MODELS.people;
    const side = spec.input;
    const pixels = await this.pixels(photo, side);
    const session = await this.session(spec);
    const ort = this.loadRuntime()!;
    const result = await this.run(session, { [session.inputNames[0]]: new ort.Tensor('float32', toTensorSigned(pixels.input, side, side), [1, side, side, 3]) }, spec.label);
    const planes = softmaxPlanes(result[session.outputNames[0]].data, side * side, PEOPLE_CLASSES.length);
    const plane = (name: (typeof PEOPLE_CLASSES)[number]) => finishMatte(planes[PEOPLE_CLASSES.indexOf(name)], side, pixels.out, { rgba: pixels.guide });
    const background = plane('background');
    const person = new Uint8Array(background.length);
    for (let i = 0; i < person.length; i++) person[i] = 255 - background[i];
    const found = [await this.matte('person', person, pixels.out)];
    for (const area of PERSON_AREAS) found.push(await this.matte(area, plane(area), pixels.out));
    return found;
  }

  /** An object: SAM studies the photo once, then finds what is in the box. */
  private async findObject(photo: Buffer, box: readonly number[], study = ''): Promise<FoundMatte> {
    const spec = MODELS.object;
    const side = spec.input;
    const ort = this.loadRuntime()!;
    const pixels = await this.pixels(photo, side);
    let known = study ? this.studies.find((s) => s.photo === study) : undefined;
    if (!known) {
      const encoder = await this.session(spec);
      const results = await this.run(encoder, { [encoder.inputNames[0]]: new ort.Tensor('float32', toTensor(pixels.input, side, side), [1, 3, side, side]) }, spec.label);
      known = { photo: study, embeddings: results };
      if (study) this.studies = [known, ...this.studies].slice(0, STUDIES_KEPT);
    }
    const decoder = await this.session(spec.decoder!);
    const results = await this.run(
      decoder,
      {
        ...known.embeddings,
        input_points: new ort.Tensor('float32', new Float32Array(0), [1, 1, 0, 2]),
        input_labels: new ort.Tensor('int64', new BigInt64Array(0), [1, 1, 0]),
        input_boxes: new ort.Tensor('float32', Float32Array.from(box.map((v) => v * side)), [1, 1, 4]),
      },
      spec.label,
    );
    if (results.object_score_logits.data[0] < 0) {
      throw new UnprocessableEntityException('Nothing stood out in that box. Draw it closer round one thing.');
    }
    const [, , count, mh, mw] = results.pred_masks.dims;
    if (mh !== mw) throw new UnprocessableEntityException('The object finder answered in a shape the editor doesn’t know.');
    const best = bestMask(results.iou_scores.data.subarray(0, count));
    const logits = results.pred_masks.data.subarray(best * mh * mw, (best + 1) * mh * mw);
    const probability = new Float32Array(logits.length);
    for (let i = 0; i < logits.length; i++) probability[i] = 1 / (1 + Math.exp(-logits[i]));
    return this.matte(objectKey(box), finishMatte(probability, mh, pixels.out, { rgba: pixels.guide }), pixels.out);
  }

  // ---- pictures in and out ----

  /** The photo as the models read it, turned upright first, as the computer sees it. */
  private async pixels(photo: Buffer, side: number): Promise<Pixels> {
    let meta: Metadata;
    try {
      meta = await sharp(photo, { failOn: 'none' }).metadata();
    } catch {
      throw new UnprocessableEntityException('Virgo couldn’t read this photo.');
    }
    if (!meta.width || !meta.height) throw new UnprocessableEntityException('Virgo couldn’t read this photo.');
    const turned = (meta.orientation ?? 1) >= 5;
    const out = matteSize(turned ? meta.height : meta.width, turned ? meta.width : meta.height, MATTE_EDGE);
    const read = (width: number, height: number) =>
      sharp(photo, { failOn: 'none' }).rotate().resize(width, height, { fit: 'fill' }).removeAlpha().ensureAlpha().raw().toBuffer();
    const [input, guide] = await Promise.all([read(side, side), read(out.width, out.height)]);
    return { input, guide, out };
  }

  /**
   * A matte as an 8-bit greyscale PNG under MAX_FOUND_PNG, made smaller a
   * step at a time if it isn't (web matte-png.ts does the same).
   */
  private async matte(model: string, matte: Uint8Array, out: { width: number; height: number }): Promise<FoundMatte> {
    let width = out.width;
    let height = out.height;
    for (let attempt = 0; attempt < 6; attempt++) {
      const raw = sharp(Buffer.from(matte.buffer, matte.byteOffset, matte.byteLength), { raw: { width: out.width, height: out.height, channels: 1 } });
      const sized = width === out.width ? raw : raw.resize(width, height, { fit: 'fill' });
      const png = await sized.toColourspace('b-w').png({ compressionLevel: 9, adaptiveFiltering: true, palette: false }).toBuffer();
      if (png.length <= MAX_FOUND_PNG) return { model, width, height, png };
      width = Math.max(8, Math.round(width * 0.75));
      height = Math.max(8, Math.round(height * 0.75));
    }
    throw new UnprocessableEntityException('That mask came out too detailed to keep. Try again.');
  }

  // ---- the runtime, the files and the sessions ----

  private loadRuntime(): Runtime | null {
    if (this.runtime !== undefined) return this.runtime;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      this.runtime = require('onnxruntime-node') as Runtime;
    } catch (err) {
      this.logger.warn(`Mask finding is off: onnxruntime-node did not load (${err instanceof Error ? err.message : String(err)})`);
      this.runtime = null;
    }
    return this.runtime;
  }

  private async run(session: Session, feeds: Record<string, unknown>, label: string): Promise<Record<string, Tensor>> {
    try {
      return await session.run(feeds);
    } catch (err) {
      this.logger.error(`The ${label} finder failed: ${err instanceof Error ? err.message : String(err)}`);
      throw new ServiceUnavailableException(`Virgo couldn’t find the ${label} this time. Try again.`);
    }
  }

  /** A model's session, opened if it isn't, and kept while it is used. */
  private async session(file: ModelFile & { label?: string }): Promise<Session> {
    let held = this.sessions.get(file.file);
    if (!held) {
      const session = this.modelPath(file).then((path) =>
        this.loadRuntime()!.InferenceSession.create(path, {
          executionProviders: ['cpu'],
          // With the arena and memory pattern a 1024 × 1024 run held 8 to 12 GB;
          // without, about 420 MB, at the same speed (native-finder.ts).
          enableCpuMemArena: false,
          enableMemPattern: false,
          intraOpNumThreads: this.threads,
          graphOptimizationLevel: 'all',
        }),
      );
      held = { session, idle: null };
      this.sessions.set(file.file, held);
      session.catch(() => this.sessions.delete(file.file));
    }
    if (held.idle) clearTimeout(held.idle);
    const entry = held;
    entry.idle = setTimeout(() => {
      this.sessions.delete(file.file);
      if (file.file === MODELS.object.file) this.studies = [];
      void entry.session.then((s) => s.release()).catch(() => undefined);
    }, KEEP_MS);
    entry.idle.unref?.();
    try {
      return await entry.session;
    } catch (err) {
      this.logger.error(`Could not open ${file.file}: ${err instanceof Error ? err.message : String(err)}`);
      throw new ServiceUnavailableException('Virgo’s mask finder couldn’t start. Try again in a minute.');
    }
  }

  /** The model file on the volume, fetched and checked first if it isn't there yet. */
  private modelPath(file: ModelFile): Promise<string> {
    const path = join(this.dir, file.file);
    // Only ever renamed into place after its hash matched, so the right size here is the checked file.
    if (existsSync(path) && statSync(path).size === file.bytes) return Promise.resolve(path);
    let pending = this.downloads.get(file.file);
    if (!pending) {
      pending = this.download(file, path).finally(() => this.downloads.delete(file.file));
      this.downloads.set(file.file, pending);
    }
    return pending;
  }

  private async download(file: ModelFile, path: string): Promise<string> {
    mkdirSync(this.dir, { recursive: true });
    const partial = `${path}.part`;
    const hash = createHash('sha256');
    let loaded = 0;
    this.logger.log(`Fetching ${file.file} (${Math.round(file.bytes / 1e6)} MB)`);
    try {
      const response = await fetch(`${this.base}/${file.file}`, { signal: AbortSignal.timeout(20 * 60_000) });
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      const sink = createWriteStream(partial);
      try {
        for await (const chunk of Readable.fromWeb(response.body as WebReadableStream<Uint8Array>)) {
          const bytes = chunk as Buffer;
          hash.update(bytes);
          loaded += bytes.length;
          if (!sink.write(bytes)) await once(sink, 'drain');
        }
      } finally {
        await new Promise<void>((resolve) => sink.end(() => resolve()));
      }
      if (loaded !== file.bytes || hash.digest('hex') !== file.sha256) throw new Error('size or SHA-256 differs');
      renameSync(partial, path);
      this.logger.log(`Fetched ${file.file}`);
      return path;
    } catch (err) {
      rmSync(partial, { force: true });
      this.logger.error(`Could not fetch ${file.file}: ${err instanceof Error ? err.message : String(err)}`);
      throw new ServiceUnavailableException('Virgo’s mask finder is still getting ready. Try again in a few minutes.');
    }
  }
}
