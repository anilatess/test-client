/**
 * Flow (Bloom Shot) stage - flow wire protocol (v3) referans istemcisi.
 *
 * Her SpinStep sadece animasyon olaylarını taşır: transfer (t), bloom (b), refill (ns), step win.
 * Gerisini istemci spin başı gridinden türetir:
 *   transfer -> bloom -> çarpan karoları (m) -> silme -> yerçekimi -> refill.
 * Çarpan katmanı sunucudan gelir (otoriter); koordinatlar reel-major: pos = reel * ROWS + row.
 */
import { BaseStage } from "./base-stage.js";
import { stageBus } from "../stage-bus.js";
import { stageConfig } from "../stage-config.js";
import { clear, clone, el, money, roundMoney, sleep } from "../stage-kit.js";
import { registerStage } from "./registry.js";

const ROWS = 5;
const COLS = 6;
const MAX_PETALS = 8;
const SCATTER = 9;
const WILD = 10;

const COLORS: Record<number, { name: string; hex: string }> = {
  1: { name: "Scarlet", hex: "#ef233c" },
  2: { name: "Indigo", hex: "#4361ee" },
  3: { name: "Magenta", hex: "#e14fd0" },
  4: { name: "Gold", hex: "#f4c430" },
  5: { name: "Violet", hex: "#9d4edd" },
  6: { name: "Crimson", hex: "#a4133c" },
  7: { name: "Teal", hex: "#2ec4b6" },
  8: { name: "Amber", hex: "#fb8500" },
};

/** Animasyon süreleri (ms), 1x hızda. */
const T = { transfer: 240, bloom: 550, tile: 320, remove: 320, drop: 380, pause: 140 };

type FlowerCell = [code: number, petals: number];
type WildCell = [code: number, colors: number[]];
type ScatterCell = [code: number];
type Cell = 0 | FlowerCell | WildCell | ScatterCell;
type Grid = Cell[][];
type Matrix = number[][];
type Transfer = [from: number, to: number, amount: number, path?: number[]];

interface FlowStep {
  t: Transfer[];
  b: [pos: number, mult: number, win: number][];
  m?: [pos: number, total: number][][];
  ns?: Cell[][];
  win: number;
}

interface FlowRound {
  grid: Grid;
  steps: FlowStep[];
  totalWin?: number;
  scatterWin?: number;
  scatters?: unknown[];
  isCapped?: boolean;
  clientAction?: string;
  freeSpin?: {
    multipliers?: Matrix;
    totalRounds: number;
    playedRounds: number;
    featureWin: number;
    extraRounds?: number;
  };
}

interface FlowHistory {
  grid?: Grid;
  freeSpin?: { multipliers?: Matrix };
}

interface HudPatch {
  win?: number;
  scatters?: string | number;
  step?: string;
  fs?: string;
}

const emptyGrid = (): Grid => Array.from({ length: COLS }, () => Array<Cell>(ROWS).fill(0));
const zeros = (): Matrix => Array.from({ length: COLS }, () => Array<number>(ROWS).fill(0));
const hasMultipliers = (m?: Matrix): m is Matrix =>
  Array.isArray(m) && m.some((reel) => reel?.some((value) => value > 0));

/** Reel-major çözüm: pos = reel * ROWS + row -> [reel, row]. */
const idx2pos = (p: number): [number, number] => [Math.floor(p / ROWS), p % ROWS];

const isWild = (c: Cell): c is WildCell => c !== 0 && c[0] === WILD;
const isScatter = (c: Cell): c is ScatterCell => c !== 0 && c[0] === SCATTER;
const isFlower = (c: Cell): c is FlowerCell => c !== 0 && c.length === 2 && c[0] !== WILD;

const fmt = (v: unknown): string => money(v);
const fmtMult = (v: number): string => String(roundMoney(v));

