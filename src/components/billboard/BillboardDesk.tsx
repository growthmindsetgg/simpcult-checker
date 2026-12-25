"use client";

import Link from "next/link";
import { useId, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAddressEqual } from "viem";
import { useAccount } from "wagmi";
import { toast } from "@/components/Toast";
import { WalletButton } from "@/components/wallet/WalletButton";
import { WalletLink } from "@/components/wallet/WalletLink";
import { BOARD_DAYS, DRAFTS_MAX, PRICE_MON, SPOTS, TEXT_MAX, checkLink, checkText, hostOf, isPunycode, textLength, withScheme, type Ad } from "@/lib/billboard/rules";
import type { Mine } from "@/lib/billboard/ads";
import { explorerAddress, explorerTx, short } from "@/lib/config";
import { useNews } from "@/lib/news/client";
import { gotLine } from "@/components/atm/words";
import { useBuy, useLeftovers, useShop, type BuyStep, type ShopState } from "@/lib/shop/client";
import { toWei } from "@/lib/shop/prices";
import { strayAdvert, waitingAdvert, type Done } from "@/lib/shop/settle";
import { useMounted } from "@/lib/useMounted";
import { api, humanError, useSession } from "@/lib/useSession";
import { BoardPreview } from "./BoardPreview";
import s from "./billboard.module.css";
import { PRICE, atTime, standing } from "./words";

const STEP: Partial<Record<BuyStep, string>> = {
  quoting: "Getting the price…",
  wallet: "Confirm in your wallet…",
  confirming: "Waiting for Monad…",
  delivering: "Recording your payment…",
};

/** what was typed and not yet saved: a reload (or a wallet app on a phone) mustn't lose it */
const KEEP = "simp.billboard.draft";
const kept = (): { text: string; link: string } => {
  try {
    const v = JSON.parse(window.localStorage.getItem(KEEP) ?? "null") as { text?: unknown; link?: unknown } | null;
    return { text: typeof v?.text === "string" ? v.text : "", link: typeof v?.link === "string" ? v.link : "" };
  } catch {
    return { text: "", link: "" };
  }
};
const keep = (text: string, link: string) => {
  try {
    if (text || link) window.localStorage.setItem(KEEP, JSON.stringify({ text, link }));
    else window.localStorage.removeItem(KEEP);
  } catch {}
};

