import { wait } from "../stage-kit.js";

/**
 * Vurgu adımlarını (kazanç hatları, kazanan semboller...) stop() çağrılana kadar
 * sırayla döndürür. Döngü gerçek zamanla çalışır: animasyon hızı anlık modda bile
 * kazançlar görünür kalsın.
 */
export class HighlightLoop {
  private token: { cancelled: boolean } | null = null;

  /** `isAlive` false dönerse (ör. tahta DOM'dan koptuysa) döngü kendiliğinden biter. */
  start<T>(items: readonly T[], show: (item: T) => void, intervalMs: number, isAlive: () => boolean): void {
    if (items.length === 0) return;
    this.stop();

    const token = { cancelled: false };
    this.token = token;

    void (async () => {
      let i = 0;
      while (!token.cancelled && isAlive()) {
        show(items[i % items.length]);
        i += 1;
        await wait(intervalMs);
      }
    })();
  }

  stop(): void {
    if (this.token) this.token.cancelled = true;
    this.token = null;
  }
}
