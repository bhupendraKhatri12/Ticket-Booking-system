#!/bin/sh
# Database backups with pg_dump. Runs inside the "backup" service of
# docker-compose.yml, which sets the PG* connection variables.
#
#   backup.sh daily             one backup per day, for as long as it runs
#   backup.sh now               one backup right now
#   backup.sh restore <file>    replaces the database with that backup
set -eu

DIR=/backups
KEEP_DAYS=${BACKUP_KEEP_DAYS:-7}
# Backups hold customer data: only their owner may read them.
umask 077

backup() {
  file="$DIR/$PGDATABASE-$1.dump"
  # Written under another name first, so a failed run leaves no half a backup.
  pg_dump --format=custom --file="$file.part" || { rm -f "$file.part"; return 1; }
  mv "$file.part" "$file"
  echo "Saved backups/${file##*/}"
  # Only after a success, so that failing backups never delete the good ones.
  find "$DIR" -name '*.dump' -mtime "+$KEEP_DAYS" -delete
}

case "${1:-}" in
  now) backup "$(date -u +%Y-%m-%d-%H%M%S)" ;;
  daily)
    # Checks every hour instead of sleeping for a day, so a laptop that was
    # asleep or a restarted container doesn't skip or repeat a day.
    while true; do
      today=$(date -u +%Y-%m-%d)
      # Wait for the tables: an empty backup would count as today's.
      if [ ! -f "$DIR/$PGDATABASE-$today.dump" ] &&
        [ "$(psql -tAc "SELECT to_regclass('bookings') IS NOT NULL" 2>/dev/null)" = t ]; then
        backup "$today" || echo "Backup failed. Trying again in an hour." >&2
      fi
      sleep 3600
    done
    ;;
  restore)
    file="$DIR/${2##*/}"
    [ -f "$file" ] || { echo "No such backup: $file" >&2; exit 1; }
    # All or nothing: a failed restore leaves the database as it was.
    pg_restore --clean --if-exists --single-transaction --dbname="$PGDATABASE" "$file"
    echo "Restored $PGDATABASE from backups/${file##*/}"
    ;;
  *) echo "Usage: backup.sh daily | now | restore <file>" >&2; exit 1 ;;
esac