interface Els {
  board: HTMLElement;
  hudWin: HTMLElement;
  hudScatters: HTMLElement;
  hudStep: HTMLElement;
  hudFs: HTMLElement;
  force: HTMLSelectElement;
  seed: HTMLInputElement;
  stopIndices: HTMLInputElement;
}

class FlowStage extends BaseStage<FlowRound, FlowHistory> {
  private grid: Grid = emptyGrid();
  private mults: Matrix = zeros();
  private els: Els | null = null;

  mount(root: HTMLElement): void {
    clear(root);
    root.className = "stage stage-flow";
    root.innerHTML = `
      <div class="stage-flow-layout">
        <div class="bloom-board" data-flow="board"></div>
        <div class="stage-hud">
          <div class="stage-cheat">
            <label>Force
              <select class="form-select form-select-sm" data-flow="force">
                <option value="">off</option>
                <option value="scatter">scatter</option>
              </select>
            </label>
            <label>Seed
              <input
                class="form-control form-control-sm"
                data-flow="seed"
                type="number"
                step="1"
                placeholder="auto"
              />
            </label>
            <label>Stop Indices
              <input
                class="form-control form-control-sm"
                data-flow="stopIndices"
                type="text"
                placeholder="5,12,3,8,0,14"
              />
            </label>
            <small>Force outcome arar. Seed doldurursan ayni spin replay olur. Stop indices: virgülle ayrilmis col baslangiclari.</small>
          </div>
          <div class="stage-stat"><span>Round Win</span><b data-flow="win">0.00</b></div>
          <div class="stage-stat"><span>Scatters</span><b data-flow="scatters">-</b></div>
          <div class="stage-stat"><span>Step</span><b data-flow="step">-</b></div>
          <div class="stage-stat"><span>Free Spins</span><b data-flow="fs">-</b></div>
          <div class="stage-notes"></div>
        </div>
      </div>`;

    const q = <T extends HTMLElement>(name: string) =>
      root.querySelector<T>(`[data-flow="${name}"]`)!;
    this.els = {
      board: q("board"),
      hudWin: q("win"),
      hudScatters: q("scatters"),
      hudStep: q("step"),
      hudFs: q("fs"),
      force: q("force"),
      seed: q("seed"),
      stopIndices: q("stopIndices"),
    };
    for (let i = 0; i < ROWS * COLS; i += 1) this.els.board.appendChild(el("div", "bloom-cell"));

    this.grid = emptyGrid();
    this.mults = zeros();
    this.renderBoard();
  }

  getSpinInput(): Record<string, unknown> {
    const extra: Record<string, unknown> = {};
    const force = this.els?.force.value;
    if (force === "scatter") extra.force = force;

    const seedRaw = this.els?.seed.value.trim();
    if (seedRaw) {
      const seed = Number(seedRaw);
      if (Number.isInteger(seed)) extra.seed = seed;
    }

    const stopRaw = this.els?.stopIndices.value.trim();
    if (stopRaw) {
      const indices = stopRaw.split(",").map(Number).filter(Number.isInteger);
      if (indices.length > 0) extra.stopIndices = indices;
    }
    return extra;
  }

  protected isPlayable(round: FlowRound): boolean {
    return !!round?.grid;
  }

  protected onReset(history: FlowHistory): void {
    if (!this.els || !history?.grid) return;
    this.grid = clone(history.grid);
    this.mults = history.freeSpin?.multipliers ? clone(history.freeSpin.multipliers) : zeros();
    this.renderBoard();
    stageBus.setStatus("idle", "hazir");
    this.setHud({ win: 0, scatters: "-", step: "-", fs: "-" });
    stageBus.note("init grid yuklendi", "ok");
  }

