import Link from "next/link";
import { LINKS, TEAM, NFT_ADDRESS, explorerAddress, short } from "@/lib/config";
import { Logo } from "./Logo";
import { FooterCall } from "./FooterCall";
import s from "./chrome.module.css";

/** the menu's own words (NAV_ITEMS in Nav.tsx), and the two places it has no room for */
const HOUSE = [
  { href: "/games", label: "Games" },
  { href: "/portal", label: "Earn" },
  { href: "/tour", label: "Tour" },
  { href: "/stake", label: "Stake" },
  { href: "/atm", label: "ATM" },
  { href: "/dao", label: "DAO" },
  { href: "/treasury", label: "Treasury" },
  { href: "/join", label: "Join" },
  { href: "/billboard", label: "Advertise" },
];

export function Footer() {
  return (
    <footer className={s.footer}>
      <div className={`shell ${s.footInner}`}>
        <div className={s.footBrand}>
          <Logo variant="stacked" />
          <p className={s.motto}>Simping for what truly matters, until you actually get it.</p>
          <FooterCall />
        </div>

        <div className={s.footCols}>
          <nav aria-label="Footer">
            <h2>Explore</h2>
            <ul>
              {HOUSE.map((m) => (
                <li key={m.href}><Link href={m.href}>{m.label}</Link></li>
              ))}
            </ul>
          </nav>
          <div>
            <h2>Follow</h2>
            <ul>
              <li><a href={LINKS.x} target="_blank" rel="noreferrer">@monadsimpcult</a></li>
              <li><a href={LINKS.opensea} target="_blank" rel="noreferrer">OpenSea</a></li>
              <li><a href={LINKS.github} target="_blank" rel="noreferrer">Source code</a></li>
            </ul>
          </div>
          <div className={s.crew}>
            <h2>Team</h2>
            <ul>
              {TEAM.map((t) => (
                <li key={t.handle}>
                  <a href={`https://x.com/${t.handle}`} target="_blank" rel="noreferrer">@{t.handle}</a> <span>{t.role}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      <div className={`shell ${s.fine}`}>
        <div>
          <p>The official Simp Cult site. Not affiliated with Monad or the Monad Foundation.</p>
          <p>
            Monad logo © Monad Foundation, CC BY 4.0. Chog, Molandak and Moyaki are Monad community characters.
          </p>
        </div>
        <a className={`link ${s.contract}`} href={explorerAddress(NFT_ADDRESS)} target="_blank" rel="noreferrer">
          NFT contract {short(NFT_ADDRESS)}
        </a>
      </div>
    </footer>
  );
}
