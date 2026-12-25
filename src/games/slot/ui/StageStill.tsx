import tablet from "./stills/play-tablet.webp";
import tall from "./stills/play-tall.webp";
import wide from "./stills/play-wide.webp";
import styles from "./slot.module.css";

/**
 * A still of the slot's own 3D room, seen from the camera's resting place (casino/scene/Director.tsx,
 * FRAMES.play). It stands over the stage from the first paint until the stage has drawn: on a cold
 * cache that is several seconds. The camera frames each shape of stage differently, hence three
 * pictures; a phone on its side has a stage of the tablet's shape (slot.module.css). Shoot them again
 * when the room or that camera changes.
 */
export function StageStill() {
  return (
    <picture className={styles.still} data-still aria-hidden>
      <source media="(min-aspect-ratio: 1/1) and (min-height: 481px)" srcSet={wide.src} width={wide.width} height={wide.height} />
      <source media="(min-aspect-ratio: 2/3)" srcSet={tablet.src} width={tablet.width} height={tablet.height} />
      <img src={tall.src} width={tall.width} height={tall.height} alt="" decoding="async" fetchPriority="high" />
    </picture>
  );
}
