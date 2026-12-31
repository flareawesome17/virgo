# Upload workers

Photos and films go from the device straight to storage. They never pass
through Virgo's server. What does is a few short requests around each file: is
it here already, where may it go, it has arrived, record it. A wedding is
thousands of those, and until these workers the API answered them in the same
process that serves everybody else.

Upload workers are separate containers that answer only these. They also make
profile photos and covers ready, and save edits over photos.

```text
api.virgo.ph --> Cloudflare Tunnel --+-- upload addresses --> uploads (nginx, the load balancer)
                                     |                            +--> upload-worker 1
                                     |                            +--> upload-worker 2
                                     |                            +--> api, when neither answers
                                     +-- everything else ------> api
```

They do not make one person's upload faster: that is their own connection to
storage. They keep a big batch from slowing the app down for the others.

## How the work is shared

- **Each request goes to the worker with the fewest under way.** If that one
  cannot be reached, the balancer asks the other, and then the API. If it goes
  while it has the request, the balancer asks the API.
- **There is no line to wait in.** Each request is answered at once. What takes
  long afterwards, previews and films, waits in the media workers' queue
  ([MEDIA_WORKERS.md](MEDIA_WORKERS.md)).
- **Everything is recorded in Postgres**, so the requests for one file can be
  answered by different workers.
- **The API answers the same addresses.** It is the same code
  (`UploadsController`), so uploads work without any worker, in development
  too.

During a release the workers are the last to be replaced, so for a minute or two
the new web app talks to the old ones. They refuse a field they do not know: a
new one in an upload request has to be accepted by the server a release before
the apps send it.

The addresses are listed in `deployment/uploads/nginx.conf`. One missing there
still works, but it is the API that answers. A spec compares the list with the
code, and CI runs the file on the real nginx image with
`deployment/uploads/test.mjs`.

## What somebody uploading notices when a worker stops

| | |
| --- | --- |
| A release, or a worker told to stop | Nothing. It has 45 seconds to finish what it is answering, and new requests go elsewhere at once |
| A worker crashes | Nothing, or a request up to 3 s late. What it had not answered is asked of the API. The exception is an edit being saved over a photo at that moment: it is never saved twice, so it shows as failed |
| No worker is running | The API answers |

## Who may upload

A worker checks who is asking exactly as the API does: the same guards in the
same order. For that it is given `JWT_ACCESS_SECRET`, which the media and
download workers are not. Whoever has that secret can sign in as anybody, so an
upload worker is to be guarded like the API. It is not given the secrets for
email, payments, the console, two-factor codes or refreshing a sign-in.

The per-minute limits count in each process, so with two workers an account may
make up to twice as many requests. The storage limit does not work that way:
there is one count, in the database.

## How many

`UPLOAD_WORKERS` in `.env` is how many run, 2 when unset. Two are there so that
one can stop or restart. Add more only if their CPU is what runs out.

After changing it, from `C:\VirgoProduction`:

```powershell
docker compose -f docker-compose.prod.yml up -d --no-deps api upload-worker
```

`api` is in that command because it alerts when fewer workers than this are
running. Recreating it interrupts requests for a few seconds.

## Alerts

"An upload worker has stopped" is emailed to the owners when fewer than
`UPLOAD_WORKERS` are running, the same way as for the media workers
([MEDIA_WORKERS.md](MEDIA_WORKERS.md#alerts)). `UPLOAD_WORKERS=0` turns it off.

It does not cover the balancer. If that stops, nobody can upload; see
[Going back](#going-back).

## Looking at them

```powershell
docker compose -f docker-compose.prod.yml ps upload-worker uploads
```

```powershell
docker compose -f docker-compose.prod.yml logs --tail 100 upload-worker
```

The balancer's log has one line for each request: the time, the status, the
address, which worker, what the worker answered, bytes and seconds.

```powershell
docker logs --tail 100 virgo-uploads
```

## First installation

A release does not change the compose file, the deploy scripts or the
balancer's config on the server. They are put there by hand, once, **after** the
first release that contains the upload workers is live. Until step 5 nothing
changes for anybody.

1. Keep copies of `C:\VirgoProduction\docker-compose.prod.yml` and
   `C:\VirgoProduction\scripts\Virgo.Deployment.psm1`.
2. Replace both, and add `C:\VirgoProduction\deployment\uploads\nginx.conf`. The
   compose file and the config come from the repository at the released tag, the
   scripts from the release's `virgo-production-worker-<tag>.zip`
   ([AUTOMATIC_DEPLOYMENT.md](AUTOMATIC_DEPLOYMENT.md)). Compare the compose
   file with the one on the server first: anything changed only there would be
   lost.
3. Start the workers and the balancer, then the API so that it knows how many
   workers to expect. Name the services, as here:

   ```powershell
   docker compose -f docker-compose.prod.yml up -d --no-deps upload-worker uploads
   ```

   ```powershell
   docker compose -f docker-compose.prod.yml up -d --no-deps api
   ```

4. Check two things before going on. Two upload workers and the balancer are
   `healthy` (it takes up to a minute):

   ```powershell
   docker compose -f docker-compose.prod.yml ps upload-worker uploads
   ```

   And a worker answers. The first command says `401 Unauthorized`, which is
   right, as nobody is signed in. The line that the second one shows for it must
   have the address of a worker, not of the API: compare it with the third.

   ```powershell
   docker exec virgo-uploads wget -S -O /dev/null --post-data "{}" http://127.0.0.1/storage/confirm
   ```

   ```powershell
   docker logs --tail 5 virgo-uploads
   ```

   ```powershell
   docker exec virgo-uploads nslookup upload-worker
   ```

5. In Cloudflare (Zero Trust, Networks, Tunnels, the production tunnel, Public
   Hostnames), add the hostname `api.virgo.ph` with the service
   `http://uploads:80` and this path:

   ```text
   ^/storage/(handoffs|multipart|uploads|upload-url|confirm|replace)
   ```

   It has to be **above** the `api.virgo.ph` route without a path: the first
   that matches is used. And it has to have the path. Without it everything goes
   through this balancer, which does not carry live updates such as chat. Then
   upload a photo from a phone and from the web app, look for their lines in the
   balancer's log, and send a chat message.

Every later release recreates the workers by itself and leaves the balancer
running. After changing the balancer's config, copy it over and have nginx check
it:

```powershell
docker exec virgo-uploads nginx -t
```

Only if that says `test is successful`, have nginx use it. Do not restart the
container instead: with a mistake in the file nobody could upload.

```powershell
docker exec virgo-uploads nginx -s reload
```

## Going back

In Cloudflare, remove the `api.virgo.ph` route that has a path. The API answers
these requests itself again, within seconds.

To do without the workers as well, set `UPLOAD_WORKERS=0` in `.env`. Releases
then start none, and nobody is emailed that they are missing:

```powershell
docker compose -f docker-compose.prod.yml up -d --no-deps api upload-worker
```

Rolling back to a release from before the workers needs nothing. Its image has
no such program, so the workers restart over and over while the balancer sends
their requests to its API.
