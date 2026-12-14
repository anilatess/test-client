import { stageConfig } from "./stage-config.js";

/** Sayı, sayı-string'i ya da Mongo'nun { $numberDecimal } biçimini sayıya çevirir; olmazsa 0. */
export function toNumber(value: unknown): number {
  if (value == null) return 0;

  if (typeof value === "object" && "$numberDecimal" in value) {
    return toNumber(value.$numberDecimal);
  }

  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** "12.50" gibi iki haneli yazı. */
export function money(value: unknown): string {
  return toNumber(value).toFixed(2);
}

export function roundMoney(value: unknown): number {
  return Number(money(value));
}

/** Hıza göre ölçeklenen bekleme. Anlık modda hemen çözülür. */
export function sleep(ms: number): Promise<void> {
  const scaled = ms * stageConfig.speed;
  return scaled <= 0 ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, scaled));
}

/** Hızdan etkilenmeyen gerçek zamanlı bekleme (vurgu döngüleri için). */
export const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

export function clear(element: Element | null): void {
  element?.replaceChildren();
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  html?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (html != null) element.innerHTML = html;
  return element;
}

/** Sayısal sembol id'sinden her seferinde aynı, okunabilir bir renk üretir. */
export function colorForId(id: unknown): string {
  const n = Number(id) || 0;
  const hue = (n * 47) % 360;
  const sat = 60 + ((n * 13) % 25);
  const light = 45 + ((n * 7) % 18);
  return `hsl(${hue} ${sat}% ${light}%)`;
}
