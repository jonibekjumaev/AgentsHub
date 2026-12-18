# Deploying AiHubs (D-69)

Production runs on one VPS with Docker Compose. The database is MongoDB Atlas. This file is the runbook: first
deploy, updates, logs, backups and moving to another server.

## Architecture

```
browser ── https ──> nginx (host, ports 80/443, certbot)
                       ├─ aihubs.uz        → 127.0.0.1:3000  client  (Next.js standalone, container)
                       ├─ www.aihubs.uz    → 301 to aihubs.uz
                       └─ api.aihubs.uz    → 127.0.0.1:3005  api     (NestJS: GraphQL + chat WebSocket, container)
                                 /uploads/ → /opt/aihubs/data/uploads (served by nginx from disk)
                                             batch   (NestJS cron jobs, container, no port)
api, batch ── TLS ──> MongoDB Atlas (production cluster, Frankfurt)
```

- **Why Atlas, not a database container:** semantic search uses Atlas Vector Search (`$vectorSearch`, D-52/D-53).
  MongoDB Community has no `$vectorSearch`; the code would fall back to keywords and the assistant would lose
  cross-language matching.
- **Why nginx on the host, not in Docker:** certbot issues and renews certificates there with one command, and a
  second project on the same server can get its own `server` block.
- **Why 127.0.0.1 ports:** ports Docker publishes bypass `ufw`. Bound to 127.0.0.1, the containers are reachable only
  through nginx.
- **Why one backend image:** `api` and `batch` are the same build with different commands; `tools` is the build
  stage, for one-off scripts that need ts-node.

## Files

| File | What it is |
|---|---|
| `Dockerfile` (this repo) | API/batch image (`runtime` target) and the `tools` target |
| `Dockerfile` (client repo) | Next.js standalone image; `NEXT_PUBLIC_*` are build args |
| `deploy/docker-compose.prod.yml` | `api`, `batch`, `client`, `tools` (profile) |
| `deploy/compose.env.example` | → `deploy/.env`: URLs and paths for compose (not secret) |
| `deploy/api.env.example` | → `deploy/api.env`: the API's secrets (`chmod 600`, never committed) |
| `deploy/backup.sh`, `deploy/restore-check.sh` | nightly backup and the restore check (§6) |
| `deploy/systemd/aihubs-backup.{service,timer}` | → `/etc/systemd/system/`: runs the backup every night |
| `deploy/nginx/aihubs.conf` | → `/etc/nginx/sites-available/aihubs.conf` (full file with HTTPS; keep the two the same) |

## Server layout

```
/opt/aihubs/
├─ AgentsHub/            this repo (git clone)
│  └─ deploy/.env, deploy/api.env   real env files, only on the server
├─ AgentsHub-client/     the client repo (git clone)
├─ data/uploads/         uploaded images (bind mount; back it up)
├─ data/logs/            client-errors.log: crashes in visitors' browsers (bind mount, D-72)
└─ backups/              database dumps
```

## 0. Server preparation (done once)

