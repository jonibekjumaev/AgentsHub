#!/usr/bin/env bash
# Daily backup of AiHubs production (docs/DEPLOY.md §6): the Atlas database and the uploaded images.
# Run as root by aihubs-backup.timer, or by hand: sudo bash /opt/aihubs/AgentsHub/deploy/backup.sh
#
#   /opt/aihubs/backups/aihubs-db-<date>.archive.gz   mongodump of MONGODB_PROD (gzip archive)
#   /opt/aihubs/backups/aihubs-uploads-<date>.tar.gz  the uploads directory
#
# Backups older than KEEP_DAYS are removed. They stay on this server: they protect against a broken or deleted
# database, not against losing the server itself.
set -euo pipefail

DEPLOY_DIR=/opt/aihubs/AgentsHub/deploy
BACKUP_DIR=/opt/aihubs/backups
UPLOADS_DIR=/opt/aihubs/data/uploads
MONGO_IMAGE=mongo:8.0
KEEP_DAYS=14

umask 077 # backups hold every member's data: root only
stamp=$(date -u +%Y-%m-%dT%H%MZ)
log() { echo "backup: $*"; }

uri=$(grep -m1 '^MONGODB_PROD=' "$DEPLOY_DIR/api.env" | cut -d= -f2- | tr -d '\r')
uri=${uri#[\"\']} && uri=${uri%[\"\']} # compose accepts a quoted value too
if [ -z "$uri" ]; then
	log "MONGODB_PROD is missing in $DEPLOY_DIR/api.env"
	exit 1
fi

# The connection string (with its password) goes to mongodump in a config file, never on a command line:
# command lines are visible in `ps` to every user on the server.
workdir=$(mktemp -d)
trap 'rm -rf "$workdir"' EXIT
printf "uri: '%s'\n" "${uri//\'/\'\'}" >"$workdir/mongodump.yml"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR" # nginx (www-data) and other users must not list or read the dumps

# 1. database. Written under a .partial name first, so an interrupted dump never looks like a finished backup.
db_file="aihubs-db-$stamp.archive.gz"
log "database → $db_file"
# --entrypoint: the image's entrypoint runs every mongo* command as its own `mongodb` user, which can read neither
# the root-only config file nor write to the root-only backup directory. Called directly, mongodump runs as root.
docker run --rm --entrypoint mongodump \
	-v "$workdir/mongodump.yml:/config/mongodump.yml:ro" \
	-v "$BACKUP_DIR:/backup" \
	"$MONGO_IMAGE" \
	--config=/config/mongodump.yml --gzip --archive="/backup/$db_file.partial" --quiet
mv "$BACKUP_DIR/$db_file.partial" "$BACKUP_DIR/$db_file"

# 2. uploads
up_file="aihubs-uploads-$stamp.tar.gz"
log "uploads → $up_file"
tar -czf "$BACKUP_DIR/$up_file.partial" -C "$(dirname "$UPLOADS_DIR")" "$(basename "$UPLOADS_DIR")"
mv "$BACKUP_DIR/$up_file.partial" "$BACKUP_DIR/$up_file"

# 3. retention, only for this script's own files
find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'aihubs-db-*' -o -name 'aihubs-uploads-*' \) \
	-mtime +"$KEEP_DAYS" -print -delete | sed 's/^/backup: removed /'

log "done: $(du -h "$BACKUP_DIR/$db_file" | cut -f1) database, $(du -h "$BACKUP_DIR/$up_file" | cut -f1) uploads"
