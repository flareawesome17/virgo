import {
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Readable } from 'node:stream';

/**
 * Serving the desktop app's installers to people who have no GitHub account.
 *
 * The repository is private, so a release asset URL answers 404 to anybody not
 * signed in as a collaborator — a download page linking straight to GitHub
 * would be broken for every visitor it is built for. This module is the way
 * across: it holds a read-only token server-side, and hands out the bytes
 * under an address on api.virgo.ph.
 *
 * Nothing here decides *what* a release contains. The release workflow builds
 * the installers and attaches them; this reads back whatever it attached, so
 * adding a platform there needs no change here beyond a naming rule below.
 */

/** The platforms the desktop app is built for. */
export type DesktopPlatform = 'windows' | 'macos';

export interface DownloadAsset {
  filename: string;
  platform: DesktopPlatform;
  arch: 'x64' | 'arm64';
  /** What a button for this file should say. */
  label: string;
  /** The line under it, naming who it is for. */
  hint: string;
  /**
   * The one to offer first for this platform and architecture.
   *
   * Both macOS builds are recommended — for different machines. On Windows the
   * .exe is, and the .msi is not: they install the same app, and the MSI is
   * there for administrators deploying by policy rather than for a person
   * clicking a button.
   */
  recommended: boolean;
  /** Bytes, so the page can say how large the download is before it starts. */
  size: number;
  /** Absolute, and on this API rather than on GitHub. */
  url: string;
}

export interface LatestRelease {
  version: string;
  tag: string;
  publishedAt: string | null;
  assets: DownloadAsset[];
}

/**
 * The Android app, as a file rather than a store listing.
 *
 * Virgo is not on Google Play yet, so the only way onto an Android phone is the
 * APK. One build, not a list: EAS produces a single universal APK, so there is
 * no architecture to choose between and nothing for a visitor to get wrong.
 */
export interface AndroidBuild {
  /** The app's own version, 1.3.0 — not the desktop release's. */
  version: string;
  tag: string;
  filename: string;
  size: number;
  /** Absolute, and on this API rather than on GitHub. */
  url: string;
  publishedAt: string | null;
}

interface GitHubAsset {
  id: number;
  name: string;
  size: number;
  /** How many times GitHub has served the file. */
  download_count?: number;
}

/**
 * GitHub's own count of each installer, summed over every release.
 *
 * Read for the console, and only a floor: the files reach people through this
 * API and Cloudflare, so a download Cloudflare answered from its cache never
 * reaches GitHub. The Windows installer is also what the desktop updater
 * fetches, so its number includes updates.
 */
export interface ReleaseDownloadCounts {
  android: number;
  windows: number;
  macos: number;
  releases: number;
}

interface GitHubRelease {
  tag_name: string;
  name?: string | null;
  published_at: string | null;
  draft: boolean;
  prerelease: boolean;
  assets: GitHubAsset[];
}

/**
 * The dynamic-format response `tauri-plugin-updater` expects.
 *
 * Field names are Tauri's, `pub_date` included — the plugin deserialises this,
 * nothing of ours reads it.
 */
export interface UpdateManifest {
  version: string;
  notes?: string;
  pub_date?: string;
  url: string;
  signature: string;
}

/**
 * `a` is newer than `b`, compared numerically per part.
 *
 * 1.10.0 is newer than 1.9.0, which a string comparison gets backwards — and
 * that is exactly the release where somebody would notice, because every
 * installed copy would quietly stop being offered updates.
 */
function isNewer(a: string, b: string): boolean {
  const parse = (v: string) => v.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}

/** Every platform the download page offers a button for. */
const DESKTOP_PLATFORMS: readonly DesktopPlatform[] = ['windows', 'macos'];

/** `release` is recent enough to stand in for `newest` on one platform. */
function withinFallback(
  release: { published_at: string | null },
  newest: { published_at: string | null },
): boolean {
  if (!release.published_at || !newest.published_at) return release === newest;
  const gap = Date.parse(newest.published_at) - Date.parse(release.published_at);
  return gap <= PLATFORM_FALLBACK_DAYS * 24 * 60 * 60_000;
}

