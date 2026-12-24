# 2,000 signed-in users, local load test

```sh
bash apps/web/loadtest/active-users/run.sh smoke
bash apps/web/loadtest/active-users/run.sh build
bash apps/web/loadtest/active-users/run.sh run     # one hour at 2,000 users
```

It passes when every user completes work with no dropped request or error, p95 is below
500 ms and p99 below 1.5 s. `ACTIVE_LOAD_HOLD_SECONDS=120` gives a short trial and
`ACTIVE_LOAD_USERS=3000` a headroom step. Exit 75 means the machine is too busy: wait.

It uses only its own local database and generated keys. It has no CDN, live sockets,
signing or quote calls, so it does not prove production capacity.