  protected async onPlayRound(round: FlowRound): Promise<void> {
    this.grid = clone(round.grid);
    // Base/buy girişleri çarpansız başlar. Free spin'de mevcut katman korunur; yoksa
    // (manual replay/reconnect) sunucunun çarpanları kullanılır.
    if (round.clientAction !== "freeSpin") {
      this.mults = zeros();
    } else if (!hasMultipliers(this.mults) && hasMultipliers(round.freeSpin?.multipliers)) {
      this.mults = clone(round.freeSpin.multipliers);
    }
    this.renderBoard();
    stageBus.setStatus("busy", "replaying...");

    const stepCount = round.steps.length;
    let accumulated = 0;
    this.setHud({ win: 0, scatters: round.scatters?.length ?? "-", step: `0/${stepCount}` });
    this.updateFsHud(round);
    await sleep(T.pause);

    for (let i = 0; i < stepCount; i += 1) {
      const step = round.steps[i];
      this.setHud({ step: `${i + 1}/${stepCount}` });

      await this.phaseTransfers(step);
      await this.phaseBlooms(step);
      await this.phaseMultipliers(step);
      await this.phaseRemoval(this.deriveRemovals());
      await this.phaseGravityRefill(step);

      accumulated += step.win;
      this.setHud({ win: accumulated });
      stageBus.setStatus("ok", `step ${i + 1}/${stepCount}`);
      await sleep(T.pause);
    }

    // Toplam sunucudan gelir; sadece göster.
    const total = roundMoney(round.totalWin || 0);
    this.setHud({ win: total });
    stageBus.note(
      `round OK - totalWin ${fmt(total)}${round.scatterWin ? ` (scatter +${fmt(round.scatterWin)})` : ""}`,
      "ok",
    );
    stageBus.setStatus("ok", `totalWin ${fmt(total)}`);
    if (round.isCapped) stageBus.note("WIN CAP! feature 15.000x tavanina ulasti", "warn");
    if (round.freeSpin?.multipliers) {
      this.mults = clone(round.freeSpin.multipliers);
      this.renderBoard();
    }
  }

  // ------------------------------------------------------------------ render
  private get ui(): Els {
    if (!this.els) throw new Error("stage mount edilmedi");
    return this.els;
  }

  /** DOM satır-major (row * COLS + reel), state reel-major. */
  private cellEl(reel: number, row: number): HTMLElement {
    return this.ui.board.children[row * COLS + reel] as HTMLElement;
  }

  private renderCell(reel: number, row: number): void {
    const element = this.cellEl(reel, row);
    const cell = this.grid[reel][row];
    const mult = this.mults[reel][row];
    element.className = "bloom-cell";
    element.innerHTML = "";
    element.style.removeProperty("--flower");
    element.style.removeProperty("--fill");

    if (cell !== 0) {
      if (isScatter(cell)) {
        element.classList.add("is-scatter");
        element.innerHTML = '<div class="bloom-symbol">&#9733;</div><div class="bloom-tag">SC</div>';
      } else if (isWild(cell)) {
        element.classList.add("is-wild");
        const dots = cell[1].map((code) => `<i style="background:${COLORS[code].hex}"></i>`).join("");
        element.innerHTML = `<div class="bloom-symbol">W</div><div class="bloom-wild-dots">${dots}</div>`;
      } else {
        const [code, petals] = cell;
        element.classList.add("is-flower");
        element.style.setProperty("--flower", COLORS[code].hex);
        element.style.setProperty("--fill", String(petals / MAX_PETALS));
        element.innerHTML = `<div class="bloom-petals">${petals}</div><div class="bloom-tag">${COLORS[code].name.slice(0, 3)}</div>`;
      }
    }

    if (mult > 0) {
      const badge = el("div", "bloom-mult");
      badge.textContent = `x${fmtMult(mult)}`;
      element.appendChild(badge);
    }
  }

  private renderBoard(): void {
    for (let reel = 0; reel < COLS; reel += 1)
      for (let row = 0; row < ROWS; row += 1) this.renderCell(reel, row);
  }

  private setHud(patch: HudPatch): void {
    const ui = this.ui;
    if (patch.win !== undefined) ui.hudWin.textContent = fmt(patch.win);
    if (patch.scatters !== undefined) ui.hudScatters.textContent = String(patch.scatters);
    if (patch.step !== undefined) ui.hudStep.textContent = patch.step;
    if (patch.fs !== undefined) ui.hudFs.textContent = patch.fs;
  }

