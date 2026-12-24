// Characters that are hard to confuse when typed on a field controller:
// no 0/O, 1/l/I.
const ALPHABET = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function strongPassword(length = 16) {
  let result = "";
  while (result.length < length)
    // Drop the uneven tail so that every character is equally likely.
    for (const value of crypto.getRandomValues(new Uint8Array(length * 2)))
      if (value < 256 - (256 % ALPHABET.length) && result.length < length)
        result += ALPHABET[value % ALPHABET.length];
  return result;
}

// One "name: value" per line: any phone camera shows it as text to copy from.
// NTRIP applications have no common QR format to rely on.
export const accessText = ({ host, port, mountpoint, username, password }) =>
  [
    "NTRIP",
    `Host: ${host}`,
    `Port: ${port}`,
    `Mountpoint: ${mountpoint}`,
    `User: ${username}`,
    `Password: ${password}`,
  ].join("\n");

const CYRILLIC = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ё: "e",
  ж: "zh",
  з: "z",
  и: "i",
  й: "y",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "h",
  ц: "c",
  ч: "ch",
  ш: "sh",
  щ: "sch",
  ъ: "",
  ы: "y",
  ь: "",
  э: "e",
  ю: "yu",
  я: "ya",
};

export const mountpointName = (station) =>
  [...String(station || "").toLowerCase()]
    .map((c) => CYRILLIC[c] ?? c)
    .join("")
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase()
    .slice(0, 32) || "BASE";
