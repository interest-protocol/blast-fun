#!/bin/bash
# Mac only. Makes every statement and the schema in ship/ from a blast-fun checkout, over a small database capped at 4 CPUs and 4 GB (at 1 CPU, Home's capped build reads wait past their 5 s limit and the capture fails).
# Copy this folder to /tmp/top-coins-memory and unpack the private data kit over it first; the pull request says how.
# Usage: prepare.sh [checkout]. NODE_MODULES_FROM: a checkout with the same lockfile installed, when [checkout] has no node_modules. To refresh: move the checkout to the commit wanted, then run this again. Changes nothing in the checkout.
set -euo pipefail
here=/tmp/top-coins-memory; ship=$here/ship; build=$here/build; src=$build/src; name=top-coins-memory-build
checkout=$(cd "${1:-.}" && git rev-parse --show-toplevel); installed=${NODE_MODULES_FROM:-$checkout}
for f in $ship/{schema,seed,roles}.sql $ship/{load,sizes}.sh $build/infra.sh; do [ -s "$f" ] || { echo "$f is missing: unpack the private data kit"; exit 1; }; done
[ -d "$installed/node_modules" ] || { echo "no node_modules in $installed"; exit 1; }
[ -z "$(git -C "$checkout" status --porcelain -- packages scripts)" ] || { echo "the checkout has uncommitted changes in packages or scripts: the commit would not name this SQL"; exit 1; }
commit=$(git -C "$checkout" rev-parse HEAD)
docker container inspect $name >/dev/null 2>&1 && { echo "$name already exists"; exit 1; }
old=$here/old/prepare-$(date +%H%M%S); mkdir -p "$old"
# The last source moves aside whole; nothing is deleted.
mkdir -p $src
for d in packages scripts apps node_modules; do if [ -e $src/$d ]; then mv $src/$d "$old/"; fi; done
# Every installed package is a link, except the workspace's own, which come from the commit under test.
mkdir -p $src/node_modules/@blast
for n in $(ls -A "$installed/node_modules"); do case $n in @blast|.cache) ;; *) ln -s "$installed/node_modules/$n" $src/node_modules/$n;; esac; done
for p in core server; do ln -s $src/packages/$p $src/node_modules/@blast/$p; done
git -C "$checkout" archive "$commit" packages scripts package.json apps/backend-api | tar -x -C $src
for p in core server; do if [ -d "$installed/packages/$p/node_modules" ]; then ln -s "$installed/packages/$p/node_modules" $src/packages/$p/node_modules; fi; done
cp $here/capture.ts $here/migrate-build.ts $here/tracked-sql.ts $src/packages/server/
trap 'docker rm --force --volumes $name >/dev/null 2>&1; echo "removed $name"' EXIT
docker run --detach --name $name --cpus 4 --memory 4g --memory-swap 4g --shm-size 256m --env POSTGRES_PASSWORD=disposable-test --publish 127.0.0.1::5432 --volume $ship:/ship:ro postgres:18-alpine >/dev/null
until docker exec $name sh -c 'grep -q "^postgres" /proc/1/cmdline && pg_isready -q -h 127.0.0.1 -U postgres' 2>/dev/null; do sleep 0.3; done
base=postgresql://postgres:disposable-test@127.0.0.1:$(docker port $name 5432/tcp | sed 's/.*://')
run() { (cd $src/packages/server && node --no-warnings --import ../../scripts/register-runtime-types.mjs --experimental-strip-types "$@"); }
docker exec -i $name psql -qX -U postgres -v ON_ERROR_STOP=1 < $ship/roles.sql
bash $build/infra.sh
DB=$base/app run migrate-build.ts | tail -1
docker exec $name pg_dump -U postgres -d app --no-comments | grep -vE '^\\(un)?restrict ' > $build/schema.new; run tracked-sql.ts > $build/tracked.new
cmp -s $build/schema.new <(grep -vE '^\\(un)?restrict ' $ship/schema.sql) && echo "schema as before" || echo "schema changed: $(wc -l < $build/schema.new) lines"
mv $build/schema.new $ship/schema.sql; mv $build/tracked.new $ship/tracked.sql
for size in today tenfold; do
  docker exec $name sh /ship/load.sh capture-$size | tail -1
  # Production has no such view yet, and Home asks only when it has.
  docker exec $name psql -qX -U postgres -d capture-$size -c 'DROP VIEW chain_read_v1.wallet_services'
  for reads in 3 4 8 12; do
    BLAST_TRADING_ENABLED=true BLAST_SOCIAL_ENABLED=true SIZE=$size READS=$reads OUT=$ship BASE=$base run capture.ts 2>&1 | grep -v '^{' > $build/capture-$size-$reads.txt || { tail -5 $build/capture-$size-$reads.txt; exit 1; }
    grep 'statements' $build/capture-$size-$reads.txt | grep -q 'failed 0' || { echo "a Home statement failed"; grep statements $build/capture-$size-$reads.txt; exit 1; }
    grep -E '^[a-z]+ [0-9]+ (24h|statements)' $build/capture-$size-$reads.txt
  done
done
{ echo "blast-fun $commit ($(git -C "$checkout" log -1 --format=%s "$commit"))"; echo "blast-infra $(cat $build/infra.commit) (schema)"; echo "prepared $(date -u +%Y-%m-%dT%H:%MZ)"
  echo "price view named $(grep -o 'chain_read_v1\.prices' $ship/price.sql | wc -l | tr -d ' ') times in the price read, $(grep -o 'chain_read_v1\.prices' $ship/count-plain.sql | wc -l | tr -d ' ') in the count"
  (cd $ship && shasum -a 256 price.sql count-plain.sql count-services.sql); } > $ship/source.txt
cat $ship/source.txt
