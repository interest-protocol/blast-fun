"use client";
import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import styles from "./Leaderboard.module.css";
import clsx from "clsx";
import { useQueries } from "@tanstack/react-query";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useRowsInView } from "#web/lib/use-rows-in-view.ts";
import { confirmedNameQuery } from "./name-query";
import {
  useCallback,
  useState,
  useMemo,
  useEffect,
  useLayoutEffect,
  useRef,
  Fragment,
} from "react";
import { KitButton } from "#web/components/blast-ui/kit/KitButton";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton";
import { Face } from "./Face";
import { EmptyState } from "#web/components/blast-ui/EmptyState";
import { PageHeader } from "#web/components/blast-ui/PageHeader";
import fade from "#web/components/blast-ui/FadeCard.module.css";
import type { SmartMoneyPage } from "@blast/core/modules/social/contracts/smart-money.ts";
import { leaderboard, interval, warmWins } from "./feed";
import { ranked, nameOf, money, compactPnl, type Player } from "./scores";
import { Helmet, StageLights } from "./art";
import { History } from "./trades";
import { Effects, Fireworks } from "./effects";
import { Collapse } from "#web/components/blast-ui/Collapse";
import {
  SkeletonRegion,
  SkeletonBox,
  SkeletonText,
} from "#web/components/blast-ui/Skeleton";
const surface = "k-card " + fade.surface;
function RecordLine({ p }: { p: Player }) {
  return (
    <span className={styles.record}>
      <span className={styles.gain}>{p.wins}W</span>{" "}
      <span className={styles.loss}>{p.losses}L</span>
    </span>
  );
}

type Select = {
  players: Player[];
  selected?: Player;
  select: (p: Player) => void;
};
type Names = ReadonlyMap<string, string>;
type Observe = ReturnType<typeof useRowsInView>[1];

function Podium({
  players,
  selected,
  select,
  names,
  observe,
}: Select & {
  names: Names;
  observe: Observe;
}) {
  return (
    <Effects>
      <div className={styles.stage}>
        <div className={styles.sky}>
          <StageLights />
          <div className={styles.beam} />
          <div className={styles.beam + " " + styles.reverse} />
          <Fireworks
            celebrate={
              selected && selected.rank <= 3 ? selected.rank : undefined
            }
          />
        </div>
        <div className={styles.stands}>
          {players.slice(0, 3).map((p) => (
            <div
              className={styles.stand}
              key={p.wallet}
              ref={observe}
              data-stat={p.wallet}
              data-place={p.rank}
            >
              <div className={styles.champ}>
                <Helmet rank={p.rank} />
              </div>
              <div className={styles.step}>
                <span className={styles.place}>#{p.rank}</span>
                <div className={styles.podiumName}>
                  <Face p={p} />
                  <b
                    className={styles.handle}
                    title={nameOf(p, names.get(p.wallet))}
                  >
                    {nameOf(p, names.get(p.wallet))}
                  </b>
                </div>
                <strong title={money(p.realizedUsd)}>
                  {compactPnl(p.realizedUsd)}
                </strong>
                <span className={styles.count}>
                  {p.buys + p.sells} trades <RecordLine p={p} />
                </span>
                <DisclosureButton
                  data-row-disclosure=""
                  size="md"
                  variant="ghost"
                  aria-expanded={selected === p}
                  aria-label={"Trades for " + nameOf(p, names.get(p.wallet))}
                  onPointerDown={(event) => {
                    if (
                      event.pointerType === "mouse" &&
                      event.button === 0 &&
                      p !== selected
                    )
                      warmWins(p);
                  }}
                  onFocus={(event) => {
                    if (
                      event.currentTarget.matches(":focus-visible") &&
                      p !== selected
                    )
                      warmWins(p);
                  }}
                  onClick={() => select(p)}
                >
                  Trades
                </DisclosureButton>
              </div>
            </div>
          ))}
        </div>
      </div>
    </Effects>
  );
}

