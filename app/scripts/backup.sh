#!/bin/sh
# نسخة مشفرة إلزاميًا: من غير BACKUP_PASSPHRASE مفيش نسخة (بيانات زباين وفلوس)
set -eu; umask 077; mkdir -p backups; TS=$(date +%F-%H%M)
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE مطلوبة لتشفير النسخة}"
case "${DATABASE_URL:-}" in
 postgres*) pg_dump "$DATABASE_URL" | gzip | openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_PASSPHRASE -out "backups/almaleka-$TS.sql.gz.enc";;
 *) DB_FILE=$(printf %s "${DATABASE_URL:-file:./prisma/dev.db}" | sed 's|^file:||')
  sqlite3 "$DB_FILE" ".backup /tmp/almaleka-$TS.db"; gzip -c "/tmp/almaleka-$TS.db" | openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_PASSPHRASE -out "backups/almaleka-$TS.db.gz.enc"; rm -f "/tmp/almaleka-$TS.db";;
esac
find backups -name '*.enc' -mtime +30 -delete; echo "encrypted backup ok $TS"