Ubuntu 24.04 LTS (MongoDB 8.0 and the tests' Node 22 are supported there; do not `do-release-upgrade`).

- user `jonik` with sudo; SSH key login only, root and password login off (`/etc/ssh/sshd_config.d/00-hardening.conf`)
- `ufw`: only OpenSSH, 80, 443
- `fail2ban` sshd jail with `journalmatch = _SYSTEMD_UNIT=ssh.service + _COMM=sshd` (Ubuntu's unit is `ssh`, not `sshd`)
- unattended security upgrades, 2 GB swap (`vm.swappiness=10`)
- nginx; Docker Engine + compose plugin from Docker's apt repository
- `jonik` is **not** in the `docker` group (that group is root-equivalent): every docker command uses `sudo`

## 1. Atlas production cluster (done once)

1. A separate Atlas project (e.g. `aihubs-prod`) with an M0 cluster in Frankfurt; never the development cluster.
2. **Database Access:** a user with `readWrite` on the `aihubs` database only.
3. **Network Access:** only the VPS's IP address (not `0.0.0.0/0`).
4. The connection string goes into `MONGODB_PROD` in `deploy/api.env`, with `/aihubs` as the database.

## 2. First deploy

```bash
sudo mkdir -p /opt/aihubs/data/uploads /opt/aihubs/data/logs /opt/aihubs/backups
sudo chown -R jonik:jonik /opt/aihubs
chmod 755 /opt/aihubs /opt/aihubs/data /opt/aihubs/data/uploads   # nginx (www-data) reads uploads

cd /opt/aihubs
git clone <api repo> AgentsHub          # read-only GitHub deploy keys
git clone <client repo> AgentsHub-client

cd AgentsHub/deploy
cp compose.env.example .env             # check the URLs and paths
cp api.env.example api.env && chmod 600 api.env
nano api.env                            # fill in the secrets on the server itself

sudo docker compose -f docker-compose.prod.yml up -d --build
sudo docker compose -f docker-compose.prod.yml ps        # api and client become "healthy"

# once per new cluster
sudo docker compose -f docker-compose.prod.yml run --rm tools npm run create-admin
sudo docker compose -f docker-compose.prod.yml run --rm tools npm run create-search-indexes   # with VOYAGE_API_KEY
```

The containers run as the image's `node` user (uid 1000). On this server `jonik` is also uid 1000, so the uploads
directory needs no extra permissions.

## 3. Domain and HTTPS

`deploy/nginx/aihubs.conf` is the full production file, HTTPS included, and the copy in
`/etc/nginx/sites-available/` must stay the same as the one in git. It needs the certificate to exist, so the
certificate comes first.

1. DNS at the registrar: `@`, `www` and `api` → the VPS's IP (`A` records; a `CNAME` to `aihubs.uz` works too).
   Check from the server: `resolvectl query api.aihubs.uz`.
2. Certificate, while nginx still has only its default site. `certonly` gets the certificate and creates
   `options-ssl-nginx.conf` and `ssl-dhparams.pem` under `/etc/letsencrypt`, but never edits a config file. The
   deploy hook is saved with the certificate, so every renewal reloads nginx:
   ```bash
   sudo apt install -y certbot python3-certbot-nginx
   sudo certbot certonly --nginx -d aihubs.uz -d www.aihubs.uz -d api.aihubs.uz \
     --deploy-hook "systemctl reload nginx"
   ```
3. nginx:
   ```bash
   sudo cp /opt/aihubs/AgentsHub/deploy/nginx/aihubs.conf /etc/nginx/sites-available/aihubs.conf
   sudo ln -s /etc/nginx/sites-available/aihubs.conf /etc/nginx/sites-enabled/
   sudo rm -f /etc/nginx/sites-enabled/default
   sudo nginx -t && sudo systemctl reload nginx
   sudo certbot renew --dry-run
   ```

**Changing nginx later:** edit `deploy/nginx/aihubs.conf` in git, pull it on the server, then the `cp`,
`nginx -t` and `reload` lines above. `certbot renew` only replaces the certificate files, so copying the file over
again never loses HTTPS. Do not run `certbot --nginx` (without `certonly`) on this file: it would add its own
copies of the HTTPS lines.

## 4. Updating

```bash
cd /opt/aihubs/AgentsHub && git pull
cd /opt/aihubs/AgentsHub-client && git pull
cd /opt/aihubs/AgentsHub/deploy
sudo docker compose -f docker-compose.prod.yml up -d --build
sudo docker image prune -f              # old image layers
```

A change to `SITE_URL`, `API_URL` or `API_WS` needs this rebuild too: they are baked into the client bundle.

## 5. Status and logs

```bash
sudo docker compose -f docker-compose.prod.yml ps
sudo docker compose -f docker-compose.prod.yml logs -f --tail=100 api     # or batch, client
sudo docker stats --no-stream
```

Logs rotate at 10 MB × 5 files per container (`x-logging`), and a container's log is gone once `up --build`
replaces the container.

Crashes in visitors' browsers (D-72) are also kept in a file on the host, one JSON line each, which outlives
deploys (rotated at 5 MB, `.1` to `.3` kept):

```bash
tail -n 20 /opt/aihubs/data/logs/client-errors.log              # the latest 20
grep '"translated":true' /opt/aihubs/data/logs/client-errors.log  # the page was machine-translated
grep -c Telegram /opt/aihubs/data/logs/client-errors.log          # how many came from Telegram's browser
```

The folder must belong to the deploy user (the container runs as `node`, uid 1000). If the api can't write it, the
reports stay in the api log and one `Client error file … not written` line says why.

## 5a. Telegram reports (D-73)

One bot (`ALERT_TELEGRAM_BOT_TOKEN`, `ALERT_TELEGRAM_CHAT_ID` in `deploy/api.env`; then
`up -d --force-recreate api batch`) sends the owner:

- **each client error** as it happens (the same error again within an hour is counted into its next message; at
  most 30 messages an hour);
- **08:00 Tashkent:** yesterday's AI assistant questions and answers as a file, `assistant-YYYY-MM-DD.txt`, grouped
  by asker (the member's nick, else the address). The batch sends it; questions are kept 30 days (`assistantlogs`,
  TTL index);
- **08:05 Tashkent:** yesterday's visitors from nginx's access log (`deploy/daily-visitors.py`, a systemd timer on
  the host): visitors, page views, top pages, where visitors came from. Bots and link previews are left out.

Install the visitors timer (once; again after a change to the unit files):

```bash
sudo cp /opt/aihubs/AgentsHub/deploy/systemd/aihubs-visitors.service /opt/aihubs/AgentsHub/deploy/systemd/aihubs-visitors.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now aihubs-visitors.timer
```

Use:

```bash
sudo python3 /opt/aihubs/AgentsHub/deploy/daily-visitors.py --dry-run          # yesterday, printed, not sent
sudo python3 /opt/aihubs/AgentsHub/deploy/daily-visitors.py --day 2026-12-18   # a given day, sent
sudo journalctl -u aihubs-visitors.service -n 20
```

## 6. Backups

The M0 cluster has no automatic backups, so the server makes them. `deploy/backup.sh` runs every night at 03:00
Tashkent time (`aihubs-backup.timer`) and writes two files to `/opt/aihubs/backups/` (root only, `chmod 700`):

- `aihubs-db-<UTC time>.archive.gz`: `mongodump` of `MONGODB_PROD`, using the official `mongo:8.0` image, so
  nothing is installed on the host. The connection string reaches mongodump in a config file, never on a command
  line (`ps` shows command lines to every user).
- `aihubs-uploads-<UTC time>.tar.gz`: the uploaded images.

Files older than 14 days are removed. These backups protect against a broken or deleted database, not against
losing the server: copying them off the server is a later step.

Install (once; again after a change to the unit files):

```bash
sudo cp /opt/aihubs/AgentsHub/deploy/systemd/aihubs-backup.service /opt/aihubs/AgentsHub/deploy/systemd/aihubs-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now aihubs-backup.timer
```

Use:

```bash
sudo systemctl start aihubs-backup.service       # a backup now
sudo journalctl -u aihubs-backup.service -n 20   # what the last runs printed
systemctl list-timers aihubs-backup.timer        # when the next one runs
sudo ls -lh /opt/aihubs/backups
```

**A backup counts only after a restore has worked.** `deploy/restore-check.sh` restores the newest (or a given)
archive into a throwaway MongoDB container, never into Atlas, and prints each collection's document count:

```bash
sudo bash /opt/aihubs/AgentsHub/deploy/restore-check.sh
```

Restoring for real (after data loss) uses `mongorestore --uri=... --gzip --archive=<file>` against the cluster,
then `create-search-indexes` again: Atlas Vector Search indexes are not part of a dump.

## 7. Moving to another server

1. New server: section 0, then the directories and clones of section 2.
2. Copy `deploy/.env`, `deploy/api.env` and `data/uploads/` from the old server (`rsync -a` over SSH), and
   `/etc/letsencrypt/` with `sudo` (`rsync -a` keeps its links): the certificate and its renewal settings move
   with it, so section 3 starts at step 3 and the site has HTTPS before the DNS changes.
3. Atlas: add the new server's IP under Network Access.
4. `up -d --build`, install nginx (section 3, step 3), check the site, then point the DNS records to the new IP.
5. The database stays on Atlas: nothing to dump or restore.
