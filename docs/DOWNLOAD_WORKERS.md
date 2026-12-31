# Download workers

Every file a client downloads from a gallery passes through Virgo's own server,
and "Download all" builds a zip of the album there first. Until these workers
the API did both, in the same process that serves every other request, so a few
clients downloading weddings slowed the app down for everybody.

Download workers are separate containers that do only this.

```text
client.virgo.ph --> Cloudflare Tunnel --> downloads (nginx, the load balancer)
                                              |
             a file or a zip -----------------+--> download-worker 1
                                              +--> download-worker 2
             the gallery, and the rest -------+--> api
```

## How the work is shared

- **Each new download goes to the worker with the fewest running.** If a worker
  does not answer, the balancer asks the other, and then the API. The client
  does not notice.
- **Zips wait in one line, in the `download_zips` table.** A worker with a free
  hand takes the next one, so it does not matter which worker a client reached.
  Photographers take turns, and small zips go ahead of big ones, but nothing is
  passed over for more than ten minutes.
- **Finished zips are on one disk volume** that every worker and the API share,
  so any of them can send a zip that another built. A restart no longer loses
  them.
- **A zip being built is a lease.** If its worker dies, another starts it again
  within about a minute. If the worker is stopped normally, it hands it back at
  once.

The balancer's rules are in `deployment/downloads/nginx.conf`. CI runs that file
on the real nginx image with `deployment/downloads/test.mjs`.

## What a client notices when a worker stops

| | |
| --- | --- |
| A release, or a worker told to stop | Downloads under way have 100 seconds to finish. New ones go elsewhere at once |
| A worker crashes | Downloads it was sending break. A zip, or a file already kept on this server, carries on where it was when the browser resumes it. New ones go elsewhere, in the first seconds up to 3 s late |
| No worker is running | The API sends the files and builds the zips itself, within a minute. This is also what happens in development, and on a server whose compose file has no workers yet |

## How many

`DOWNLOAD_WORKERS` in `.env` is how many run, 2 when unset. `DOWNLOAD_WORKER_ZIPS`
is how many zips each builds at once, also 2.

More workers do not make a download faster. They all share this server's
internet line, and that is the limit first. Two are there so that one can stop
or restart. Add more only if the workers' memory or CPU is what runs out.

One visitor may have 6 downloads from storage running in each process that
serves them: up to 12 with two workers, and 6 more from the API's own address.
The per-minute limits count the same way. The photographer's monthly allowance
does not: there is one count, in the database.

After changing it, from `C:\VirgoProduction`:

```powershell
docker compose -f docker-compose.prod.yml up -d --no-deps api download-worker
```

`api` is in that command because it alerts when fewer workers than this are
running. Recreating it interrupts requests for a few seconds.

## Alerts

The same check and emails as for the media workers
([MEDIA_WORKERS.md](MEDIA_WORKERS.md#alerts)):

| Alert | Means |
| --- | --- |
| Album downloads are failing | At least 3, and half, of the zips prepared in the last hour failed |
| A download worker has stopped | Fewer than `DOWNLOAD_WORKERS` are running. `DOWNLOAD_WORKERS=0` turns this one off |

They do not cover the balancer. If it stops, `client.virgo.ph` does not open at
all; see [Going back](#going-back).

## Looking at them

```powershell
docker compose -f docker-compose.prod.yml ps download-worker downloads
```

```powershell
docker compose -f docker-compose.prod.yml logs --tail 100 download-worker
```

The balancer's log has one line for each request: the time, the status, which
worker, what the worker answered, bytes and seconds. It never has the address,
because the token in it is all anybody needs to open the gallery.

```powershell
docker logs --tail 100 virgo-downloads
```

## First installation

As for the media workers, a release does not change the compose file, the
deploy scripts or the balancer's config on the server. They are put there by
hand, once, **after** the first release that contains the workers is live. Until
the last step nothing changes for clients.

1. Keep copies of `C:\VirgoProduction\docker-compose.prod.yml` and
   `C:\VirgoProduction\scripts\Virgo.Deployment.psm1`.
2. Replace both, and add `C:\VirgoProduction\deployment\downloads\nginx.conf`.
   The compose file and the config come from the repository at the released tag,
   the scripts from the release's `virgo-production-worker-<tag>.zip`
   ([AUTOMATIC_DEPLOYMENT.md](AUTOMATIC_DEPLOYMENT.md)). Compare the compose
   file with the one on the server first: anything changed only there would be
   lost.
3. Start the workers and the balancer, then the API so that it knows how many
   workers to expect. Name the services, as here:

   ```powershell
   docker compose -f docker-compose.prod.yml up -d --no-deps download-worker downloads
   ```

   ```powershell
   docker compose -f docker-compose.prod.yml up -d --no-deps api
   ```

4. Check three things before going on. Two download workers and the balancer
   are `healthy` (it takes up to a minute):

   ```powershell
   docker compose -f docker-compose.prod.yml ps download-worker downloads
   ```

   The API knows of them: `Leaving building zips to 2 download worker(s)`.

   ```powershell
   docker compose -f docker-compose.prod.yml logs --tail 200 api | Select-String "download worker"
   ```

   And the balancer sends a download to one of them. The first command says
   `403 Forbidden`, which is right, as there is no such gallery. The line that
   the second one shows for it must have the address of a worker, not of the API:
   compare it with the third.

   ```powershell
   docker exec virgo-downloads wget -S -O /dev/null http://127.0.0.1/s/none/zip
   ```

   ```powershell
   docker logs --tail 5 virgo-downloads
   ```

   ```powershell
   docker exec virgo-downloads nslookup download-worker
   ```

5. In Cloudflare (Zero Trust, Networks, Tunnels, the production tunnel, Public
   Hostnames), change the service of `client.virgo.ph` from `http://api:3000` to
   `http://downloads:80`. It takes effect within seconds. Open a client link and
   download a file and an album.

6. Optional. "Download selected" in the signed-in apps downloads from
   `api.virgo.ph`, so it stays with the API. To move it too, add a public
   hostname `api.virgo.ph` with the path `^/storage/zip/[^/]+$` and the service
   `http://downloads:80`, **above** the existing `api.virgo.ph` one: the first
   that matches is used.

Every later release recreates the workers by itself, last, and leaves the
balancer running. After changing the balancer's config, copy it over and have
nginx check it:

```powershell
docker exec virgo-downloads nginx -t
```

Only if that says `test is successful`, have nginx use it. Downloads under way
finish on the old one. Do not restart the container instead: that breaks them,
and with a mistake in the file no client link would open.

```powershell
docker exec virgo-downloads nginx -s reload
```

## Going back

In Cloudflare, point `client.virgo.ph` at `http://api:3000` again, and remove the
`/storage/zip/` hostname if step 6 was done. Nothing passes through the balancer
any more, and the API sends the files itself.

To do without the workers as well, after which the API builds the zips too, set
`DOWNLOAD_WORKERS=0` in `.env`. Releases then start none, and nobody is emailed
that they are missing:

```powershell
docker compose -f docker-compose.prod.yml up -d --no-deps api download-worker
```

Rolling back to a release from before the workers needs nothing. Its image has
no worker program, so the workers restart over and over while the balancer sends
their downloads to its API.
