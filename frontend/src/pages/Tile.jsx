import React, {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

// Squares that go through the caster are asked for a few at a time: a slow map
// server answers all of them in turn instead of losing most.
const AT_ONCE = 4,
  AGAIN = [2, 4, 8, 15, 30, 60]; // seconds before a square that did not come is asked again
const line = [],
  wanted = new Set(),
  hearers = new Set();
let busy = 0;

const tell = () => hearers.forEach((hear) => hear());
function next() {
  while (busy < AT_ONCE && line.length) {
    busy++;
    line.shift().start();
  }
}

/** How many squares are still to come. */
export const useSquaresLeft = () =>
  useSyncExternalStore(
    (hear) => {
      hearers.add(hear);
      return () => hearers.delete(hear);
    },
    () => wanted.size,
  );

/** One square of a map that the caster brings. */
export function Tile({ src, style, onBroken }) {
  const [state, setState] = useState("waits"), // waits, asked, shown
    job = useRef(null);
  useEffect(() => {
    const mine = { tries: 0, inside: false };
    const enter = () => {
      line.push(mine);
      next();
    };
    mine.start = () => {
      mine.inside = true;
      setState("asked");
    };
    mine.leave = () => {
      if (mine.inside) busy--;
      mine.inside = false;
      next();
    };
    mine.again = () => {
      setState("waits");
      const pause = AGAIN[mine.tries++];
      if (pause) mine.timer = setTimeout(enter, pause * 1000);
      else mine.done();
    };
    mine.done = () => {
      if (wanted.delete(mine)) tell();
    };
    job.current = mine;
    setState("waits");
    wanted.add(mine);
    tell();
    // A square passed by in a quick zoom is not worth asking for.
    mine.timer = setTimeout(enter, 150);
    return () => {
      clearTimeout(mine.timer);
      const at = line.indexOf(mine);
      if (at >= 0) line.splice(at, 1);
      mine.done();
      mine.leave();
    };
  }, [src]);
  return (
    <img
      src={state === "waits" ? undefined : src}
      alt=""
      draggable={false}
      onLoad={() => {
        setState("shown");
        job.current.done();
        job.current.leave();
      }}
      onError={() => {
        job.current.leave();
        job.current.again();
        onBroken?.();
      }}
      style={{ ...style, visibility: state === "shown" ? "visible" : "hidden" }}
    />
  );
}
