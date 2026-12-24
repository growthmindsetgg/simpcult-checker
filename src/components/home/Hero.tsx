import Link from "next/link";
import { CasinoLazy } from "@/casino/CasinoLazy";
import { ThreeDToggle } from "@/casino/ThreeDToggle";
import { MonadMark } from "@/components/brand/MonadMark";
import { Heart } from "@/components/Logo";
import { Icon } from "@/components/Icon";
import { LINKS } from "@/lib/config";
import { TourLink } from "@/tour/TourLink";
import { CharacterCustomizer } from "./CharacterCustomizer";
import { HeroPoster } from "./HeroPoster";
import { HeroStart } from "./HeroStart";
import s from "./home.module.css";

/**
 * v0.6 brand links (docs/v0.6/ui.md): Monad's official X account is LINKS.monadX, Simp Cult's X is
 * LINKS.x and the collection is LINKS.opensea (all in src/lib/config.ts).
 */
export const MONAD_X = LINKS.monadX;

/**
 * The hero's top-right corner, under the bar: the Monad × Simp Cult lockup (each mark opens that
 * project's X) and the OpenSea mark (the collection). Every link opens a new tab. The Monad mark is
 * the placeholder badge (components/brand/MonadMark.tsx) until the official artwork is swapped in.
 */
function BrandRail() {
  return (
    <div className={`shell ${s.brandRail}`}>
      <ul className={s.brands} aria-label="Simp Cult elsewhere">
        <li>
          <a href={MONAD_X} target="_blank" rel="noreferrer" className={s.brandLink} aria-label="Monad on X (opens in a new tab)">
            <MonadMark className={s.monadMark} title="Monad" />
          </a>
        </li>
        <li className={s.brandX} aria-hidden>
          ×
        </li>
        <li>
          <a href={LINKS.x} target="_blank" rel="noreferrer" className={`${s.brandLink} ${s.simpMark}`} aria-label="Simp Cult on X (opens in a new tab)">
            <Heart className={s.simpHeart} />
            <span aria-hidden>SIMP CULT</span>
          </a>
        </li>
        <li className={s.brandRule} aria-hidden />
        <li>
          <a href={LINKS.opensea} target="_blank" rel="noreferrer" className={`${s.brandLink} ${s.openSea}`} aria-label="The Simp Cult collection on OpenSea (opens in a new tab)">
            <Icon name="opensea" className={s.openSeaIcon} />
            <span className={s.openSeaWord} aria-hidden>
              OpenSea
            </span>
          </a>
        </li>
      </ul>
    </div>
  );
}

/**
 * Full-bleed hero. The poster (a still of the 3D stage's resting frame) is
 * always painted first, in the server HTML; the live 3D casino mounts over it
 * and fades in once it draws. On the low tier the poster is the hero. The
 * copy sits over both, bottom-left, out of the machine's way.
 */
export function Hero() {
  return (
    <section className={s.hero} aria-labelledby="hero-title">
      <div className={s.stage}>
        <HeroPoster />
        <CasinoLazy mode="hero" fallback={null} className={s.stageCanvas} />
      </div>
      <div className={s.scrim} aria-hidden />
      <BrandRail />
      <CharacterCustomizer />

      <div className={`shell ${s.heroCopy}`}>
        <p className={`t-eyebrow ${s.heroEyebrow}`}>The official Simp Cult site</p>
        <h1 id="hero-title" className={s.heroTitle}>
          <span className="sr-only">Simp Machine. </span>
          Let&rsquo;s go simping.
        </h1>
        <p className={s.heroLead}>
          Check in, post on X and share alpha to earn SIMP&nbsp;Points, then play them in the games. Free with a Monad
          wallet.
        </p>
        <div className={s.heroActions}>
          <HeroStart />
          {/* the 3D casino one can walk through: its code loads on the way there, never with this page */}
          <TourLink className={s.quietCta}>Walk the casino</TourLink>
          {/* v0.6: the machine is the whole floor (/games, every table), not the slot alone */}
          <Link href="/games" className={s.quietCta}>
            See the games
          </Link>
          {/* phones open on the poster; this brings the live room up (and a laggy desktop can turn it off) */}
          <ThreeDToggle className={s.toggle3d} />
        </div>
      </div>
    </section>
  );
}