  private updateFsHud(round: FlowRound): void {
    const fs = round.freeSpin;
    if (!fs) {
      this.setHud({ fs: "-" });
      return;
    }
    const remaining = fs.totalRounds - fs.playedRounds;
    let text = `${remaining}/${fs.totalRounds} kaldi | feature ${fmt(fs.featureWin)}`;
    if ((fs.extraRounds ?? 0) > 0) text += ` | RETRIGGER +${fs.extraRounds}`;
    this.setHud({ fs: text });
  }

  private centerOf(reel: number, row: number): [number, number] {
    const cell = this.cellEl(reel, row).getBoundingClientRect();
    const board = this.ui.board.getBoundingClientRect();
    return [cell.left - board.left + cell.width / 2, cell.top - board.top + cell.height / 2];
  }

  // ------------------------------------------------------------------ phases
  private async flyPetal(waypoints: [number, number][], colorHex: string): Promise<void> {
    if (stageConfig.speed <= 0) return;
    const dot = el("div", "bloom-fly");
    dot.style.background = colorHex;
    const [x0, y0] = waypoints[0];
    dot.style.transform = `translate(${x0}px, ${y0}px)`;
    this.ui.board.appendChild(dot);
    dot.getBoundingClientRect();

    const legMs = (T.transfer * stageConfig.speed) / (waypoints.length - 1);
    dot.style.transition = `transform ${legMs}ms linear`;
    for (let i = 1; i < waypoints.length; i += 1) {
      const [x, y] = waypoints[i];
      dot.style.transform = `translate(${x}px, ${y}px)`;
      await new Promise((r) => setTimeout(r, legMs));
    }
    dot.remove();
  }

  /** Petal akışı: grid'deki petal sayılarını transfer bittikçe günceller. */
  private async phaseTransfers(step: FlowStep): Promise<void> {
    for (const t of step.t) {
      const [from, to, amount] = t;
      const [fReel, fRow] = idx2pos(from);
      const [tReel, tRow] = idx2pos(to);
      const src = this.grid[fReel][fRow];
      const dst = this.grid[tReel][tRow];
      const colorHex = isFlower(dst) ? COLORS[dst[0]].hex : "#ffffff";

      const waypoints = [this.centerOf(fReel, fRow)];
      for (const wp of t[3] || []) waypoints.push(this.centerOf(...idx2pos(wp)));
      waypoints.push(this.centerOf(tReel, tRow));

      this.cellEl(fReel, fRow).classList.add("is-source");
      await this.flyPetal(waypoints, colorHex);
      this.cellEl(fReel, fRow).classList.remove("is-source");

      if (isFlower(dst)) {
        if (isWild(src)) {
          const i = src[1].indexOf(dst[0]);
          if (i !== -1) src[1].splice(i, 1);
          dst[1] += 1;
        } else if (isFlower(src)) {
          src[1] -= amount;
          dst[1] += amount;
        }
        this.renderCell(fReel, fRow);
        this.renderCell(tReel, tRow);
      }
    }
  }

  private async phaseBlooms(step: FlowStep): Promise<void> {
    if (step.b.length === 0) return;
    for (const [pos, mult, win] of step.b) {
      const element = this.cellEl(...idx2pos(pos));
      element.classList.add("is-bloom");
      const pop = el("div", "bloom-win-pop");
      pop.textContent = `+${fmt(win)}${mult > 1 ? ` (x${fmtMult(mult)})` : ""}`;
      element.appendChild(pop);
    }
    await sleep(T.bloom);
  }