/**
 * A release tag, exactly as the release workflow validates it.
 *
 * Checked before the value reaches a URL because it is user input on a public
 * endpoint: without it, `..%2f..` in a tag would address paths on api.github.com
 * that this token can read and this endpoint should not expose.
 */
const TAG_PATTERN = /^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

/**
 * A mobile release tag — the same shape, prefixed.
 *
 * Separate from TAG_PATTERN rather than folded into it, because the two name
 * different products on different version lines: the desktop app is on 1.12.x
 * while the phone app is on 1.3.x. Sharing a pattern would let a mobile release
 * answer `/downloads/latest` and put an Android APK on a page headed "Virgo on
 * your desktop", captioned with a version belonging to neither.
 *
 * Anchored for the same reason as the one above: it reaches a github.com URL.
 */
const MOBILE_TAG_PATTERN =
  /^mobile-v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

/**
 * How long the release listing is held.
 *
 * The listing changes a few times a month; the rate limit is 5,000 requests an
 * hour. Without a cache a download page open in a few dozen tabs, each polling
 * on focus, is enough to spend it — and running out means the page fails for
 * everybody until the window rolls over.
 */
const CACHE_TTL_MS = 5 * 60_000;

/** How long the console's download counts are reused. */
const COUNTS_TTL_MS = 10 * 60_000;

/**
 * How the release list is read: newest first, a page of 100 (GitHub's
 * largest) at a time, up to RELEASE_PAGES pages, stopping at the first
 * release that answers.
 *
 * It used to be the first 20 only. The web app is released often, several
 * times on a busy day, and the phone app rarely, so the newest mobile release
 * sank out of that window: on 2026-10-05 mobile-v1.3.4 was 38th, the Android
 * download vanished from virgo.ph, and installed apps stopped hearing that an
 * update existed. One page of 100 covers that today, at the same single
 * request; the further pages are for whenever the phone app goes quiet for
 * longer.
 */
const RELEASES_PER_PAGE = 100;
const RELEASE_PAGES = 5;

/**
 * How much older than the newest desktop release a platform's installers may
 * be and still be offered, when the newest has none for that platform.
 *
 * A release's Mac leg can be cancelled while every other job succeeds: on
 * 2026-12-15 GitHub had no macOS runner to give v1.20.84 or v1.20.85, three
 * tries running, and the download page, which listed only the newest release
 * with any installer, dropped its Mac buttons altogether. Each platform now
 * comes from the newest release that has it. The limit is for a platform
 * dropped on purpose, which should leave the page rather than linger on a
 * build from months ago.
 */
const PLATFORM_FALLBACK_DAYS = 30;

@Injectable()
export class DownloadsService {
  private readonly logger = new Logger(DownloadsService.name);
  private cached: { at: number; release: LatestRelease } | null = null;
  /**
   * Cached separately, and caching `null` too: with no mobile release yet, an
   * uncached miss would walk twenty releases on every visit to the download
   * page for an answer that will not change for weeks.
   */
  private cachedAndroid: { at: number; build: AndroidBuild | null } | null = null;
  /**
   * The newest mobile version, for installed apps asking whether they are
   * behind. Every launch asks, so it is held like the listings are.
   */
  private cachedMobile: { at: number; latest: { version: string; tag: string } | null } | null = null;
  private cachedCounts: { at: number; counts: ReleaseDownloadCounts } | null = null;

  constructor(private readonly config: ConfigService) {}

  private get repository(): string {
    return (
      this.config.get<string>('GITHUB_REPOSITORY')?.trim() ||
      'flareawesome17/virgo'
    );
  }

  private get token(): string | undefined {
    // Not the deployment worker's token, despite doing the same job against
    // the same repository. That one lives DPAPI-encrypted under
    // deployment/windows/secrets and can be read only by the Windows account
    // running the scheduled task, which a Linux container cannot do. Separate
    // tokens also mean this one — reachable from the internet — can be revoked
    // without stopping deployments.
    return this.config.get<string>('GITHUB_DOWNLOADS_TOKEN')?.trim() || undefined;
  }

