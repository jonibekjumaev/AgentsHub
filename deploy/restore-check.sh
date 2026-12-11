#!/usr/bin/env bash
# Proves a database backup can be restored (docs/DEPLOY.md §6). Never touches Atlas: it starts a throwaway MongoDB
# container, restores the archive into it, prints the document count of every collection, then removes it all.
#
#   sudo bash /opt/aihubs/AgentsHub/deploy/restore-check.sh                 # the newest backup
#   sudo bash /opt/aihubs/AgentsHub/deploy/restore-check.sh <archive.gz>    # a chosen one
set -euo pipefail

BACKUP_DIR=/opt/aihubs/backups
MONGO_IMAGE=mongo:8.0
name=aihubs-restore-check

# the names carry a UTC timestamp, so the glob's sorted order is oldest → newest
shopt -s nullglob
backups=("$BACKUP_DIR"/aihubs-db-*.archive.gz)
archive=${1:-}
if [ -z "$archive" ] && [ ${#backups[@]} -gt 0 ]; then archive=${backups[-1]}; fi
if [ -z "$archive" ] || [ ! -f "$archive" ]; then
	echo "restore-check: no database backup found in $BACKUP_DIR"
	exit 1
fi
echo "restore-check: $archive"

trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT
# no published port: the container is reachable only through `docker exec`
docker run -d --rm --name "$name" -v "$archive:/restore/archive.gz:ro" "$MONGO_IMAGE" >/dev/null

for _ in $(seq 1 30); do
	docker exec "$name" mongosh --quiet --eval 'db.runCommand({ ping: 1 }).ok' >/dev/null 2>&1 && break
	sleep 1
done

docker exec "$name" mongorestore --gzip --archive=/restore/archive.gz --quiet
docker exec "$name" mongosh --quiet aihubs --eval '
	const names = db.getCollectionNames().sort();
	if (names.length === 0) { print("restore-check: FAILED, no collections"); quit(1); }
	names.forEach((c) => print(`  ${c}: ${db.getCollection(c).countDocuments()}`));
	print(`restore-check: OK, ${names.length} collections restored`);
'