  /** m: etkilenen hücreler [[pos, yeniToplam], ...], bloom hücresi ilk. Katman sunucudan gelir. */
  private async phaseMultipliers(step: FlowStep): Promise<void> {
    for (const affected of step.m || []) {
      if (affected.length === 0) continue;
      const [tilePos, bloomTotal] = affected[0];
      const [tReel, tRow] = idx2pos(tilePos);
      const tileValue = bloomTotal - this.mults[tReel][tRow]; // delta = çekilen karo değeri

      for (const [pos, newTotal] of affected) {
        const [reel, row] = idx2pos(pos);
        this.mults[reel][row] = newTotal;
        this.renderCell(reel, row);
      }

      const element = this.cellEl(tReel, tRow);
      element.classList.add("is-tiled");
      const pop = el("div", "bloom-tile-pop");
      pop.textContent = `x${fmtMult(tileValue)}`;
      element.appendChild(pop);
      await sleep(T.tile);
      element.classList.remove("is-tiled");
      pop.remove();
    }
  }

  /** Bu adımda silinecek hücreler: dolu bloom, 0 yapraklı çiçek, boşalmış wild. Scatter kalır. */
  private deriveRemovals(): [number, number][] {
    const removed: [number, number][] = [];
    for (let reel = 0; reel < COLS; reel += 1) {
      for (let row = 0; row < ROWS; row += 1) {
        const cell = this.grid[reel][row];
        if (cell === 0) continue;
        if (isWild(cell)) {
          if (cell[1].length === 0) removed.push([reel, row]);
        } else if (isFlower(cell) && (cell[1] >= MAX_PETALS || cell[1] <= 0)) {
          removed.push([reel, row]);
        }
      }
    }
    return removed;
  }

  private async phaseRemoval(removed: [number, number][]): Promise<void> {
    if (removed.length === 0) return;
    for (const [reel, row] of removed) this.cellEl(reel, row).classList.add("is-removing");
    await sleep(T.remove);
    for (const [reel, row] of removed) this.grid[reel][row] = 0;
    this.renderBoard();
  }

  /** Yerçekimi (hayatta kalanlar alta iner) + ns refill'leri, sonra animasyon. */
  private async phaseGravityRefill(step: FlowStep): Promise<void> {
    const offsets: Record<string, number> = {}; // "reel:row" -> düşülen satır

    for (let reel = 0; reel < COLS; reel += 1) {
      const survivors: Cell[] = [];
      const survivorRows: number[] = [];
      for (let row = 0; row < ROWS; row += 1) {
        if (this.grid[reel][row] !== 0) {
          survivors.push(this.grid[reel][row]);
          survivorRows.push(row);
        }
      }

      const newReel = Array<Cell>(ROWS).fill(0);
      const startRow = ROWS - survivors.length;
      survivors.forEach((cell, i) => {
        const newRow = startRow + i;
        newReel[newRow] = cell;
        if (newRow !== survivorRows[i]) offsets[`${reel}:${newRow}`] = newRow - survivorRows[i];
      });

      const incoming = step.ns?.[reel] || [];
      incoming.forEach((cell, i) => {
        newReel[i] = clone(cell);
        offsets[`${reel}:${i}`] = incoming.length - i;
      });

      this.grid[reel] = newReel;
    }

    this.renderBoard();
    if (stageConfig.speed <= 0 || Object.keys(offsets).length === 0) return;

    const board = this.ui.board;
    const cellH = (board.children[0] as HTMLElement).getBoundingClientRect().height + 6;
    for (const [key, drop] of Object.entries(offsets)) {
      if (drop <= 0) continue;
      const [reel, row] = key.split(":").map(Number);
      const element = this.cellEl(reel, row);
      element.style.transition = "none";
      element.style.transform = `translateY(${-drop * cellH}px)`;
      element.getBoundingClientRect();
      element.style.transition = `transform ${T.drop * stageConfig.speed}ms cubic-bezier(.25,.9,.4,1.15)`;
      element.style.transform = "translateY(0)";
    }
    await sleep(T.drop + 60);
    for (const child of Array.from(board.children) as HTMLElement[]) {
      child.style.removeProperty("transition");
      child.style.removeProperty("transform");
    }
  }
}

registerStage("flow", new FlowStage());