  private get publicApiUrl(): string {
    return (
      this.config.get<string>('PUBLIC_API_URL')?.trim().replace(/\/+$/, '') ||
      'https://api.virgo.ph'
    );
  }

  /**
   * Whether this deployment can serve downloads at all.
   *
   * Exposed so the endpoint can answer "not configured" distinctly from "no
   * release yet". They need different fixes and look identical from outside.
   */
  isConfigured(): boolean {
    return Boolean(this.token);
  }

  private async github(path: string, accept: string): Promise<Response> {
    const token = this.token;
    if (!token) {
      throw new NotFoundException(
        'Downloads are not configured on this server.',
      );
    }

    // GitHub answers this repository's release endpoints with an occasional
    // 404 that is not true — the same request repeated immediately succeeds.
    // Observed directly: three identical calls returned 404, the release, 404,
    // with the rate limit untouched at 5000/5000.
    //
    // A private repository returns 404 rather than 403 for anything the caller
    // may not see, so a transient internal state looks identical to "no such
    // release". Retrying is the only way to tell them apart, and it is cheap:
    // a genuine 404 costs two extra requests and still answers in well under a
    // second.
    const RETRYABLE = new Set([404, 500, 502, 503, 504]);
    let last: Response | undefined;

    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) {
        await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
      }

      last = await fetch(`https://api.github.com${path}`, {
        headers: {
          Accept: accept,
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'virgo-api',
        },
      });

      if (last.ok || !RETRYABLE.has(last.status)) return last;

      // Only the metadata calls are retried. An asset download follows a
      // redirect to storage and streams tens of megabytes; replaying that on a
      // transient failure would fetch the whole installer twice.
      if (accept === 'application/octet-stream') return last;

