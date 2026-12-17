import { BaseStage } from "./base-stage.js";
import { SpinCheats } from "./spin-cheats.js";
import { clear } from "../stage-kit.js";

/** Stage iskeletinin CSS adları: kök sınıfı, board + HUD'ı saran kutu ve hücre/board öneki. */
export interface StageSkin {
  prefix: string; // CSS önek: "line" -> line-board, line-cell, line-sym ...
  stage: string; // kök element sınıfı
  layout: string; // board + HUD'ı saran kutu
}

/** HUD'daki tek bir "etiket: değer" satırı. */
export function stat(label: string, key: string, initial = "-", tag: "b" | "code" = "b"): string {
  return `<div class="stage-stat"><span>${label}</span><${tag} data-hud="${key}">${initial}</${tag}></div>`;
}

/**
 * Board + HUD düzenli stage'lerin ortak iskeleti: mount şablonu, [data-hud] alanları
 * ve (varsa) spin hile paneli. Alt sınıf sadece skin, HUD satırları ve oyuna özel çizimi yazar.
 */
export abstract class HudStage<TRound, THistory> extends BaseStage<TRound, THistory> {
  protected abstract readonly skin: StageSkin;
  protected abstract hudTemplate(): string;

  /** Spin hile paneli isteyen stage bunu kendi alanında tanımlar. */
  protected readonly cheats: SpinCheats | null = null;

  // mount sırasında bulunan [data-hud] elemanları. Başka stage mount edilince
  // bunlar DOM'dan kopar, böylece eski stage'in animasyon döngüleri kendiliğinden durur.
  private fields = new Map<string, HTMLElement>();

  mount(root: HTMLElement): void {
    this.beforeMount();
    clear(root);
    root.className = this.skin.stage;
    root.innerHTML = `
      <div class="${this.skin.layout}">
        <div class="${this.skin.prefix}-board" data-hud="board"></div>
        <div class="stage-hud">${this.hudTemplate()}<div class="stage-notes"></div></div>
      </div>`;

    this.fields = new Map(
      Array.from(root.querySelectorAll<HTMLElement>("[data-hud]"), (e): [string, HTMLElement] => [
        e.dataset.hud!,
        e,
      ]),
    );
    this.afterMount();
  }

  /** Eski içerik silinmeden hemen önce (ör. animasyon döngülerini durdurmak için). */
  protected beforeMount(): void {}

  /** Alanlar hazır olunca (ör. hücreleri oluşturmak, state'i sıfırlamak için). */
  protected afterMount(): void {}

  protected get isMounted(): boolean {
    return this.fields.size > 0;
  }

  protected field<T extends HTMLElement = HTMLElement>(key: string): T {
    const found = this.fields.get(key);
    if (!found) throw new Error(`Stage mount edilmedi ya da '${key}' alani yok`);
    return found as T;
  }

  protected get board(): HTMLElement {
    return this.field("board");
  }

  /** HUD alanlarına yazı yazar; undefined olanları atlar. */
  protected setText(values: Record<string, string | undefined>): void {
    for (const [key, text] of Object.entries(values)) {
      if (text !== undefined) this.field(key).textContent = text;
    }
  }

  /** ActionBar'ın spin payload'ına eklediği alanlar (hile paneli varsa onun değerleri). */
  getSpinInput(): Record<string, unknown> {
    if (!this.cheats || !this.isMounted) return {};
    return this.cheats.read((key) => this.field<HTMLInputElement | HTMLSelectElement>(key).value);
  }
}
