import { BaseStage } from "./base-stage.js";
import { stageBus } from "../stage-bus.js";
import { clear, colorForId, el, money, sleep } from "../stage-kit.js";

export type Grid = (number | null)[][];

export interface GridSkin {
  prefix: string; // CSS önek: "line" -> line-board, line-cell, line-sym ...
  stage: string; // kök element sınıfı
  layout: string; // board + HUD'ı saran kutu
}

export const LINE_SKIN: GridSkin = {
  prefix: "line",
  stage: "stage stage-line",
  layout: "stage-line-layout",
};

export interface SymbolMeta {
  label: string;
  color: string;
  accent?: string;
}

export interface GridWin {
  line: number;
  symbol: number;
  payout: number;
  positions: number[]; // reel başına satır indexi
}

export interface ProgressEntry {
  current?: number;
  positions?: number[] | number[][];
}
export type Progress = Record<string, ProgressEntry | undefined>;

export interface CoinBoost {
  winAmountPositions?: number[][];
  coins?: number[][];
  beforeAmount?: number;
  addedAmount?: number;
}

export interface CheatOptions {
  forces: readonly string[];
  stopPlaceholder: string;
  stopUnit: string;
}

/** HUD'daki tek bir "etiket: değer" satırı. */
export function stat(label: string, key: string, initial = "-", tag: "b" | "code" = "b"): string {
  return `<div class="stage-stat"><span>${label}</span><${tag} data-hud="${key}">${initial}</${tag}></div>`;
}

export function symbolMeta(table: Record<number, SymbolMeta>, id: number): SymbolMeta {
  return table[id] ?? { label: `SYM ${id}`, color: colorForId(id) };
}

export function readableTextColor(hex: string): string {
  const normalized = hex.replace("#", "");
  const r = parseInt(normalized.slice(0, 2), 16);
  const g = parseInt(normalized.slice(2, 4), 16);
  const b = parseInt(normalized.slice(4, 6), 16);
  return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? "#111827" : "#f8fafc";
}

export function isProgressCell(progress: Progress | undefined, col: number, row: number): boolean {
  return Object.values(progress ?? {}).some((entry) => {
    const pos = entry?.positions;
    if (!Array.isArray(pos)) return false;
    const list = (Array.isArray(pos[0]) ? pos : [pos]) as number[][];
    return list.some(([c, r]) => c === col && r === row);
  });
}

/**
 * Izgara tabanlı stage'lerin ortak iskeleti: mount şablonu, HUD alanları,
 * hücre çizimi, vurgulama ve spin hile paneli burada. Alt sınıf sadece
 * oyuna özel veriyi ve metinleri yazar.
 */
export abstract class GridStage<TRound, THistory> extends BaseStage<TRound, THistory> {
  protected abstract readonly skin: GridSkin;
  protected abstract hudTemplate(): string;

  protected readonly timing = { reveal: 120, win: 700, pause: 350 };