/** /billboard: write a line, see it on the board, save it, pay for it, follow it. */
export function BillboardDesk() {
  const mounted = useMounted();
  const { session } = useSession();
  const shop = useShop();
  const address = mounted ? session?.address : undefined;
  const qc = useQueryClient();
  const mineKey = ["billboard", "mine", address];
  const mine = useQuery({ queryKey: mineKey, queryFn: () => api<Mine>("/api/billboard"), enabled: !!address, staleTime: 60_000 });

  const id = useId();
  const [text, setText] = useState("");
  const [link, setLink] = useState("");
  /** the draft being changed, if any */
  const [editing, setEditing] = useState<string | null>(null);
  /** complaints wait until the field was left once, or a save was tried */
  const [seen, setSeen] = useState({ text: false, link: false });
  // filled in once, after the server's empty form has been taken over
  const [restored, setRestored] = useState(false);
  if (mounted && !restored) {
    setRestored(true);
    const was = kept();
    setText(was.text);
    setLink(was.link);
  }
  const textBox = useRef<HTMLInputElement>(null);
  const linkBox = useRef<HTMLInputElement>(null);
  const okText = checkText(text);
  const okLink = checkLink(link);
  const length = textLength(text.trim());
  const textError = !okText.ok && (seen.text || length > TEXT_MAX) ? okText.error : null;
  const linkError = !okLink.ok && seen.link ? okLink.error : null;

  const clear = () => {
    setText("");
    setLink("");
    setEditing(null);
    setSeen({ text: false, link: false });
    keep("", "");
  };
  /** the fields as typed; a saved draft being changed is the server's to keep */
  const write = (nextText: string, nextLink: string) => {
    setText(nextText);
    setLink(nextLink);
    if (!editing) keep(nextText, nextLink);
  };
  const refresh = () => qc.invalidateQueries({ queryKey: ["billboard", "mine"] });

  const save = useMutation({
    mutationFn: (b: { id?: string; text: string; link: string }) => api<{ ad: Ad }>("/api/billboard", { method: "POST", body: JSON.stringify(b) }),
    onSuccess: () => {
      toast.ok("Draft saved", "It is under Your adverts.");
      clear();
      return refresh();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSeen({ text: true, link: true });
    if (!okText.ok) return textBox.current?.focus();
    const full = checkLink(withScheme(link));
    if (!full.ok) return linkBox.current?.focus();
    if (address && !save.isPending) save.mutate({ ...(editing ? { id: editing } : {}), text: okText.value, link: full.value });
  };

  return (
    <div className={s.desk}>
      <BoardPreview line={{ text: text.trim() ? [...text.trim()].slice(0, TEXT_MAX).join("") : "Your line goes here", source: okLink.ok ? hostOf(okLink.value) : "your-site.com" }} />
      <p className={s.track}>
        <Link className="link tap" href="/games/molandak-race">
          See it on the track
        </Link>
      </p>

      <div className={s.columns}>
        <form className={`glass ${s.card}`} onSubmit={submit} noValidate>
          <h2 className="t-h2">{editing ? "Change your draft" : "Write your line"}</h2>
          <div className={s.field}>
            <div className={s.fieldTop}>
              <label className="t-label" htmlFor={`${id}-text`}>
                Your line
              </label>
              <span className={s.count} data-over={length > TEXT_MAX || undefined}>
                {length} / {TEXT_MAX}
              </span>
            </div>
            <input
              ref={textBox}
              id={`${id}-text`}
              className="input"
              value={text}
              onChange={(e) => write(e.target.value, link)}
              onBlur={() => text && setSeen((v) => ({ ...v, text: true }))}
              autoComplete="off"
              aria-invalid={!!textError}
              aria-describedby={textError ? `${id}-text-error` : undefined}
            />
            {textError && (
              <p className={s.error} id={`${id}-text-error`} role="alert">
                {textError}
              </p>
            )}
          </div>
          <div className={s.field}>
            <label className="t-label" htmlFor={`${id}-link`}>
              Link
            </label>
            <input
              ref={linkBox}
              id={`${id}-link`}
              className="input"
              inputMode="url"
              placeholder="https://"
              value={link}
              onChange={(e) => write(text, e.target.value)}
              onBlur={() => {
                if (!link) return;
                const full = withScheme(link);
                if (full !== link) write(text, full);
                setSeen((v) => ({ ...v, link: true }));
              }}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={!!linkError}
              aria-describedby={linkError ? `${id}-link-error` : `${id}-link-hint`}
            />
            {linkError ? (
              <p className={s.error} id={`${id}-link-error`} role="alert">
                {linkError}
              </p>
            ) : (
              <p className={s.hint} id={`${id}-link-hint`}>
                {okLink.ok && isPunycode(okLink.value) ? `This name uses special letters. The board shows it as ${hostOf(okLink.value)}.` : "The board shows the site’s name beside your line."}
              </p>
            )}
          </div>
          {save.error && (
            <p className={s.error} role="alert">
              {humanError(save.error)}
            </p>
          )}
          <div className={s.actions}>
            {address ? (
              <button type="submit" className="btn btn-primary" disabled={save.isPending}>
                {save.isPending ? "Saving…" : editing ? "Save changes" : "Save draft"}
              </button>
            ) : (
              <WalletButton label="Sign in to save" />
            )}
            {editing && (
              <button type="button" className="btn btn-ghost" onClick={clear}>
                Cancel
              </button>
            )}
          </div>
          <p className={s.hint}>
            Saving is free. You pay from the list of your adverts.{!shop.loading && !shop.open && ` ${shop.note}`}
          </p>
        </form>

        <div className={s.facts}>
          <section>
            <h2 className="t-h2">What you get</h2>
            <ul>
              <li>{BOARD_DAYS} days on the Derby’s boards, taking turns with the news. The days start when your line is approved.</li>
              <li>The same {BOARD_DAYS} days in the news on the tour’s projector.</li>
              <li>An “Ad” label, always. Your link is listed on this page while it runs.</li>
              <li>At most {SPOTS} adverts at a time. If the last spot goes while you pay, yours waits for the next one and still gets its {BOARD_DAYS} days.</li>
            </ul>
          </section>
          <section>
            <h2 className="t-h2">Rules</h2>
            <ul>
              <li>No scams, no hate, no adult content.</li>
              <li>No pretending to be someone else.</li>
              <li>No promises of profit.</li>
              <li>An admin reads every advert before it shows. If yours is refused, your {PRICE} is sent back by hand from the treasury.</li>
            </ul>
          </section>
        </div>
      </div>

      {address && (
        <MyAds
          shop={shop}
          mine={mine.data}
          error={mine.error ? humanError(mine.error) : null}
          editing={editing}
          onEdit={(ad) => {
            setText(ad.text);
            setLink(ad.link);
            setEditing(ad.id);
            save.reset();
            textBox.current?.focus();
          }}
          onGone={(gone) => editing === gone && clear()}
          onChanged={refresh}
          onRetry={() => mine.refetch()}
        />
      )}
      <OnNow />
    </div>
  );
}

/** a payment this old that Monad still doesn't know is not coming */
const LOST_MS = 60 * 60_000;

function MyAds({ shop, mine, error, editing, onEdit, onGone, onChanged, onRetry }: { shop: ShopState; mine?: Mine; error: string | null; editing: string | null; onEdit(ad: Ad): void; onGone(id: string): void; onChanged(): Promise<void>; onRetry(): void }) {
  const { step, error: buyError, tx, buy, reset } = useBuy();
  const arrived = (got: Done, title: string) =>
    strayAdvert(got) ? toast.bad("Your payment arrived", gotLine(got)) : waitingAdvert(got) ? toast.info("Paid, but the board is full", gotLine(got), 12_000) : toast.ok(title, "Your advert is waiting for review.");
  /** a payment from an earlier visit, or one that Monad is slow about: paying for the same advert again would only come back */
  const leftovers = useLeftovers((got) => arrived(got, "Your earlier payment arrived"));
  /** the draft the current (or last) payment is for */
  const [paying, setPaying] = useState<string | null>(null);
  const why = useId();
  const { session } = useSession();
  const { address } = useAccount();
  const unplugged = !!session && (!address || !isAddressEqual(address, session.address));
  const [now] = useState(() => Date.now());
  const busy = !["idle", "done", "error"].includes(step);
  const remove = useMutation({
    mutationFn: (id: string) => api("/api/billboard", { method: "DELETE", body: JSON.stringify({ id }) }),
    onSuccess: (_, id) => {
      onGone(id);
      return onChanged();
    },
    onError: (e) => toast.bad("Couldn’t remove it", humanError(e)),
  });
  const pay = async (ad: Ad) => {
    if (!shop.paysTo) return;
    reset();
    setPaying(ad.id);
    const got = await buy({ product: "billboard", mon: PRICE_MON, ref: ad.id, shown: { price: toWei(PRICE_MON), total: 0, points: 0 }, shop: shop.paysTo.address });
    if (got) {
      arrived(got, "Paid");
      if (!strayAdvert(got)) onGone(ad.id);
    } else leftovers.again();
    await onChanged();
  };

  const full = mine && mine.spots.free < 1;
  const closed = shop.loading ? "Checking whether sales are open…" : !shop.open ? shop.note : full ? `The board is full.${mine.spots.nextAt ? ` The next spot opens on ${atTime(mine.spots.nextAt)}.` : " Try again in a few days."}` : null;
  const drafts = mine?.ads.filter((a) => a.state === "draft").length ?? 0;

  return (
    <section className={s.section} aria-labelledby={`${why}-h`}>
      <div className={s.sectionTop}>
        <h2 className="t-h2" id={`${why}-h`}>
          Your adverts
        </h2>
        {mine && (
          <p className={s.hint}>
            {mine.spots.free} of {mine.spots.total} spots free. {drafts} of {DRAFTS_MAX} drafts used.
          </p>
        )}
      </div>
      {error ? (
        <p className={s.error} role="alert">
          {error}{" "}
          <button type="button" className={s.again} onClick={onRetry}>
            Try again
          </button>
        </p>
      ) : !mine ? (
        <p className={s.hint} aria-busy="true">
          Loading your adverts…
        </p>
      ) : !mine.ads.length ? (
        <p className={s.hint}>Nothing here yet. Write a line above and save it.</p>
      ) : (
        <>
          {drafts > 0 && closed && (
            <p className={s.closed} id={why}>
              {closed}
            </p>
          )}
          {drafts > 0 && !closed && unplugged && (
            <p className={s.closed} id={why}>
              <WalletLink>Connect the wallet you signed in with</WalletLink> to pay.
            </p>
          )}
          {drafts > 0 && shop.paysTo && (
            <p className={s.hint}>
              Your wallet will show {PRICE} going to the Simp shop,{" "}
              <a className="link" href={explorerAddress(shop.paysTo.address)} target="_blank" rel="noopener noreferrer">
                {short(shop.paysTo.address)}
              </a>
              , which passes all of it to the treasury,{" "}
              <a className="link" href={explorerAddress(shop.paysTo.treasury)} target="_blank" rel="noopener noreferrer">
                {short(shop.paysTo.treasury)}
              </a>
              . If it shows anything else, refuse.
            </p>
          )}
          {drafts > 0 && !closed && (
            <p className={s.hint}>
              Paid for one, but it still says draft? Give the{" "}
              <Link className="link" href="/atm">
                Dirol ATM
              </Link>{" "}
              the transaction, under “Paid, but nothing arrived?”.
            </p>
          )}
          <ul className={s.ads}>
            {mine.ads.map((ad) => {
              const st = standing(ad, now, mine.waits?.[ad.id]);
              const mineNow = paying === ad.id;
              const sent = ad.state === "draft" && !(mineNow && busy) ? leftovers.left.find((u) => u.ref === ad.id && now - u.at < LOST_MS) : undefined;
              return (
                <li key={ad.id} className={`glass ${s.ad}`}>
                  <div className={s.adText}>
                    <span className={s.state} data-tone={st.tone}>
                      {st.label}
                    </span>
                    {ad.text && <p className={s.line}>{ad.text}</p>}
                    {ad.link && <p className={s.host}>{hostOf(ad.link)}</p>}
                    <p className={s.hint}>
                      {st.note}{" "}
                      {ad.paid && (
                        <a className="link" href={explorerTx(ad.paid.tx)} target="_blank" rel="noopener noreferrer">
                          See the payment
                        </a>
                      )}
                    </p>
                    {mineNow && (busy || buyError) && !sent && (
                      <p className={buyError ? s.error : s.hint} role={buyError ? "alert" : "status"}>
                        {buyError ?? STEP[step]}{" "}
                        {tx && (
                          <a className="link" href={explorerTx(tx)} target="_blank" rel="noopener noreferrer">
                            See the payment
                          </a>
                        )}
                      </p>
                    )}
                    {sent && (
                      <p className={s.hint} role="status">
                        You already sent a payment for this advert, and Monad hasn’t confirmed it yet. Don’t pay again.{" "}
                        <a className="link" href={explorerTx(sent.tx)} target="_blank" rel="noopener noreferrer">
                          See the payment
                        </a>{" "}
                        <button type="button" className={s.again} disabled={leftovers.checking} onClick={leftovers.again}>
                          {leftovers.checking ? "Checking…" : "Check again"}
                        </button>
                      </p>
                    )}
                  </div>
                  {ad.state === "draft" && (
                    <div className={s.actions}>
                      <button type="button" className="btn btn-primary" disabled={!!closed || unplugged || busy || !!sent} aria-describedby={closed || unplugged ? why : undefined} onClick={() => pay(ad)}>
                        Pay {PRICE}
                      </button>
                      <button type="button" className="btn btn-ghost" disabled={busy || editing === ad.id} onClick={() => onEdit(ad)} aria-label={`Change: ${ad.text}`}>
                        Change
                      </button>
                      <button type="button" className="btn btn-ghost" disabled={busy || remove.isPending || !!sent} onClick={() => remove.mutate(ad.id)} aria-label={`Remove: ${ad.text}`}>
                        Remove
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

/** What the boards are showing, as a plain list: a line on a 3D board can't be clicked or read aloud, so its link lives here. */
function OnNow() {
  const items = useNews();
  if (!items.length) return null;
  return (
    <section className={s.section} aria-labelledby="on-now">
      <h2 className="t-h2" id="on-now">
        On the boards now
      </h2>
      <ul className={s.now}>
        {items.map((i) => (
          <li key={i.id}>
            <a href={i.url} {...(i.url.startsWith("/") ? {} : { target: "_blank", rel: i.kind === "ad" ? "sponsored nofollow noopener noreferrer" : "noopener noreferrer" })}>
              <span className={s.from}>
                {i.kind === "ad" && <b>Ad</b>}
                {i.source}
              </span>
              <span>{i.title}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
