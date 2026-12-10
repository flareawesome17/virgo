import type { NextConfig } from 'next';

/**
 * The desktop build, which differs from the hosted one only in how images are
 * handled — for now.
 *
 * The intent is that it stops shipping a Node runtime: every signed-in page is
 * client-rendered and talks to api.virgo.ph directly, so the server exists only
 * to hand over files. `output: 'export'` is how that would work, and the pages
 * are ready for it — the groundwork is in this tree.
 *
 * It is not switched on, because the export still fails. robots.ts and
 * sitemap.ts read the request host, since one deployment answers for both
 * virgo.ph and web.virgo.ph and they want opposite answers, so neither can be
 * prerendered — and export refuses a route handler it cannot prerender.
 * `export const dynamic` must be a literal, so it cannot vary per build, and
 * pageExtensions does not work for metadata routes. Excluding them needs a
 * build step that does not exist yet.
 *
 * Turning this on before that exists breaks `npm run stage`, and with it every
 * desktop installer.
 */
const DESKTOP = process.env.NEXT_PUBLIC_VIRGO_DESKTOP === '1';

type RemotePattern = Exclude<NonNullable<NonNullable<NextConfig['images']>['remotePatterns']>[number], URL>;

/**
 * The storage hosts `next/image` may fetch from: this app's own buckets, and
 * no one else's.
 *
 * The optimiser fetches whatever it is allowed to and serves it from this
 * domain. `*.s3.us-east-005.backblazeb2.com` allowed every B2 bucket in the
 * region, so it could be pointed at a stranger's bucket and made to serve
 * their files as ours.
 *
 * The names are the API's own settings (B2_ENDPOINT, B2_BUCKET_NAME and
 * B2_MEDIA_BUCKET_NAME), read when `next build` runs. The build writes this
 * list into its output, so setting them on a running container changes
 * nothing: the release workflow passes them in as build arguments, from the
 * repository variables of the same names. They are not secret; each bucket's
 * name is in every signed link to it.
 *
 * A build without them keeps the region-wide pattern it had before, and says
 * so, rather than shipping a site whose album photos all fail to load.
 */
function storageImagePatterns(): RemotePattern[] {
  const endpoint = (process.env.B2_ENDPOINT ?? '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '')
    .toLowerCase();
  const buckets = [
    ...new Set([process.env.B2_BUCKET_NAME, process.env.B2_MEDIA_BUCKET_NAME].map((name) => (name ?? '').trim()).filter(Boolean)),
  ];

  if (!endpoint || buckets.length === 0) {
    if (!DESKTOP && process.env.NODE_ENV === 'production') {
      console.warn(
        'next.config: B2_ENDPOINT and B2_BUCKET_NAME / B2_MEDIA_BUCKET_NAME are not set, so next/image ' +
          'accepts every bucket in us-east-005. Set them as build arguments to limit it to this app\'s own.',
      );
    }
    return [
      { protocol: 'https', hostname: '*.s3.us-east-005.backblazeb2.com' },
      { protocol: 'https', hostname: 's3.us-east-005.backblazeb2.com' },
    ];
  }

  // A wrong value would break every album photo, so it stops the build here.
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(endpoint)) {
    throw new Error(`next.config: B2_ENDPOINT is not a host name: ${JSON.stringify(endpoint)}`);
  }
  for (const bucket of buckets) {
    if (!/^[A-Za-z0-9-]+$/.test(bucket)) {
      throw new Error(`next.config: not a bucket name: ${JSON.stringify(bucket)}`);
    }
  }

  return buckets.flatMap((bucket): RemotePattern[] => [
    // Virtual-host style, which signed links use: `<bucket>.<endpoint>`.
    { protocol: 'https', hostname: `${bucket.toLowerCase()}.${endpoint}` },
    // Path-style, if B2_FORCE_PATH_STYLE is ever turned on: the bucket is
    // the first segment of the path.
    { protocol: 'https', hostname: endpoint, pathname: `/${bucket}/**` },
  ]);
}

