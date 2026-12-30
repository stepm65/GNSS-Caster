/** Where to go from a rover to a target: metres north and east, the way, up (+) or down. */
export const aim = (target, rover) => {
  const north = target.x - rover.x,
    east = target.y - rover.y;
  return {
    north,
    east,
    way: Math.hypot(north, east),
    turn: ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360,
    up:
      target.h == null || rover.h == null
        ? null
        : target.h - (rover.h - (rover.settings?.pole || 0)),
  };
};

export const SIDES = [
  "to the north",
  "to the north-east",
  "to the east",
  "to the south-east",
  "to the south",
  "to the south-west",
  "to the west",
  "to the north-west",
];
export const side = (turn) => SIDES[Math.floor((turn + 22.5) / 45) % 8];

/** The radius of the picture: the smallest usual one that holds the rover. */
export const reach = (way) =>
  [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 5000, 50000].find(
    (r) => way <= r,
  ) || way;
