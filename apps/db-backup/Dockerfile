# Nightly `public` schema backup to Cloudflare R2.
#
# Built on the Postgres image so pg_dump and pg_restore are the same major
# version as Neon (18). Neon's own guidance is to match the client to the
# server, and an older pg_dump refuses a newer server outright.
FROM postgres:18-alpine

# aws-cli for R2's S3 API, curl for the alert webhook. No build step and no
# application dependencies: this image holds two CLIs and one script.
RUN apk add --no-cache aws-cli curl

COPY apps/db-backup/backup-public-schema.sh /usr/local/bin/backup-public-schema
RUN chmod +x /usr/local/bin/backup-public-schema

USER postgres
ENTRYPOINT ["/usr/local/bin/backup-public-schema"]
