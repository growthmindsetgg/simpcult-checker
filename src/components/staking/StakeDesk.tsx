"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { isAddressEqual } from "viem";
import { whole } from "@/components/atm/words";
import { WalletButton } from "@/components/wallet/WalletButton";
import { WalletLink } from "@/components/wallet/WalletLink";
import { STAKE_ASSETS, isTokenAsset, type StakeAssetId } from "@/lib/staking/config";
import { STABLE, energyAt, upcoming } from "@/lib/staking/rules";
import type { Animal, StakedRun } from "@/lib/staking/stable";
import { useSigner } from "@/lib/treasury/hooks";
import { useMounted } from "@/lib/useMounted";
import { api, humanError, useSession } from "@/lib/useSession";
import { isMillions, isTokenNumber, millionsStaked, stake, takeBack, whereIs } from "./onchain";
import { SpinPack } from "./SpinPack";
import s from "./staking.module.css";

export type StakedGame = "chog-fight" | "moncock-fight" | "molandak-race";
type Rounds = { recent: StakedRun[]; day: { day: string; paid: number }; playing: number; mine: Animal[] };
type Answer = { live: boolean; status: string; bought: number | null; spinNft: unknown; games: Partial<Record<StakedGame, Rounds | null>> };

export const GAME_NAMES: Record<StakedGame, string> = { "chog-fight": "Chog Fight", "moncock-fight": "Moncock Fight", "molandak-race": "Molandak Derby" };
const GAMES = Object.keys(GAME_NAMES) as StakedGame[];
const ASSETS = Object.keys(STAKE_ASSETS) as StakeAssetId[];

const nameOf = (asset: StakeAssetId, ref: string) =>
  isTokenAsset(asset) ? `${STAKE_ASSETS[asset].name}, million no. ${Number(ref) + 1}` : `${STAKE_ASSETS[asset].name} #${ref}`;

/** the time, once a second, and only on the visitor's own clock */
function useNow() {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 1_000);
    return () => (clearTimeout(first), clearInterval(id));
  }, []);
  return now;
}
const countdown = (ms: number) => {
  const t = Math.max(0, Math.ceil(ms / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  return `${Math.floor(t / 3600)}:${two(Math.floor(t / 60) % 60)}:${two(t % 60)}`;
};

export function StakeDesk({ status }: { status: string }) {
  const { session } = useSession();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["staking", session?.address.toLowerCase() ?? null],
    queryFn: () => api<Answer>("/api/staking"),
    staleTime: 15_000,
    refetchInterval: 60_000,
    retry: 1,
  });
  const live = q.data?.live ?? false;
  const again = () => qc.invalidateQueries({ queryKey: ["staking"] });

  return (
    <>
      <section className={s.two} aria-label="Stake and extra spins">
        <Counter live={live} status={status} onDone={again} />
        <div className={`glass ${s.panel}`}>
          <h2 className="t-h3">Extra spins today, no staking</h2>
          <p className="t-body">Open now. One payment of 99 MON goes to the Simp treasury and adds 40 slot spins at once. No subscription, and unused spins stay yours.</p>
          {!!q.data?.bought && <p className={s.have}>You have <b>{whole(q.data.bought)}</b> bought spins left.</p>}
          <SpinPack onGot={again} />
          <p className={s.small}>Spins are for playing. A payment can’t be taken back, and a spin can lose.</p>
        </div>
      </section>
      {live && q.data && <Stables games={q.data.games} onDone={again} />}
    </>
  );
}

