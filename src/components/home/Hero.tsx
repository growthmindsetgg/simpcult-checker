import Link from "next/link";
import { CasinoLazy } from "@/casino/CasinoLazy";
import { ThreeDToggle } from "@/casino/ThreeDToggle";
import { HeroPoster } from "./HeroPoster";
import { HeroStart } from "./HeroStart";
import s from "./home.module.css";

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

      <div className={`shell ${s.heroCopy}`}>
        <p className={`t-eyebrow ${s.heroEyebrow}`}>The official Simp Cult site · NFT holders on Monad</p>
        <h1 id="hero-title" className={s.heroTitle}>
          <span className="sr-only">simp machine. </span>
          let&rsquo;s go simping.
        </h1>
        <p className={s.heroLead}>
          Check in daily, post about Simp Cult on X and share alpha to earn SIMP&nbsp;Points. Spend them on the machine.
          Free to join with your Monad wallet.
        </p>
        <div className={s.heroActions}>
          <HeroStart />
          <Link href="/games/slot" className={s.quietCta}>
            Play the machine
          </Link>
          {/* phones open on the poster; this brings the live room up (and a laggy desktop can turn it off) */}
          <ThreeDToggle className={s.toggle3d} />
        </div>
      </div>
    </section>
  );
}
