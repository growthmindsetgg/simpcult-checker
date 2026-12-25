"use client";

import { useState } from "react";
import { ModalShell } from "@/components/motion";
import { MEDIA, NFT_HOST, smallOf, type NftDetails } from "@/lib/nft/media";

const local = (url: string) => url.slice(NFT_HOST.length);

/** a picture from the site's own files, or an old one read from IPFS */
function Shot({ src, alt, className = "" }: { src: string; alt: string; className?: string }) {
  const [gone, setGone] = useState(false);
  if (gone) return <span className={`grid aspect-square place-items-center rounded-lg bg-bg-2 p-2 text-center text-[13px] text-mute ${className}`}>No picture right now</span>;
  // eslint-disable-next-line @next/next/no-img-element -- small, already the right size, and up to 421 of them
  return <img src={src} alt={alt} loading="lazy" decoding="async" onError={() => setGone(true)} className={`aspect-square w-full rounded-lg bg-bg-2 object-cover ${className}`} />;
}

/** the new picture, next to today's while the NFT still shows that one */
export function BeforeAfter({ id, d, before }: { id: number; d: NftDetails; before: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded-[var(--r-lg)] border border-line p-3">
      <div className={before ? "grid grid-cols-2 gap-2" : ""}>
        {before && (
          <figure>
            <Shot src={`/api/face?id=${id}`} alt={`#${id} today`} />
            <figcaption className="mt-1.5 text-[13px] text-mute">Today</figcaption>
          </figure>
        )}
        <figure>
          <button type="button" className="block w-full cursor-pointer rounded-lg" onClick={() => setOpen(true)} aria-label={`Look at the new #${id}`}>
            <Shot src={smallOf(d)} alt="" />
          </button>
          {before && <figcaption className="mt-1.5 text-[13px] text-text">New</figcaption>}
        </figure>
      </div>
      <p className="num mt-2 text-[15px] font-semibold">No. {id}</p>
      <Big d={open ? d : null} onClose={() => setOpen(false)} />
    </li>
  );
}

/** one NFT up close: the moving picture and every trait */
function Big({ d, onClose }: { d: NftDetails | null; onClose: () => void }) {
  const [last, setLast] = useState(d);
  if (d && d !== last) setLast(d);
  return (
    <ModalShell open={!!d} onClose={onClose} label={last?.name ?? "NFT"} className="max-w-lg" sheet>
      {last && (
        <div className="p-5 sm:p-6">
          <h2 className="t-h3 text-[20px]">{last.name}</h2>
          {last.animation_url ? (
            <video key={last.name} src={local(last.animation_url)} poster={local(last.image)} autoPlay loop muted playsInline className="mt-4 aspect-square w-full rounded-lg bg-bg-2" />
          ) : (
            <Shot src={local(last.image)} alt={last.name} className="mt-4" />
          )}
          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-[14px]">
            {last.attributes.map((a) => (
              <div key={a.trait_type} className="min-w-0">
                <dt className="text-[13px] text-mute">{a.trait_type}</dt>
                <dd className="[overflow-wrap:anywhere]">{a.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </ModalShell>
  );
}

export function Everything({ all }: { all: NftDetails[] }) {
  const [show, setShow] = useState(false);
  const [big, setBig] = useState<NftDetails | null>(null);
  return (
    <div className="mt-5">
      <button type="button" className="btn btn-ghost btn-sm" aria-expanded={show} onClick={() => setShow(!show)}>{show ? "Hide the whole collection" : "Show all 421"}</button>
      {show && (
        <ul className="mt-4 grid max-h-[70vh] grid-cols-4 gap-1.5 overflow-y-auto rounded-[var(--r-lg)] border border-line p-2 sm:grid-cols-8">
          {all.map((d, i) => (
            <li key={d.name}>
              <button type="button" className="block w-full cursor-pointer rounded-lg" onClick={() => setBig(d)} aria-label={`Look at ${d.name}`}>
                <Shot src={smallOf(d)} alt="" />
                <span className="num block py-0.5 text-center text-[12px] text-mute" aria-hidden>{i + 1}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <Big d={big} onClose={() => setBig(null)} />
    </div>
  );
}

/** the collection's own picture is a setting on each marketplace: the files, and where they go by OpenSea's own help pages */
export function CollectionPicture() {
  const out = { className: "link", target: "_blank", rel: "noreferrer" };
  return (
    <div className="mt-5 grid gap-5 sm:grid-cols-[180px_1fr]">
      <Shot src={`${MEDIA}/collection-logo.png`} alt="The new collection logo" />
      <div className="min-w-0 text-[15px] leading-relaxed text-dim">
        <p>
          The NFT contract has no place for a collection picture, so no transaction can change it. Every marketplace keeps its own, and it is changed there by hand.
        </p>
        <ol className="mt-3 list-decimal space-y-2 pl-5">
          <li>
            Save the <a className="link" href={`${MEDIA}/collection-logo.png`} download="simp-cult-logo.png">logo</a>, the{" "}
            <a className="link" href={`${MEDIA}/collection-banner-wide.jpg`} download="simp-cult-banner-computer.jpg">banner for computers</a> and the{" "}
            <a className="link" href={`${MEDIA}/collection-banner-phone.jpg`} download="simp-cult-banner-phone.jpg">banner for phones</a>.
          </li>
          <li>
            Ask <a {...out} href="https://support.opensea.io">OpenSea’s support</a> to let the main wallet edit the collection. OpenSea names only the treasury as its
            editor, and the treasury can’t sign in there: OpenSea doesn’t take wallets that need two signatures.
          </li>
          <li>
            Then open <a {...out} href="https://studio.opensea.io">OpenSea Studio</a> with the main wallet and pick the collection.
          </li>
          <li>
            Under “Overview Page”, press the pencil, put both banners in and press “Publish Changes”. For the logo, look under “Collection Details”.
          </li>
        </ol>
        <p className="mt-3">
          The 421 NFTs need nothing there: OpenSea had their new artwork within three hours of the update. Should one still show its old picture, open it in{" "}
          <a {...out} href="https://opensea.io/collection/monad-simp-cult/overview">the collection</a>, press “More” and then “Refresh Metadata”.
        </p>
        {/* eslint-disable-next-line @next/next/no-img-element -- shown once, at the size it was made for */}
        <img src={`${MEDIA}/collection-banner-wide.jpg`} alt="The new collection banner" loading="lazy" className="mt-4 aspect-[8/3] w-full rounded-lg object-cover" />
      </div>
    </div>
  );
}