function Counter({ live, status, onDone }: { live: boolean; status: string; onDone: () => void }) {
  const id = useId();
  const mounted = useMounted();
  const { session } = useSession();
  const signer = useSigner();
  const [asset, setAsset] = useState<StakeAssetId>("chog");
  const [what, setWhat] = useState("");
  const [busy, setBusy] = useState(false);
  const [say, setSay] = useState<{ text: string; tone?: "ok" | "bad" }>({ text: "" });

  const it = STAKE_ASSETS[asset];
  const tokens = isTokenAsset(asset);
  const good = tokens ? isMillions(what) : isTokenNumber(what);
  const wrongWallet = mounted && !!session && (!signer.address || !isAddressEqual(signer.address, session.address));
  const shut = !live || busy || !good || wrongWallet;

  const run = async (job: (line: (t: string) => void) => Promise<string>) => {
    setBusy(true);
    setSay({ text: "" });
    try {
      setSay({ text: await job((text) => setSay({ text })), tone: "ok" });
      onDone();
    } catch (e) {
      setSay({ text: humanError(e), tone: "bad" });
    } finally {
      setBusy(false);
    }
  };
  const enter = (action: "play" | "spins", ref: string) => api("/api/staking", { method: "POST", body: JSON.stringify({ action, asset, ref }) });

  return (
    <div className={`glass ${s.panel}`}>
      <div className={s.head}>
        <h2 className="t-h3">Staking counter</h2>
        {!live && <span className="pill pill-warn">{status}</span>}
      </div>
      <fieldset className={s.form} disabled={!live || busy}>
        <legend className="sr-only">Stake or take back</legend>
        <label htmlFor={`${id}-a`} className="t-label">What</label>
        <select id={`${id}-a`} className="input" value={asset} onChange={(e) => (setAsset(e.target.value as StakeAssetId), setWhat(""), setSay({ text: "" }))}>
          {ASSETS.map((a) => (
            <option key={a} value={a}>
              {STAKE_ASSETS[a].name} {isTokenAsset(a) ? "(tokens)" : "(NFT)"}
            </option>
          ))}
        </select>
        <label htmlFor={`${id}-n`} className="t-label">{tokens ? "How many millions, 1 to 10" : "NFT number"}</label>
        <input id={`${id}-n`} className="input" inputMode="numeric" autoComplete="off" placeholder={tokens ? "1" : "e.g. 42"} value={what} onChange={(e) => setWhat(e.target.value.trim())} />
        <p className={s.small}>
          {it.needsListing && `${it.name}’s team has to approve our contract before its NFTs can be staked. `}
          {it.role === "spins" ? "Gives your wallet 90 slot spins a day." : `Each ${tokens ? "million" : "NFT"} is one ${it.game ? GAME_NAMES[it.game as StakedGame] : ""} animal.`}
        </p>
        {live && (!mounted || !session) ? (
          <WalletButton label="Sign in to stake" />
        ) : (
          <div className={s.row}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={shut || !!it.needsListing}
              onClick={() =>
                run(async (line) => {
                  await stake(signer, asset, what, line);
                  return it.role === "spins" ? "Staked. Press “Use for spins” to switch on your 90 spins a day." : "Staked. Press “Send in to play” when you want it to run.";
                })
              }
            >
              Stake
            </button>
            {it.role === "spins" ? (
              <button type="button" className="btn btn-ghost" disabled={shut} onClick={() => run(async () => (await enter("spins", what), "Done. This wallet has 90 slot spins a day while it stays staked."))}>
                Use for spins
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={shut}
                onClick={() =>
                  run(async (line) => {
                    if (!tokens) {
                      if ((await whereIs(signer, asset, what)) !== "staked") throw new Error("Stake it first.");
                      await enter("play", what);
                      return "It’s in. It runs by itself from the next staked round.";
                    }
                    const n = Math.min(Number(what), await millionsStaked(signer, asset));
                    if (!n) throw new Error("Stake a million first.");
                    for (let i = 0; i < n; i++) (line(`Sending in ${i + 1} of ${n}…`), await enter("play", String(i)));
                    return `${n === 1 ? "It’s" : `All ${n} are`} in, from the next staked round.`;
                  })
                }
              >
                Send in to play
              </button>
            )}
            <button type="button" className="btn btn-ghost" disabled={shut} onClick={() => run(async (line) => (await takeBack(signer, asset, what, line), "It’s back in your wallet."))}>
              Take back
            </button>
          </div>
        )}
      </fieldset>
      <p className={s.small} role="status" data-tone={say.tone}>
        {!live ? (
          "Closed until the projects have checked the contracts. No staking contract is running yet, so don’t send an NFT or tokens to anyone who says it is."
        ) : session && wrongWallet ? (
          <><WalletLink>Connect the wallet you signed in with</WalletLink> to stake.</>
        ) : (
          say.text
        )}
      </p>
    </div>
  );
}

function Stables({ games, onDone }: { games: Answer["games"]; onDone: () => void }) {
  const now = useNow();
  return (
    <section aria-labelledby="stables">
      <h2 id="stables" className="t-h2">Staked rounds</h2>
      <div className={s.three}>
        {GAMES.map((g) => (
          <div key={g} className={`glass ${s.panel}`}>
            <h3 className="t-h3">{GAME_NAMES[g]}</h3>
            <NextRound game={g} now={now} />
            {games[g] ? <Rounds of={games[g]} now={now} onDone={onDone} /> : <p className={s.small}>Couldn’t read this one. It tries again in a minute.</p>}
          </div>
        ))}
      </div>
    </section>
  );
}

function NextRound({ game, now }: { game: StakedGame; now: number | null }) {
  const next = now === null ? null : upcoming(game, now);
  return <p className={s.next}>Next staked round in <b className="mono">{next && now !== null ? countdown(next.openAt - now) : "–:––:––"}</b></p>;
}

function Rounds({ of, now, onDone }: { of: Rounds; now: number | null; onDone: () => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const turn = async (a: Animal) => {
    setBusy(a.asset + a.ref);
    setError("");
    try {
      await api("/api/staking", { method: "POST", body: JSON.stringify({ action: a.playing === null ? "play" : "rest", asset: a.asset, ref: a.ref }) });
      onDone();
    } catch (e) {
      setError(humanError(e));
    } finally {
      setBusy("");
    }
  };
  return (
    <>
      <p className={s.small}>{whole(of.playing)} playing now. Won today: {whole(of.day.paid)} of {whole(STABLE.dayCeiling)} points.</p>
      {of.mine.length > 0 && (
        <ul className={s.mine}>
          {of.mine.map((a) => {
            const energy = Math.round(energyAt(a, now ?? a.at));
            return (
              <li key={a.asset + a.ref}>
                <span>{nameOf(a.asset, a.ref)}</span>
                <span className={s.energy} data-low={energy < 50 || undefined}>{energy}% rested</span>
                <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => turn(a)}>
                  {a.playing === null ? "Send in" : "Rest"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {error && <p className={s.small} data-tone="bad" role="alert">{error}</p>}
      <ol className={s.runs}>
        {of.recent.slice(0, 5).map((r) => (
          <li key={r.slot}>
            <b>{r.winner}</b> won. House stake {whole(r.house)}. {r.paid > 0 ? `${whole(r.paid)} points to its staker.` : "No staked animal won."}
          </li>
        ))}
        {of.recent.length === 0 && <li>No staked round yet.</li>}
      </ol>
    </>
  );
}
