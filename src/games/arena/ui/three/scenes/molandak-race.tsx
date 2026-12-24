"use client";
/**
 * Molandak Derby: two to ten Molandaks, three laps of a floodlit oval, a grandstand of cheering fans.
 * The set, characters, camera, effects and the live race graphics live in ../molandak/; this file
 * wires them to the show: one snapshot of `arenaShow` per frame (before anything else reads it),
 * and the lineup (a coarse change) through a subscription.
 */
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { ARENA_GAMES } from "../../../config";
import { arenaShow } from "../../showStore";
import { Director } from "../molandak/Director";
import { Fx } from "../molandak/Fx";
import { makeFrame, updateFrame } from "../molandak/frame";
import { Hud } from "../molandak/Hud";
import { LANES, MAX_FIELD } from "../molandak/layout";
import { Racers } from "../molandak/Racers";
import { Track } from "../molandak/Track";
import type { SceneProps } from "./types";

const ROSTER = ARENA_GAMES["molandak-race"].roster;

export default function Scene({ quality, constrained, reducedMotion }: SceneProps) {
  const lineup = useSyncExternalStore(
    arenaShow.subscribe,
    () => arenaShow.get().lineup,
    () => null,
  );
  // the field on stage, 2–10 (the first six of the roster until a lineup arrives); keyed by id so
  // a re-sent identical lineup doesn't rebuild the silks
  const ids =
    lineup && lineup.game === "molandak-race" && lineup.entrants.length >= 1 && lineup.entrants.length <= MAX_FIELD
      ? lineup.entrants.map((e) => `${e.id}:${e.colors.body}:${e.colors.accent}:${e.name}`).join("|")
      : ROSTER.slice(0, LANES)
          .map((c) => `${c.id}:${c.colors.body}:${c.colors.accent}:${c.name}`)
          .join("|");
  const cast = useMemo(
    () =>
      ids.split("|").map((s) => {
        const [, body, accent, ...name] = s.split(":");
        return { body, accent, name: name.join(":") };
      }),
    [ids],
  );
  const entrants = useMemo(() => cast.map(({ body, accent }) => ({ body, accent })), [cast]);

  const frame = useRef(makeFrame());
  useEffect(() => {
    frame.current.names = cast.map((c) => c.name);
    frame.current.colors = entrants;
  }, [cast, entrants]);
  useFrame((state, dt) => updateFrame(frame.current, state.clock.elapsedTime, dt), -1);

  const tier = useMemo(() => ({ quality, constrained }), [quality, constrained]);
  return (
    <>
      <Director frame={frame} tier={tier} reduced={reducedMotion} />
      <Track frame={frame} tier={tier} reduced={reducedMotion} />
      <Racers frame={frame} entrants={entrants} tier={tier} reduced={reducedMotion} />
      <Fx frame={frame} tier={tier} reduced={reducedMotion} />
      <Hud frame={frame} reduced={reducedMotion} />
    </>
  );
}
