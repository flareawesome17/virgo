# Media workers

Everything the apps show of an uploaded photo or film is made after the upload:
previews, HEIC to JPEG, a film's playback copy and poster, streaming ladders.
Until v1.20.93 the API did this itself, in the same process that serves every
request and download, so one of them could hold up the others. From 27 to 31
December 2026 no preview could be made, and nobody was told.

Media workers are separate containers that do only this work.

```text
phone / web -- confirm upload --> API -- row marked `pending` --> Postgres
                                                                    |
                                     media-worker 1 <-- next file --+
                                     media-worker 2 <-- next file --+
```

## How the work is shared

The queue is the `user_files` rows that are `pending`. A worker with a free
hand claims the next one (`for update skip locked`), so two workers never get
the same file and the work goes to whoever is free. There is no load balancer:
one is for requests that arrive and must be sent somewhere, and here the
workers come and ask.

- **Accounts take turns.** The account with the fewest files in hand goes
  next. A wedding of two thousand photos does not hold up somebody's ten.
- **Photos and films wait separately.** A long film does not hold up photos.
- **A claim is a lease.** If a worker dies, its files are taken again when the
  lease ends. If it is stopped normally, it hands them back at once.

Each worker makes 2 photos and 1 film at a time. `MEDIA_WORKER_PHOTOS` and
`MEDIA_WORKER_FILMS` in `.env` change that.

## When no worker is running

The API makes everything itself, as it always did. Workers report in every
10 s, in the `media_workers` table. When none has been seen for 45 s the API
takes over at its next look, within a minute of a crash, and when one returns the API stops taking new files. This is also
what happens in development, and on a server whose compose file has no
workers yet.

## How many

`MEDIA_WORKERS` in `.env` is how many run, 2 when unset. The production machine
has 6 CPUs and 9.7 GB for everything, and two films at once already fill it.
A third worker takes memory from the API and Postgres and makes films no
sooner. Add workers when the machine has more CPUs.

The workers have the lowest claim on the CPU. They use all of it when nothing
else wants it, and give way to the API and Postgres when something does.

After changing it, from `C:\VirgoProduction`:

```powershell
docker compose -f docker-compose.prod.yml up -d --no-deps api media-worker
```

`api` is in that command because it alerts when fewer workers than this are
running. Recreating it interrupts requests for a few seconds.

## Alerts

The API checks every five minutes and emails the enabled owners in the console
when a problem is there twice in a row, again each day it goes on, and once
when it is over:

| Alert | Means |
| --- | --- |
| Photos are waiting too long | A photo has waited 15 minutes and none was finished in the last 10, or one has waited 6 hours |
| Films are waiting too long | A film or sound file has been due for 2 hours and none was finished in the last hour, or one has been due for a day |
| Many new photos are failing | At least 5, and a quarter, of the new photos handled in the last hour |
| A media worker has stopped | Fewer than `MEDIA_WORKERS` are running. `MEDIA_WORKERS=0` turns this one off |

They come from the API, so they cannot say that the API or the whole server is
down.

## Looking at them

```powershell
docker compose -f docker-compose.prod.yml ps media-worker
```

```powershell
docker compose -f docker-compose.prod.yml logs --tail 100 media-worker
```

## First installation

A release changes only `IMAGE_TAG`. It does not change the compose file or the
deploy scripts on the server, so the workers are added by hand, once, **after**
the first release that contains them is live:

1. Keep copies of `C:\VirgoProduction\docker-compose.prod.yml` and
   `C:\VirgoProduction\scripts\Virgo.Deployment.psm1`.
2. Replace both. The compose file comes from the repository at the released
   tag, the scripts from the release's `virgo-production-worker-<tag>.zip`
   ([AUTOMATIC_DEPLOYMENT.md](AUTOMATIC_DEPLOYMENT.md)). Compare the compose
   file with the one on the server first: anything changed only there would be
   lost.
3. Start the workers, then the API so that it knows how many to expect. Name
   the services, as here. A plain `up -d` recreates every container whose
   definition changed, the tunnel and pgAdmin among them:

   ```powershell
   docker compose -f docker-compose.prod.yml up -d --no-deps media-worker
   ```

   ```powershell
   docker compose -f docker-compose.prod.yml up -d --no-deps api
   ```

4. The API's log says `Leaving previews and films to 2 media worker(s)`.

Every later release recreates the workers by itself, after the API, web and
dashboard are healthy. A worker that does not start never fails a release.

## Going back

Stop the workers and the API takes over in about 10 s:

```powershell
docker compose -f docker-compose.prod.yml stop media-worker
```

Rolling back to a release from before the workers needs nothing. Its image has
no worker program, so the containers restart over and over until the next
release or until they are stopped with the command above; its API does the work.