  // clearHighlights'ın temizlediği sınıflar. Alt sınıf kendi sınıflarını ekleyebilir.
  protected readonly highlightClasses: readonly string[] = ["is-win", "is-dim"];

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
  }

  protected beforeMount(): void {}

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

  // ---- hücreler ----

  /** grid[col][row] düzenindeki ızgarayı çizer; her hücreyi paint ile boyatır. */
  protected renderGrid<T extends number | null>(
    grid: T[][],
    paint: (id: T, cell: HTMLElement, col: number, row: number) => void,
  ): void {
    const { board } = this;
    const { prefix } = this.skin;
    const cols = grid.length;
    const rows = cols ? grid[0].length : 0;

    clear(board);
    board.style.gridTemplateColumns = `repeat(${cols}, var(--${prefix}-cell))`;
    board.style.gridTemplateRows = `repeat(${rows}, var(--${prefix}-cell))`;

    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const id = grid[col][row];
        const cell = el("div", `${prefix}-cell`);
        cell.dataset.cell = `${col}-${row}`;
        if (id !== null && id !== undefined) cell.dataset.symbol = String(id);
        paint(id, cell, col, row);
        board.appendChild(cell);
      }
    }
  }

  protected setSymbol(cell: HTMLElement, id: number, name = ""): void {
    const { prefix } = this.skin;
    cell.innerHTML = `<span class="${prefix}-sym">${id}</span>${
      name ? `<span class="${prefix}-name">${name}</span>` : ""
    }`;
  }

  protected paintSymbol(cell: HTMLElement, meta: SymbolMeta): void {
    cell.style.setProperty("--sym", meta.color);
    cell.style.borderColor = meta.accent || meta.color;
    cell.style.color = readableTextColor(meta.color);
  }

  protected cellEl(col: number, row: number): HTMLElement | null {
    return this.board.querySelector<HTMLElement>(`[data-cell="${col}-${row}"]`);
  }

  protected cells(): NodeListOf<HTMLElement> {
    return this.board.querySelectorAll<HTMLElement>(`.${this.skin.prefix}-cell`);
  }

  // ---- vurgulama ----

  protected clearHighlights(): void {
    if (!this.isMounted) return;
    for (const cell of this.cells()) cell.classList.remove(...this.highlightClasses);
    for (const pop of this.board.querySelectorAll(".line-win-pop")) pop.remove();
  }

  /** Hücrenin üstüne küçük kazanç etiketi koyar. */
  protected addPop(cell: HTMLElement | null, text: string): void {
    if (!cell) return;
    const pop = el("div", "line-win-pop");
    pop.textContent = text;
    cell.appendChild(pop);
  }

  protected dimAll(): void {
    for (const cell of this.cells()) cell.classList.add("is-dim");
  }

  protected markWin(positions: readonly (readonly number[])[], className = "is-win"): void {
    for (const [col, row] of positions) {
      const cell = this.cellEl(col, row);
      if (!cell) continue;
      cell.classList.remove("is-dim");
      cell.classList.add(className);
    }
  }

  /** Verilen [col,row] hücrelerini öne çıkarır, gerisini soluklaştırır. */
  protected highlightCells(positions: readonly (readonly number[])[]): void {
    this.clearHighlights();
    this.dimAll();
    this.markWin(positions);
  }

  /** rows[reel] = o reel'de kazanan satır. */
  protected highlightLine(rows: readonly number[]): void {
    this.highlightCells(rows.map((row, col) => [col, row]));
  }

  protected async playLineWins(wins: readonly GridWin[]): Promise<void> {
    for (const win of wins) {
      this.highlightLine(win.positions);
      stageBus.note(`line ${win.line}: sym ${win.symbol} -> +${money(win.payout)}`, "ok");
      await sleep(this.timing.win);
      await sleep(this.timing.pause);
    }
  }

  // ---- spin hile paneli (force / seed / stop indices) ----

  protected cheatPanel({ forces, stopPlaceholder, stopUnit }: CheatOptions): string {
    const options = forces.map((f) => `<option value="${f}">${f}</option>`).join("");
    return `
      <div class="stage-cheat">
        <label>Force
          <select class="form-select form-select-sm" data-hud="force">
            <option value="">off</option>${options}
          </select>
        </label>
        <label>Seed
          <input class="form-control form-control-sm" data-hud="seed" type="number" step="1" placeholder="auto" />
        </label>
        <label>Stop Indices
          <input class="form-control form-control-sm" data-hud="stopIndices" type="text" placeholder="${stopPlaceholder}" />
        </label>
        <small>Force outcome arar. Seed doldurursan ayni spin replay olur. Stop indices: virgülle ayrilmis ${stopUnit} baslangiclari.</small>
      </div>`;
  }

  protected readCheats(forces: readonly string[]): Record<string, unknown> {
    const extra: Record<string, unknown> = {};
    if (!this.isMounted) return extra;

    const force = this.field<HTMLSelectElement>("force").value;
    if (forces.includes(force)) extra.force = force;

    const seedRaw = this.field<HTMLInputElement>("seed").value.trim();
    if (seedRaw) {
      const seed = Number(seedRaw);
      if (Number.isInteger(seed)) extra.seed = seed;
    }

    const stopRaw = this.field<HTMLInputElement>("stopIndices").value.trim();
    if (stopRaw) {
      const indices = stopRaw.split(",").map(Number).filter(Number.isInteger);
      if (indices.length > 0) extra.stopIndices = indices;
    }
    return extra;
  }
}