const nextConfig: NextConfig = {
  /**
   * Stops the response announcing `x-powered-by: Next.js`.
   *
   * It tells an attacker which stack and therefore which CVEs to try, and
   * buys nothing in return.
   */
  poweredByHeader: false,

  /**
   * Security headers. There were none of any kind on either hostname.
   *
   * Deliberately excludes a full Content-Security-Policy: a real one needs
   * per-request nonces for Next's inline bootstrap, and a wrong CSP breaks
   * the site silently for whoever loads it first. `frame-ancestors` is the
   * one directive that governs no resource loading at all, so it is safe to
   * ship on its own and is the modern half of X-Frame-Options.
   */
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          // Two years is the usual floor for preload eligibility, but
          // `preload` itself is intentionally absent — submitting to the
          // browser preload list is very hard to reverse, and that is a
          // decision to take on purpose rather than inherit from a config.
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains',
          },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // Nothing embeds this app today and it holds authenticated
          // sessions, so framing is refused outright. If client galleries
          // ever need embedding, that becomes an explicit allowance here.
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          // geolocation stays open to same-origin because Nearby depends on
          // it (useNearby.ts), and the microphone because voice notes in
          // chat record through it (chat phase 5). Closed, the browser
          // refuses getUserMedia before it ever asks. The camera is used
          // nowhere on web.
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(self), geolocation=(self)',
          },
        ],
      },
      {
        // The story site's media (posters, the hero loop, the OG video, map
        // levels, grain). Every file there carries a content hash in its name
        // — publish.mjs writes them — so a file never changes under its URL
        // and can be cached for good. Never put an unhashed file here.
        source: '/redesign/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
    ];
  },

  /**
   * Bundles the server and only the modules it actually reaches, so the Docker
   * image carries a fraction of node_modules. Required by the Dockerfile,
   * which copies `.next/standalone`.
   */
  output: 'standalone',

  experimental: {
    /**
     * The desktop app's server keeps the pages it renders in memory only.
     *
     * Written to disk they landed inside the installed app, where an update
     * left them behind, and the next version served an album as an older one
     * had saved it, old scripts and all: the photo viewer opened without Edit
     * until the page was rendered again. (On a Mac they would be written into
     * the signed app bundle.) The installer now also clears the old files
     * (desktop/src-tauri/windows/installer-hooks.nsh). The website's server
     * starts from a fresh image on every release, so it keeps the default.
     */
    isrFlushToDisk: !DESKTOP,
  },

  /**
   * `web.tsx` is how a page is kept out of a static export.
   *
   * The marketing landing and download pages are force-dynamic and cannot be
   * exported, and mean nothing in an app bundle. Naming them `page.web.tsx`
   * lets a future desktop build drop `web.tsx` from this list and stop seeing
   * them as routes at all.
   *
   * Listed unconditionally today, so both builds include them — the desktop
   * build is still `standalone` and renders them like any other page. This
   * only starts to matter when the export does.
   */
  // `dev.tsx` / `dev.ts`: the story site's asset lab (/story-lab), routed by
  // `next dev` only. A production build never sees those files, so they are
  // neither compiled nor traced into the standalone output.
  pageExtensions: [
    ...(process.env.NODE_ENV === 'development' ? ['dev.tsx', 'dev.ts'] : []),
    'web.tsx',
    'web.ts',
    'tsx',
    'ts',
  ],

  /**
   * Where media is fetched from. Listed explicitly rather than with a
   * wildcard: `next/image` fetches and re-serves whatever is allowed here, so
   * an open list is an open proxy.
   *
   * The bucket is private, so URLs are presigned and point at the S3 endpoint
   * rather than at the CDN. `cdn.virgo.ph` stays listed because avatars and
   * any cover_url stored before the change still resolve through it.
   */
  images: {
    /**
     * Off in the desktop build, where this server runs on the user's own
     * machine. There the optimiser saves no bandwidth — it downloads the full
     * original to resize it locally — and it would pull sharp's native
     * binaries into the app bundle, where notarisation needs each one signed
     * and the Intel build would carry the runner's arm64 copies.
     * desktop/scripts/stage-web.mjs strips sharp out accordingly.
     */
    unoptimized: DESKTOP,
    remotePatterns: [{ protocol: 'https', hostname: 'cdn.virgo.ph' }, ...storageImagePatterns()],
  },

  /**
   * LibRaw's WebAssembly loader (the editor's RAW worker) reaches for Node's
   * `module` when it runs under Node. It never does in a page, but bundlers
   * resolve the import anyway; in the browser it is an empty stand-in.
   */
  turbopack: {
    resolveAlias: { module: { browser: './src/lib/photo-edit/no-node.ts' } },
  },
  webpack(config, { isServer }) {
    if (!isServer) config.resolve.fallback = { ...config.resolve.fallback, module: false };
    return config;
  },
};

export default nextConfig;
