# Latency and capacity

Design for 10,000 visible tabs. Count tabs, not people: two 30-second polls from 10,000 tabs
are already about 667 requests a second at the edge.

## Freshness limits

These change only by an explicit owner decision about freshness and cost:

- at least 5 seconds between two freshness reads of our origin;
- a trade panel with an amount typed follows the live socket, as Jose asked on 2027-01-01: after a trade of its coin it reads
  the curve from a Sui node at most once a second, a Cetus route at most every 3 seconds, and a quote our server prices at
  most every 5 seconds;
- the coin page's bonding-curve panel prices from the reserves each trade brings over the market stream, redrawn at most
  every 200 ms, and reads the node once about 3 seconds after the last one to confirm;
- a 30-second poll for visible tabs;
- public discovery stays fresh for 10 seconds at the edge and may be served stale for 20 more;
- a listed coin's or graduated sale's first chart view may draw edge copies up to 5 minutes old, marked as
  updating and never used as a price (Jose, 2026-12-27);
- private answers are always `no-store`.

Live hints tell a tab to read again. They never supply a balance, a quote or any number used
in a trade. The one exception is the trade pop on Home, which is a cue and not data.

## Live socket capacity

Production runs 7 hints processes on Render's starter plan, 512 streams each. Jose's ruling:
spend nothing more before real use needs it. Watch `backend.live_sockets`. Add up the latest
`sockets` of every instance and keep the sum under 70% of instances × `limit`.

Grow in this order:

1. Raise `BLAST_BACKEND_MAX_HINT_STREAMS` to 1,024 on the same 7 processes. This is free.
2. Add starter processes. 10,000 tabs need 14.

**Change three things together, or new processes stop at startup:** the stream limit, the
instance count, and `hints.replicas` with `hints.maxHintStreams` in
`BLAST_BACKEND_FLEET_CONFIG` on both the API and the hints service.

If CPU or memory stays above 70% of the plan, move to a larger plan before you raise the
limit. An out-of-memory kill drops every tab on that process. Do not use Render autoscaling:
it watches CPU and memory, and a process runs out of streams at about half its CPU.
