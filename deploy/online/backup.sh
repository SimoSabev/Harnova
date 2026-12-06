#!/bin/sh
# D-948: a backup of the online database that we own, independent of the host's own snapshots. Two custom-format dumps
# per run, side by side, with a SHA-256 file and a manifest:
#   <stamp>.schemas.dump   our schemas, structure and rows: public, private, better_auth, mandat_local
#   <stamp>.users.dump     the rows of auth.users (the profiles' ids; the table itself belongs to Supabase or the shim)
# Only these: a Supabase database also holds its own schemas (auth, storage, realtime, …) that are not ours to restore.
# Each dump is checked with pg_restore --list before it counts; the oldest beyond MANDAT_BACKUP_KEEP are deleted.
# Connection from the standard PG* variables (PGPASSWORD never on the command line). Prints names and sizes, never rows.
set -eu
umask 077
OUT=${MANDAT_BACKUP_DIR:-/backup}
KEEP=${MANDAT_BACKUP_KEEP:-14}
case "$KEEP" in '' | *[!0-9]*) echo "MANDAT_BACKUP_KEEP must be a whole number" >&2; exit 2 ;; esac
[ "$KEEP" -ge 1 ] || { echo "MANDAT_BACKUP_KEEP must be at least 1" >&2; exit 2; }
[ -d "$OUT" ] && [ -w "$OUT" ] || { echo "no writable backup folder: $OUT" >&2; exit 2; }

stamp=$(date -u +%Y%m%dT%H%M%SZ)
base="$OUT/harnova-$stamp"
tmp="$base.partial"
trap 'rm -f "$tmp".*' EXIT

pg_dump -Fc -Z 6 -n public -n private -n better_auth -n mandat_local -f "$tmp.schemas.dump"
pg_dump -Fc -Z 6 --data-only -t auth.users -f "$tmp.users.dump"
for k in schemas users; do
  pg_restore --list "$tmp.$k.dump" >/dev/null || { echo "the $k dump does not read back" >&2; exit 1; }
done
tables=$(pg_restore --list "$tmp.schemas.dump" | grep -c " TABLE DATA " || true)
mv "$tmp.schemas.dump" "$base.schemas.dump"
mv "$tmp.users.dump" "$base.users.dump"
(cd "$OUT" && sha256sum "harnova-$stamp.schemas.dump" "harnova-$stamp.users.dump" > "harnova-$stamp.sha256")
server=$(psql -X -At -c "show server_version")
printf '{"format":"harnova-online-backup/1","stamp":"%s","server":"%s","tables":%s}\n' "$stamp" "$server" "$tables" > "$base.json"

# retention: keep the newest $KEEP backups (a backup = its .json)
ls -1 "$OUT"/harnova-*.json 2>/dev/null | sort -r | tail -n +"$((KEEP + 1))" | while read -r old; do
  b=${old%.json}
  rm -f "$b.json" "$b.sha256" "$b.schemas.dump" "$b.users.dump"
  echo "removed $(basename "$b")"
done
echo "backup harnova-$stamp: $tables tables, $(du -k "$base.schemas.dump" | cut -f1) KiB"