// Collapse handles open and close. While it stays open, follow the new
// wallet’s measured content height without replaying the entrance.
function PodiumHistory({
  p,
  suiName,
  checkpoint,
  onWithdrawn,
}: {
  p: Player;
  suiName: string | undefined;
  checkpoint: string;
  onWithdrawn: (wallet: string) => void;
}) {
  const identity = JSON.stringify([p.wallet, p.callsign, p.avatarUrl]);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = box.current!;
    const content = node.firstElementChild!;
    const observer = new ResizeObserver(() => {
      node.style.height = content.getBoundingClientRect().height + "px";
    });
    observer.observe(content, { box: "border-box" });
    return () => observer.disconnect();
  }, [identity]);
  return (
    <div ref={box} className={styles.podiumHistory}>
      <History
        onWithdrawn={onWithdrawn}
        suiName={suiName}
        key={identity}
        p={p}
        checkpoint={checkpoint}
      />
    </div>
  );
}

function Standings({
  players,
  selected,
  select,
  checkpoint,
  onWithdrawn,
  exampleNames,
}: Select & {
  checkpoint: string;
  onWithdrawn: (wallet: string) => void;
  exampleNames?: Names;
}) {
  const [visible, observe] = useRowsInView(!exampleNames);
  const lookups = useQueries(
    {
      queries: players.map((p) => ({
        ...confirmedNameQuery(p.wallet),
        enabled:
          !exampleNames &&
          !p.callsign &&
          (visible?.has(p.wallet) || selected === p),
        refetchInterval: interval,
      })),
    },
    useAppQueryClient(),
  );
  const resolved = new Map<string, string>();
  lookups.forEach((result, index) => {
    if (result.isSuccess && result.data && !result.isStale)
      resolved.set(players[index]!.wallet, result.data);
  });
  const names = exampleNames ?? resolved;
  const firstRow = 4;
  // Resolve the closing wallet against the latest public list. Base UI
  // unmounts its content as soon as the exit transition finishes.
  const [lastWallet, remember] = useState(selected?.wallet);
  if (selected && selected.wallet !== lastWallet) remember(selected.wallet);
  const shown = selected ?? players.find((p) => p.wallet === lastWallet);
  const panel = (
    <Collapse key="podium-history" open={!!selected} keepMounted={false}>
      {shown && (
        <PodiumHistory
          onWithdrawn={onWithdrawn}
          suiName={names.get(shown.wallet)}
          p={shown}
          checkpoint={checkpoint}
        />
      )}
    </Collapse>
  );
  return (
    <div className={styles.board}>
      <Podium {...{ players, selected, select, names, observe }} />
      <div className={styles.split}>
        <div className={surface}>
          {/* Keep the same disclosure mounted across podium switches and rank changes. */}
          {players.flatMap((p) => {
            const open = selected === p;
            const label = nameOf(p, names.get(p.wallet));
            const row = (
              <Fragment key={p.wallet}>
                {p.rank === firstRow && (
                  <div className={styles.row + " " + styles.labels}>
                    <span>#</span>
                    <span>Wallet</span>

                    <span className={styles.trades}>Trades</span>
                    <span className={styles.wl}>Wins / Losses</span>
                    <span>Realized PnL</span>
                  </div>
                )}
                {p.rank >= firstRow && (
                  <div
                    className={clsx(
                      styles.row,
                      styles.entry,
                      open && styles.selected,
                    )}
                    ref={observe}
                    data-stat={p.wallet}
                    data-place={p.rank}
                  >
                    <b className={styles.rank}>{p.rank}</b>
                    <div className={styles.identity}>
                      <Face p={p} />
                      <div>
                        <b title={label}>
                          <span className={styles.fullName}>{label}</span>
                          <span className={styles.shortName}>
                            {nameOf(p, names.get(p.wallet), true)}
                          </span>
                        </b>
                        <span className={styles.mini}>
                          {p.buys + p.sells} trades <RecordLine p={p} />
                        </span>
                      </div>
                    </div>

                    <div className={styles.trades}>{p.buys + p.sells}</div>
                    <div className={styles.wl}>
                      <RecordLine p={p} />
                    </div>
                    <div className={styles.score}>
                      <strong key={p.rank} title={money(p.realizedUsd)}>
                        {compactPnl(p.realizedUsd)}
                      </strong>
                    </div>
                    <DisclosureButton
                      data-row-disclosure=""
                      size="sm"
                      iconOnly
                      aria-label={"Trades for " + label}
                      onPointerDown={(event) => {
                        if (
                          event.pointerType === "mouse" &&
                          event.button === 0 &&
                          p !== selected
                        )
                          warmWins(p);
                      }}
                      onFocus={(event) => {
                        if (
                          event.currentTarget.matches(":focus-visible") &&
                          p !== selected
                        )
                          warmWins(p);
                      }}
                      aria-expanded={open}
                      onClick={() => select(p)}
                    />
                  </div>
                )}
              </Fragment>
            );

            if (p.rank === 1 && (!shown || shown.rank < firstRow))
              return [panel, row];
            if (p === shown && p.rank >= firstRow) return [row, panel];
            return [row];
          })}
        </div>
      </div>
    </div>
  );
}

