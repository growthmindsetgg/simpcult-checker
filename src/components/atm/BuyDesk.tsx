"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { isAddressEqual } from "viem";
import { useAccount, useBalance } from "wagmi";
import { Icon } from "@/components/Icon";
import { OfferCard } from "@/components/offer/OfferCard";
import { WalletButton } from "@/components/wallet/WalletButton";
import { WalletLink } from "@/components/wallet/WalletLink";
import { CHAIN_ID, explorerAddress, explorerTx, short as shortAddress } from "@/lib/config";
import { useShop, type Buy } from "@/lib/shop/client";
import { CARD_EXTRA, FRIEND_OFF, HOLDER_EXTRA, isPackSize, MAX_MON, MIN_MON, NO_PERKS, OFFER, offerOn, OTHER_OFF, PACKS, priceOf, QUOTE_MS, rateFor, SALE, toMon, worth } from "@/lib/shop/prices";
import { usePriceTime } from "@/lib/shop/useOffer";
import { useMounted } from "@/lib/useMounted";
import { useSession } from "@/lib/useSession";
import { SecondLook } from "./SecondLook";
import { broughtBy, gotLine, monText, STEP, whole } from "./words";
import s from "./atm.module.css";

const PAID_HASH = /^0x[0-9a-f]{64}$/i;

const Payment = ({ tx }: { tx: `0x${string}` }) => (
  <a className="link" href={explorerTx(tx)} target="_blank" rel="noopener noreferrer">
    See the payment
  </a>
);

