import { Mast, Printing } from "./parts";
import s from "./portal.module.css";

/** the heading and blank tickets while the points page is on its way: the page's own first picture */
export default function Loading() {
  return (
    <section className="page max-w-6xl">
      <div className={s.desk}>
        <Mast />
        <Printing label="Loading" />
      </div>
    </section>
  );
}