export function Leaderboard({
  load = leaderboard,
  exampleNames,
}: {
  exampleNames?: Names;
  load?: typeof leaderboard;
}) {
  const [page, set] = useState<SmartMoneyPage>();
  const [pass, announce] = useState("");
  const prior = useRef<string | undefined>(undefined);
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  const [wallet, focus] = useState<string>();
  useListContent("leaderboard:wallet", wallet, focus, { restoreOnMount: true });

  useEffect(() => {
    let ctrl: AbortController | undefined;
    let timer: number;
    let due = 0;
    function refresh() {
      clearTimeout(timer);
      ctrl?.abort();
      if (document.hidden) return;
      if (due > Date.now()) {
        timer = window.setTimeout(refresh, due - Date.now());
        return;
      }
      const request = new AbortController();
      ctrl = request;
      void load(request.signal)
        .then((data) => {
          if (!request.signal.aborted) {
            const leader = ranked(data.wallets)[0];
            announce(
              prior.current && leader && leader.wallet !== prior.current
                ? nameOf(leader) + " took the lead"
                : "",
            );
            prior.current = leader?.wallet;
            focus((prev) =>
              prev && data.wallets.some((w) => w.wallet === prev && w.smart)
                ? prev
                : undefined,
            );
            set(data);
            fail(false);
          }
        })
        .catch(() => {
          if (!request.signal.aborted) fail(true);
        })
        .finally(() => {
          if (!request.signal.aborted) {
            due = Date.now() + interval;
            timer = window.setTimeout(refresh, interval);
          }
        });
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(timer);
      ctrl?.abort();
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [attempt, load]);
  const onWithdrawn = useCallback((address: string) => {
    set(
      (current) =>
        current && {
          ...current,
          wallets: current.wallets.filter((row) => row.wallet !== address),
        },
    );
    focus((current) => (current === address ? undefined : current));
  }, []);
  const players = useMemo(() => ranked(page?.wallets ?? []), [page]);
  const selected = players.find((p) => p.wallet === wallet);
  function select(p: Player) {
    focus(p === selected ? undefined : p.wallet);
  }
  return (
    <div data-kit="" className={styles.page}>
      <div className={styles.main}>
        <PageHeader
          title="PnL Leaderboard"
          actions={
            <span
              className={styles.updated}
              role="status"
              title={"Refreshes every 15 minutes"}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7v5l3 2" />
              </svg>
              {failed ? "Last updated" : "Updated"}{" "}
              <b>
                {page ? (
                  new Date(page.asOfMs).toISOString().slice(11, 16) + " UTC"
                ) : (
                  <SkeletonText>00:00 UTC</SkeletonText>
                )}
              </b>
            </span>
          }
        />

        <div role="status">
          {pass && !failed && <div className={styles.overtake}>{pass}</div>}
        </div>
        {failed && page && (
          <div className={styles.missed} role="status">
            Couldn’t refresh{" "}
            <KitButton onClick={() => retry((i) => i + 1)}>Try again</KitButton>
          </div>
        )}
        {failed && !page ? (
          <EmptyState
            title="Can’t refresh rankings"
            action={
              <KitButton onClick={() => retry((i) => i + 1)}>
                Try again
              </KitButton>
            }
          />
        ) : !page ? (
          <SkeletonRegion label="Loading leaderboard">
            <SkeletonBox className={styles.stageGhost} />
            {[1, 2, 3, 4].map((i) => (
              <SkeletonBox key={i} className={styles.rankGhost} />
            ))}
          </SkeletonRegion>
        ) : players.length ? (
          <Standings
            {...{ players, selected, select, exampleNames }}
            onWithdrawn={onWithdrawn}
            checkpoint={page.checkpoint}
          />
        ) : (
          <EmptyState title="No ranked wallets yet" />
        )}
        <footer>Updates every 15 minutes · Realized PnL in USD</footer>
      </div>
    </div>
  );
}
