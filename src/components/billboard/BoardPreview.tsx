"use client";

import { useEffect, useRef } from "react";
import { onFaces } from "@/games/arena/ui/three/crowd/faces";
import { FACES, paintFace, type Face } from "@/lib/billboard/paint";
import s from "./billboard.module.css";

type Line = { text: string; source: string };

function LedFace({ face, line }: { face: Face; line: Line }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { text, source } = line;
  useEffect(() => {
    const paint = () => {
      const ctx = ref.current?.getContext("2d");
      if (ctx) paintFace(ctx, face, { kind: "ad", title: text, source });
    };
    paint();
    // again when the site's own faces come in
    return onFaces(paint);
  }, [face, text, source]);
  return <canvas ref={ref} width={FACES[face].w} height={FACES[face].h} aria-hidden="true" />;
}

/** The two boards as the Derby draws them (lib/billboard/paint.ts paints both), with this line on them. */
export function BoardPreview({ line }: { line: Line }) {
  return (
    <figure className={s.preview} role="img" aria-label={`Preview of the board. Ad, ${line.source}: ${line.text}`}>
      <div className={s.lamps} aria-hidden="true">
        {[0, 1, 2, 3, 4].map((k) => (
          <i key={k} />
        ))}
      </div>
      <div className={s.cabinet}>
        <LedFace face="board" line={line} />
      </div>
      <div className={s.legs} aria-hidden="true">
        <i />
        <i />
      </div>
      <div className={`${s.cabinet} ${s.strip}`}>
        <LedFace face="strip" line={line} />
      </div>
      <figcaption className={s.caption}>Top: the big board on the back straight. Below: the starting gate and the fence.</figcaption>
    </figure>
  );
}
