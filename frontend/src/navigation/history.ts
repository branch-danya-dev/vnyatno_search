import { type Mode, pathFor, sections } from "./sections";

const prefix = "vnyatno.m0.";
const memory = new Map<string, string>();

function read(key: string) {
  try {
    return localStorage.getItem(prefix + key) ?? memory.get(key);
  } catch {
    return memory.get(key);
  }
}

function write(key: string, value: string) {
  memory.set(key, value);
  try {
    localStorage.setItem(prefix + key, value);
  } catch {
    // The current tab still remembers navigation when storage is unavailable.
  }
}

export function remember(mode: Mode, slug: string) {
  write("mode", mode);
  write(mode, slug);
}

export function lastPath(mode: Mode = read("mode") === "hire" ? "hire" : "work") {
  const available = sections[mode];
  return pathFor(mode, available.find((section) => section.slug === read(mode)) ?? available[0]);
}