/** sPoints for MON: pick a pack, read the receipt, pay from your own wallet */
export function BuyDesk({ buying, at, onNeedMon }: { buying: Buy; /** the server's priceTime(), on a page it rendered */ at?: number; onNeedMon: () => void }) {
  const id = useId();
  const mounted = useMounted();
  const { session } = useSession();
  const signedIn = !!session;
  const { address } = useAccount();
  const shop = useShop();
  const { step, error, tx, got, buy, claim, reset } = buying;
  const busy = step === "quoting" || step === "wallet" || step === "confirming" || step === "delivering";
  // the numbers change by themselves when the sale or the offer ends, but not under a purchase on its way
  const live = usePriceTime(at);
  const [now, setNow] = useState(live);
  if (!busy && now !== live) setNow(live);
  const [pack, setPack] = useState<number | "own">(100);
  const [own, setOwn] = useState("");
  const [hash, setHash] = useState("");

  const perks = shop.perks ?? NO_PERKS;
  const mon = pack === "own" ? (/^\d{1,6}$/.test(own) ? Number(own) : NaN) : pack;
  const ready = isPackSize(mon);
  // the receipt keeps the last amount that made sense, dimmed, so nothing under it moves
  const [last, setLast] = useState(100);
  if (ready && mon !== last) setLast(mon);
  const shown = ready ? mon : last;
  const price = priceOf(shown, perks);
  const gets = worth(price, perks, now);
  const inWallet = useBalance({ address, chainId: CHAIN_ID, query: { enabled: mounted && !!address, staleTime: 20_000 } });
  const short = ready && inWallet.data !== undefined && inWallet.data.value < price;
  const wrongWallet = mounted && !!session && (!address || !isAddressEqual(address, session.address));
  const purse = got?.purse ?? shop.purse;
  const brought = step === "done" && got ? broughtBy(got) : null;
  // a purchase that brought both gets its own thank you, which stays until the next one
  const thanks = brought?.points ? brought : null;
  const resting = !busy && step !== "error" && (step !== "done" || !!thanks);

  const thanksBox = useRef<HTMLDivElement>(null);
  const thanked = useRef(!!thanks);
  useEffect(() => {
    if (thanks && !thanked.current) thanksBox.current?.scrollIntoView({ block: "nearest" });
    thanked.current = !!thanks;
  });

  const pay = () => {
    if (ready && shop.paysTo) void buy({ product: "spoints", mon, shown: { price, total: gets.total, points: gets.points }, shop: shop.paysTo.address });
  };
  const collect = async (e: FormEvent) => {
    e.preventDefault();
    if (await claim(hash.trim() as `0x${string}`)) setHash("");
  };
  const pick = (p: number | "own") => {
    if (busy) return;
    setPack(p);
    if (!thanks) reset();
  };

  return (
    <>
      {/* outside the column below, so the sticking pay key can never lie on the offer */}
      {offerOn(live) && <OfferCard className={s.offer} />}
      <div className={`${s.split} ${s.buy}`}>
        <div className={s.controls}>
          <fieldset className={s.set} disabled={busy}>
            <legend className="t-label">Pick a pack</legend>
            <div className={s.packs}>
              {PACKS.map(({ mon: m, rate }) => {
                const brings = worth(priceOf(m, perks), perks, now);
                return (
                  <label key={m} className={s.pack}>
                    <input type="radio" name={`${id}-pack`} checked={pack === m} onChange={() => pick(m)} />
                    <b>{whole(brings.total)}</b>
                    <span>sPoints</span>
                    {brings.points > 0 && <small>+&nbsp;{whole(brings.points)} Points</small>}
                    <em>{monText(toMon(priceOf(m, perks)))} MON</em>
                    {m > MIN_MON && <i>{(rate / PACKS[0].rate).toLocaleString("en-US", { maximumFractionDigits: 1 })}× the sPoints per MON</i>}
                    {m === PACKS[PACKS.length - 1].mon && <strong>Best value</strong>}
                  </label>
                );
              })}
            </div>
            <label className={s.own}>
              <input type="radio" name={`${id}-pack`} checked={pack === "own"} onChange={() => pick("own")} />
              <span>Other MON</span>
              <input
                className="input"
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                placeholder={`${MIN_MON} – ${whole(MAX_MON)}`}
                aria-label="Another amount in MON, before any discount"
                value={own}
                onFocus={() => pick("own")}
                // a point stays in the field: dropped, 12.5 would read as 125
                onChange={(e) => setOwn(e.target.value.replace(/[^\d.,]/g, ""))}
              />
            </label>
          </fieldset>
          <ul className={s.perks} aria-label="Extras for holders">
            <li data-on={perks.holder || undefined}>
              <b>+{HOLDER_EXTRA}%</b> with a Simp Cult NFT
            </li>
            <li data-on={perks.card || undefined}>
              <b>+{CARD_EXTRA}%</b> with a Monad Card
            </li>
            <li data-on={perks.off === FRIEND_OFF || undefined}>
              <b>{FRIEND_OFF}% off</b> with a r3tard or a Skrumpey
            </li>
            <li data-on={perks.off === OTHER_OFF || undefined}>
              <b>{OTHER_OFF}% off</b> with another listed NFT or meme coin
            </li>
          </ul>
          {signedIn && shop.perks === null && !shop.loading && <p className={s.small}>Monad didn’t say what your wallet holds, so extras aren’t in these prices yet. They are checked again before you pay.</p>}
        </div>

        <div className={s.printer}>
          <div className={s.slot} aria-hidden />
          {/* printed anew for another pack, not for every key typed */}
          <div className={s.receipt} key={pack}>
            <dl inert={!ready}>
              <div>
                <dt>
                  {whole(shown)} MON × {rateFor(BigInt(shown) * 10n ** 18n)}
                </dt>
                <dd>{whole(gets.base)}</dd>
              </div>
              {gets.sale > 0 && (
                <div>
                  <dt>
                    {SALE.name} +{SALE.extra}%
                  </dt>
                  <dd>{whole(gets.sale)}</dd>
                </div>
              )}
              {gets.holder > 0 && (
                <div>
                  <dt>Simp Cult holder +{HOLDER_EXTRA}%</dt>
                  <dd>{whole(gets.holder)}</dd>
                </div>
              )}
              {gets.card > 0 && (
                <div>
                  <dt>Monad Card +{CARD_EXTRA}%</dt>
                  <dd>{whole(gets.card)}</dd>
                </div>
              )}
              <div className={s.total}>
                <dt>sPoints</dt>
                <dd>{whole(gets.total)}</dd>
              </div>
              {gets.points > 0 && (
                <div className={s.bonus}>
                  <dt>
                    Points on top <small>{OFFER.name}</small>
                  </dt>
                  <dd>+&nbsp;{whole(gets.points)}</dd>
                </div>
              )}
              <div>
                <dt>{perks.off > 0 ? `Price, ${perks.off}% off (${perks.offFor})` : "Price"}</dt>
                <dd>{monText(toMon(price))} MON</dd>
              </div>
              {(shop.paysTo || shop.loading) && (
                <>
                  <div>
                    <dt>Paid to our shop</dt>
                    <dd>
                      {shop.paysTo ? (
                        <a className="tap" href={explorerAddress(shop.paysTo.address)} target="_blank" rel="noopener noreferrer">
                          {shortAddress(shop.paysTo.address)}
                        </a>
                      ) : (
                        "…"
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>then our treasury</dt>
                    <dd>
                      {shop.paysTo ? (
                        <a className="tap" href={explorerAddress(shop.paysTo.treasury)} target="_blank" rel="noopener noreferrer">
                          {shortAddress(shop.paysTo.treasury)}
                        </a>
                      ) : (
                        "…"
                      )}
                    </dd>
                  </div>
                </>
              )}
            </dl>
            {!ready && (
              <p className={s.wrong} role="status">
                {/[.,]/.test(own) ? "Whole MON only. " : ""}Enter {MIN_MON} to {whole(MAX_MON)} MON{/[.,]/.test(own) ? "." : ", in whole MON."}
              </p>
            )}
          </div>

          {/* in one column this stays at the foot of the screen, so a pack and its price are a tap from paying */}
          <div className={s.pay}>
            <p id={`${id}-both`} className={s.both} data-plain={gets.points > 0 ? undefined : true} data-off={!ready || undefined}>
              You get <b>{whole(gets.total)} sPoints</b>
              {gets.points > 0 && (
                <>
                  {" "}
                  and <b>{whole(gets.points)} Points</b>
                </>
              )}
              <span className={s.cost}> for {monText(toMon(price))} MON</span>.
            </p>
            {!mounted || !signedIn ? (
              <WalletButton className="btn-lg" label={shop.open || shop.loading ? "Sign in to buy" : "Sign in to see your price"} />
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-lg"
                disabled={!shop.open || !ready || busy || short || wrongWallet}
                aria-describedby={ready && gets.points > 0 ? `${id}-both` : undefined}
                onClick={pay}
              >
                {busy ? STEP[step] : ready ? `Pay ${monText(toMon(price))} MON` : "Pay"}
              </button>
            )}
          </div>
          <div ref={thanksBox} className={s.thanks} role="status">
            {thanks && (
              <>
                <p className={s.thanksHead}>
                  <Icon name="check" className="h-5 w-5" /> Thank you. Both have arrived.
                </p>
                <p className={s.sums}>
                  <b>+{whole(thanks.sPoints)} sPoints</b> <b>+{whole(thanks.points)} Points</b>
                </p>
                {purse && (
                  <p>
                    You now have <b>{whole(purse.balance)}</b> Points and <b>{whole(purse.sPoints)}</b> sPoints.
                  </p>
                )}
                <p className={s.next}>
                  <Link href="/games" className="btn btn-ghost">
                    Go and play
                  </Link>
                  {tx && <Payment tx={tx} />}
                </p>
              </>
            )}
          </div>
          <p className={s.small} role="status" data-tone={step === "error" ? "bad" : step === "done" && !thanks ? "ok" : undefined}>
            {step === "error" && error}
            {step === "done" && got && !thanks && `${gotLine(got)} Go and play.`}
            {resting && !shop.open && !shop.loading && shop.note}
            {resting && shop.open && wrongWallet && (
              <>
                <WalletLink>Connect the wallet you signed in with</WalletLink> to pay.
              </>
            )}
            {resting && shop.open && !wrongWallet && short && (
              <>
                This wallet has {monText(toMon(inWallet.data!.value))} MON.{" "}
                <button type="button" className="link" onClick={onNeedMon}>
                  Get MON
                </button>
              </>
            )}
            {tx && !thanks && (
              <>
                {" "}
                <Payment tx={tx} />
              </>
            )}
          </p>
          {purse && !thanks && (
            <p className={s.purse}>
              You have <b>{whole(purse.balance)}</b> Points and <b>{whole(purse.sPoints)}</b> sPoints.
            </p>
          )}
          <div className={s.rules}>
            {offerOn(live) && (
              <p>
                {OFFER.name}: together with your sPoints you get the same number of real Points, and getting them moves nobody on a leaderboard. Bet them and they count like any other Points. Start a purchase before the offer ends and it still counts for {QUOTE_MS / 60_000} minutes.
              </p>
            )}
            <p>Play any game with sPoints, one for one like Points. What a winning sPoints bet pays comes back as real Points, and those can be played again like any others.</p>
            <p>Buying or playing sPoints never moves you up a leaderboard. A payment is final: sPoints can’t be turned back into MON.</p>
            <SecondLook />
          </div>
          {signedIn && (
            <details className={s.lost}>
              <summary>Paid, but nothing arrived?</summary>
              <form onSubmit={collect}>
                <label className="t-label" htmlFor={`${id}-hash`}>
                  Transaction hash, from your wallet’s activity
                </label>
                <div className={s.amount}>
                  <input id={`${id}-hash`} className="input" autoComplete="off" spellCheck={false} placeholder="0x…" value={hash} onChange={(e) => setHash(e.target.value)} />
                  <button type="submit" className="btn btn-ghost btn-sm" disabled={busy || !PAID_HASH.test(hash.trim())}>
                    Collect
                  </button>
                </div>
              </form>
            </details>
          )}
        </div>
      </div>
    </>
  );
}