      this.logger.warn(
        `GitHub answered ${last.status} for ${path} (attempt ${attempt + 1} of 3)`,
      );
    }

    return last!;
  }

  /**
   * Names an installer from its filename.
   *
   * The names come from Tauri's bundler and carry the architecture but not the
   * audience — `Virgo_1.7.0_aarch64.dmg` is accurate and tells a photographer
   * nothing about whether it is the file for their laptop. Everything below
   * exists to turn that into "macOS (Apple Silicon) — M1, M2, M3 and later".
   *
   * An unrecognised file returns null and is dropped from the listing rather
   * than shown unlabelled: an unexplained download is worse than an absent one,
   * and the release also carries the deployment worker zip and its checksum,
   * which are not for end users at all.
   */
  private classify(asset: GitHubAsset, tag: string): DownloadAsset | null {
    const name = asset.name;
    const lower = name.toLowerCase();

    const base = {
      filename: name,
      size: asset.size,
      url: `${this.publicApiUrl}/downloads/${tag}/${encodeURIComponent(name)}`,
    };

    if (lower.endsWith('.msi')) {
      return {
        ...base,
        platform: 'windows',
        arch: 'x64',
        label: 'Windows (MSI)',
        hint: 'For administrators deploying by policy',
        recommended: false,
      };
    }

    if (lower.endsWith('.exe')) {
      return {
        ...base,
        platform: 'windows',
        arch: 'x64',
        label: 'Windows',
        hint: 'Windows 10 and 11, 64-bit',
        recommended: true,
      };
    }

    if (lower.endsWith('.dmg')) {
      // Tauri writes the Rust target's architecture, so Apple Silicon is
      // `aarch64` and Intel is `x64` or `x86_64` depending on the version.
      const isAppleSilicon = lower.includes('aarch64') || lower.includes('arm64');
      return {
        ...base,
        platform: 'macos',
        arch: isAppleSilicon ? 'arm64' : 'x64',
        label: isAppleSilicon ? 'macOS (Apple Silicon)' : 'macOS (Intel)',
        hint: isAppleSilicon
          ? 'M1, M2, M3 and later'
          : 'Intel-based Macs, 2020 and earlier',
        recommended: true,
      };
    }

    return null;
  }

  /**
   * Recognises the Android APK.
   *
   * Kept apart from `classify` above rather than added as another branch,
   * because that one's return type is what `/downloads/latest` lists and what
   * decides whether a release counts as having installers. An APK answering
   * true there would make a mobile release the "latest release with
   * installers" and empty the desktop page.
   */
  private isAndroidApk(asset: GitHubAsset): boolean {
    return asset.name.toLowerCase().endsWith('.apk');
  }

  /**
   * Recognises the macOS updater payload.
   *
   * Tauri's updater replaces the running `.app` from a tarball; a `.dmg` is a
   * disk image and cannot be applied as an update. So a release carries both:
   * the `.dmg` a person downloads once, and this, which only the updater ever
   * asks for.
   *
   * Deliberately not part of `classify`, for the same reason as the APK above
   * — the download page lists what `classify` returns, and a Mac user offered
   * a `.tar.gz` beside the `.dmg` would reasonably wonder which one they are
   * supposed to want. It still has to be served, though, because the manifest
   * points the updater at `/downloads/<tag>/<name>`.
   */
  private isMacUpdaterArchive(asset: GitHubAsset): boolean {
    return asset.name.toLowerCase().endsWith('.app.tar.gz');
  }

  /**
   * What a Tauri dynamic updater endpoint answers with.
   *
   * Field names are Tauri's, including the snake_case `pub_date` — this is
   * deserialised by the plugin, not read by anything of ours.
   */
  private async updateFor(
    target: string,
    arch: string,
    currentVersion: string,
    bundle?: string,
  ): Promise<UpdateManifest | null> {
    // `target` is the plugin's own word for the platform: `windows` or
    // `darwin`. Anything else has never been built here.
    if (target !== 'windows' && target !== 'darwin') return null;

    // The newest release that carries this platform's signed installer, not
    // the newest release: a release whose Mac leg never ran still updates
    // Windows, and must not leave every Mac on whatever it has (see
    // PLATFORM_FALLBACK_DAYS).
    const { found } = await this.walkReleases((candidate) => {
      if (!TAG_PATTERN.test(candidate.tag_name)) return null;
      const installer = this.updaterInstaller(candidate, target, arch, bundle);
      return installer &&
        candidate.assets.some((asset) => asset.name === `${installer.name}.sig`)
        ? candidate
        : null;
    });
    const release = found ?? (await this.newestReleaseWithInstallers());
    if (!release) return null;

    const version = release.tag_name.replace(/^v/, '');
    if (!isNewer(version, currentVersion)) return null;

    // Windows has two installers for the same app, and an update has to come
    // from the one that put it there. The MSI installs for the whole machine
    // and the NSIS installer for the current user, into different folders, so
    // running the NSIS installer over an MSI install does not update it: it
    // installs a second copy beside the first.
    //
    // The plugin says which one it is through `{{bundle_type}}` in the query
    // string. Only the exact word `msi` changes anything. Every copy installed
    // before the query string existed sends nothing, and a binary the bundler
    // never patched sends `unknown`; both keep getting the NSIS installer,
    // which is what they were offered before. The value is from the caller, so
    // it picks between two of the release's own files and does nothing else.
    const wantsMsi = target === 'windows' && bundle === 'msi';

    // What the updater actually applies. On Windows that is the NSIS
    // installer, or the MSI for an MSI install; on macOS it is the .app
    // tarball, never the .dmg, which is a disk image the updater has no way to
    // unpack over a running app.
    //
    // macOS also has to match the architecture, because a release carries both
    // and handing an Intel Mac the Apple Silicon build would install something
    // that cannot run. The plugin sends `aarch64` or `x86_64`; the release
    // names them `aarch64` and `x64`, following the .dmg names.
    const installer = this.updaterInstaller(release, target, arch, bundle);

    // The .sig beside it is what proves the download is ours. Both come from
    // the same build; a release carrying one without the other is not offered
    // at all, because the plugin would download the installer and then refuse
    // it.
    //
    // An MSI install with no signed MSI to go to is offered nothing, not the
    // NSIS installer instead. That substitute is the second-copy problem
    // above; staying on the current version until a release carries its MSI
    // is the better of the two.
    const signatureAsset = installer
      ? release.assets.find((asset) => asset.name === `${installer.name}.sig`)
      : undefined;

    if (!installer || !signatureAsset) {
      const what = wantsMsi
        ? 'MSI'
        : target === 'windows'
          ? 'Windows installer'
          : `macOS ${arch} build`;
      this.logger.warn(
        `${release.tag_name} has no signed ${what} — not offering an update.`,
      );
      return null;
    }

    const signature = await this.readAssetText(signatureAsset.id);
    if (!signature) return null;

    return {
      version,
      notes: release.name || undefined,
      pub_date: release.published_at ?? undefined,
      url: `${this.publicApiUrl}/downloads/${release.tag_name}/${encodeURIComponent(installer.name)}`,
      signature: signature.trim(),
    };
  }

  /** The file the updater applies for this platform, as `updateFor` explains. */
  private updaterInstaller(
    release: GitHubRelease,
    target: string,
    arch: string,
    bundle?: string,
  ): GitHubAsset | undefined {
    if (target === 'windows' && bundle === 'msi') {
      return release.assets.find((asset) => asset.name.toLowerCase().endsWith('.msi'));
    }
    if (target === 'windows') {
      return release.assets.find((asset) => asset.name.toLowerCase().endsWith('-setup.exe'));
    }
    const suffix =
      arch === 'aarch64' || arch === 'arm64' ? '_aarch64.app.tar.gz' : '_x64.app.tar.gz';
    return release.assets.find((asset) => asset.name.toLowerCase().endsWith(suffix));
  }

  /** Public wrapper, so the controller does not reach into the private half. */
  async getUpdate(
    target: string,
    arch: string,
    currentVersion: string,
    bundle?: string,
  ): Promise<UpdateManifest | null> {
    return this.updateFor(target, arch, currentVersion, bundle);
  }

  /**
   * A small asset's contents, as text.
   *
   * Only ever used for `.sig` files, which are a single short line. Anything
   * larger has no business being read into memory here — the installers
   * themselves are streamed by `openAsset`.
   */
  private async readAssetText(assetId: number): Promise<string | null> {
    const response = await this.github(
      `/repos/${this.repository}/releases/assets/${assetId}`,
      'application/octet-stream',
    );
    if (!response.ok) {
      this.logger.error(
        `Reading asset ${assetId} failed: ${response.status} ${response.statusText}`,
      );
      return null;
    }
    return response.text();
  }

  /**
   * Walks published releases newest first until `pick` returns something,
   * reading a page at a time (see RELEASE_PAGES). `failed` is the response of
   * a page GitHub would not give, so each caller can say what a failure means
   * for it.
   *
   * Drafts are always skipped. Prereleases are skipped unless `prereleases`
   * is set, which only the Android download does (see `getAndroid`).
   */
  private async walkReleases<T>(
    pick: (release: GitHubRelease) => T | null,
    { prereleases = false }: { prereleases?: boolean } = {},
  ): Promise<{ found: T | null; failed?: Response }> {
    for (let page = 1; page <= RELEASE_PAGES; page++) {
      const response = await this.github(
        `/repos/${this.repository}/releases?per_page=${RELEASES_PER_PAGE}&page=${page}`,
        'application/vnd.github+json',
      );
      if (!response.ok) return { found: null, failed: response };

      const releases = (await response.json()) as GitHubRelease[];
      for (const release of releases) {
        if (release.draft || (release.prerelease && !prereleases)) continue;
        const hit = pick(release);
        if (hit !== null) return { found: hit };
      }
      // A short page is the last one.
      if (releases.length < RELEASES_PER_PAGE) break;
    }
    return { found: null };
  }

  /**
   * GitHub's download counts for the APK and the desktop installers.
   *
   * Null when downloads are not configured or GitHub cannot be read, so the
   * console can say "not available" rather than show a zero. Cached for ten
   * minutes: the console polls its page, and five pages of releases per look
   * would spend the token's rate limit for a number that moves slowly.
   */
  async releaseDownloadCounts(): Promise<ReleaseDownloadCounts | null> {
    if (this.cachedCounts && Date.now() - this.cachedCounts.at < COUNTS_TTL_MS) {
      return this.cachedCounts.counts;
    }
    if (!this.isConfigured()) return null;

    const counts: ReleaseDownloadCounts = { android: 0, windows: 0, macos: 0, releases: 0 };
    try {
      for (let page = 1; page <= RELEASE_PAGES; page++) {
        const response = await this.github(
          `/repos/${this.repository}/releases?per_page=${RELEASES_PER_PAGE}&page=${page}`,
          'application/vnd.github+json',
        );
        if (!response.ok) return this.cachedCounts?.counts ?? null;
        const releases = (await response.json()) as GitHubRelease[];
        for (const release of releases) {
          if (release.draft) continue;
          counts.releases++;
          for (const asset of release.assets) {
            const n = asset.download_count ?? 0;
            const lower = asset.name.toLowerCase();
            if (lower.endsWith('.apk')) counts.android += n;
            else if (lower.endsWith('.exe') || lower.endsWith('.msi')) counts.windows += n;
            else if (lower.endsWith('.dmg')) counts.macos += n;
          }
        }
        if (releases.length < RELEASES_PER_PAGE) break;
      }
    } catch (err) {
      this.logger.warn(`Could not read release download counts: ${String(err)}`);
      return this.cachedCounts?.counts ?? null;
    }

    this.cachedCounts = { at: Date.now(), counts };
    return counts;
  }

  /**
   * The newest mobile release, whether or not it carries a file.
   *
   * This is what an installed app asks to find out it is out of date. Separate
   * from `getAndroid` because that one requires an APK — correct for a
   * download page, wrong here: an iOS-only release still means every Android
   * and iOS copy in the wild is behind, and answering null would tell them all
   * they were current.
   *
   * Only the version is needed. What the app does about it differs per
   * platform — TestFlight or the App Store on iOS, the APK on Android — and
   * that is the app's business, not this endpoint's.
   *
   * Prereleases do not count. Every installed copy older than the answer shows
   * "Virgo X is available" and sends iPhones to the App Store, so a version
   * must not be announced before the App Store has it. A new APK goes up as a
   * prerelease first: `getAndroid` serves it, this keeps quiet, and making it
   * a full release once App Review passes is what announces it.
   */
  async getMobileLatest(): Promise<{ version: string; tag: string } | null> {
    if (this.cachedMobile && Date.now() - this.cachedMobile.at < CACHE_TTL_MS) {
      return this.cachedMobile.latest;
    }

    const { found, failed } = await this.walkReleases((release) =>
      MOBILE_TAG_PATTERN.test(release.tag_name)
        ? { version: release.tag_name.replace(/^mobile-v/, ''), tag: release.tag_name }
        : null,
    );
    // Stale over empty: a failed read must not tell every installed app it is current.
    if (failed) return this.cachedMobile?.latest ?? null;

    this.cachedMobile = { at: Date.now(), latest: found };
    return found;
  }

  /**
   * The Android APK from the newest mobile release, or null.
   *
   * Walks the list for the same reason `getLatest` does: a mobile release cut
   * without an APK attached should fall back to the previous one that has a
   * file somebody can actually install, rather than advertising nothing.
   *
   * Null is an ordinary answer, not an error — it is what every deployment
   * says until the first mobile release exists, and the page reads it as "no
   * Android download yet" rather than as a failure.
   *
   * Prereleases count here, unlike in `getMobileLatest`: somebody installing
   * from virgo.ph should get the newest APK even while that version waits for
   * App Review and is kept from the update banner.
   */
  async getAndroid(): Promise<AndroidBuild | null> {
    if (this.cachedAndroid && Date.now() - this.cachedAndroid.at < CACHE_TTL_MS) {
      return this.cachedAndroid.build;
    }

    const { found, failed } = await this.walkReleases<AndroidBuild>((release) => {
      if (!MOBILE_TAG_PATTERN.test(release.tag_name)) return null;
      const apk = release.assets.find((asset) => this.isAndroidApk(asset));
      if (!apk) return null;
      return {
        version: release.tag_name.replace(/^mobile-v/, ''),
        tag: release.tag_name,
        filename: apk.name,
        size: apk.size,
        url: `${this.publicApiUrl}/downloads/${release.tag_name}/${encodeURIComponent(apk.name)}`,
        publishedAt: release.published_at,
      };
    }, { prereleases: true });

    if (failed) {
      this.logger.error(
        `Listing releases for Android failed: ${failed.status} ${failed.statusText}`,
      );
      // Stale over empty, same as the desktop listing.
      return this.cachedAndroid?.build ?? null;
    }

    this.cachedAndroid = { at: Date.now(), build: found };
    return found;
  }

  /** The raw release behind `getLatest`, for callers that need its assets. */
  private async newestReleaseWithInstallers(): Promise<GitHubRelease | null> {
    const { found } = await this.walkReleases((release) =>
      TAG_PATTERN.test(release.tag_name) &&
      release.assets.some((asset) => this.classify(asset, release.tag_name))
        ? release
        : null,
    );
    return found;
  }

  /**
   * The newest published release that actually carries installers.
   *
   * `/releases/latest` is deliberately not used: it answers with the newest
   * non-draft release whether or not the desktop job attached anything to it,
   * so a release cut while that job was failing would leave the download page
   * describing a version nobody can download. Walking the list and taking the
   * first with recognisable assets degrades to the previous working release
   * instead, which is the behaviour somebody visiting the page wants.
   */
  async getLatest(): Promise<LatestRelease> {
    if (this.cached && Date.now() - this.cached.at < CACHE_TTL_MS) {
      return this.cached.release;
    }

    // The newest release with any installer names the page; each platform's
    // buttons come from the newest release that has that platform, within
    // PLATFORM_FALLBACK_DAYS of it. The walk stops once every platform has one.
    let newest: GitHubRelease | null = null;
    const byPlatform = new Map<DesktopPlatform, DownloadAsset[]>();
    const { failed: response } = await this.walkReleases((release) => {
      if (!TAG_PATTERN.test(release.tag_name)) return null;
      const assets = release.assets
        .map((asset) => this.classify(asset, release.tag_name))
        .filter((asset): asset is DownloadAsset => asset !== null);
      if (assets.length === 0) return null;

      newest ??= release;
      if (!withinFallback(release, newest)) return true;
      for (const platform of DESKTOP_PLATFORMS) {
        if (byPlatform.has(platform)) continue;
        const mine = assets.filter((asset) => asset.platform === platform);
        if (mine.length === 0) continue;
        // Said on the button when it is not the version the page is headed
        // with, so a Mac user is not told 1.20.85 and handed 1.20.83.
        const older = release !== newest;
        byPlatform.set(
          platform,
          older
            ? mine.map((asset) => ({
                ...asset,
                hint: `${asset.hint} · version ${release.tag_name.replace(/^v/, '')}`,
              }))
            : mine,
        );
      }
      return byPlatform.size === DESKTOP_PLATFORMS.length ? true : null;
    });

    const top = newest as GitHubRelease | null;
    const found: LatestRelease | null = top
      ? {
          version: top.tag_name.replace(/^v/, ''),
          tag: top.tag_name,
          publishedAt: top.published_at,
          assets: [...byPlatform.values()]
            .flat()
            // Windows first, then Apple Silicon, then Intel — the order the
            // page reads top to bottom, so it does not have to re-sort.
            .sort((a, b) => {
              if (a.platform !== b.platform) return a.platform === 'windows' ? -1 : 1;
              return a.arch === b.arch ? 0 : a.arch === 'arm64' ? -1 : 1;
            }),
        }
      : null;

    if (response) {
      this.logger.error(
        `Listing releases failed: ${response.status} ${response.statusText}`,
      );
      // Stale is better than nothing: GitHub being briefly unavailable should
      // not empty a page that was correct a minute ago.
      if (this.cached) return this.cached.release;

      // The status is named in the response, not only in the log.
      //
      // Without it, a token GitHub rejects and a token that is merely missing
      // look identical from outside — and diagnosing it needs a shell on the
      // production host, which is a poor requirement for "the download page is
      // empty". This is not sensitive: it says the server cannot read its own
      // releases, which the empty page already says.
      const reason =
        response.status === 401
          ? 'the configured token was rejected'
          : response.status === 403
            ? 'the configured token is forbidden or rate limited'
            : response.status === 404
              ? 'the configured token cannot see the repository — check it lists this repository and grants Contents: Read'
              : `GitHub answered ${response.status}`;

      throw new NotFoundException(
        `No downloads are available right now: ${reason}.`,
      );
    }

    if (!found) throw new NotFoundException('No downloads are available yet.');

    this.cached = { at: Date.now(), release: found };
    return found;
  }

  /**
   * Resolves a requested file to a real asset on a real release.
   *
   * The filename is matched against what the release actually carries rather
   * than trusted and appended to a URL. That is what keeps this endpoint from
   * being a way to read arbitrary paths on api.github.com with the server's
   * token, and it is the reason the asset id — not the name — is what the
   * download below is fetched by.
   */
  private async findAsset(
    tag: string,
    filename: string,
  ): Promise<{ id: number; name: string; size: number }> {
    // Either product's tag. Both are anchored, so neither can carry a path
    // segment into the github.com URL built below.
    if (!TAG_PATTERN.test(tag) && !MOBILE_TAG_PATTERN.test(tag)) {
      throw new NotFoundException('No such download.');
    }

    const response = await this.github(
      `/repos/${this.repository}/releases/tags/${tag}`,
      'application/vnd.github+json',
    );

    if (!response.ok) {
      this.logger.error(
        `Looking up ${tag} failed: ${response.status} ${response.statusText}`,
      );
      // Not "no such download": after three attempts this is a failure to
      // reach GitHub, and saying otherwise sends whoever is debugging it to
      // look for a missing file that is sitting right there on the release.
      // That is precisely what happened — every installer 404'd while the
      // download page listed them, because the page reads a cached listing and
      // this does not.
      throw new ServiceUnavailableException(
        `Could not reach the release store (GitHub answered ${response.status}). Try again in a moment.`,
      );
    }

    const release = (await response.json()) as GitHubRelease;
    if (release.draft) throw new NotFoundException('No such download.');

    const asset = release.assets.find((candidate) => candidate.name === filename);
    // Only files this module is willing to describe are files it will serve.
    // Without this the deployment worker zip, which is on every release and is
    // not for end users, would be downloadable by name.
    if (
      !asset ||
      !(
        this.classify(asset, tag) ||
        this.isAndroidApk(asset) ||
        this.isMacUpdaterArchive(asset)
      )
    ) {
      throw new NotFoundException('No such download.');
    }

    return { id: asset.id, name: asset.name, size: asset.size };
  }

  /**
   * Opens an installer for streaming.
   *
   * GitHub answers this with a redirect to a signed, short-lived CDN URL that
   * needs no credentials. `fetch` follows it, and drops the Authorization
   * header on the way because the redirect crosses origins — which is both
   * correct and necessary, since sending this token to a storage host would
   * leak it.
   *
   * The bytes are then relayed rather than the caller being redirected. That
   * costs bandwidth this server has, and buys a download that stays on
   * api.virgo.ph instead of bouncing somebody to a githubusercontent.com
   * address for a private repository they cannot see.
   */
  async openAsset(
    tag: string,
    filename: string,
  ): Promise<{ name: string; size: number; body: Readable }> {
    const asset = await this.findAsset(tag, filename);

    const response = await this.github(
      `/repos/${this.repository}/releases/assets/${asset.id}`,
      'application/octet-stream',
    );

    if (!response.ok || !response.body) {
      this.logger.error(
        `Fetching asset ${asset.id} failed: ${response.status} ${response.statusText}`,
      );
      // Same distinction as above: the asset was found a moment ago, so a
      // failure here is the store being unreachable rather than the file being
      // absent.
      throw new ServiceUnavailableException(
        `Could not fetch that download (GitHub answered ${response.status}). Try again in a moment.`,
      );
    }

    return {
      name: asset.name,
      size: asset.size,
      body: Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]),
    };
  }
}
