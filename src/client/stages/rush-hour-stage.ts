/**
 * Rush Hour stage — public round (RushHourPublicRoundV2).
 *
 * grid:        [symbolId, direction][]     — 16 hücre, sütun-öncelikli
 * multipliers: [copIndex, slotIndex, value][]
 * ws:          [fromCell, to, direction, winAmount][]
 *   to === -1 → çıkış (kazanç sadece o satırda), to >= 0 → kayma hedefi, winAmount 0
 */
import { BaseStage } from "./base-stage.js";
import { registerStage } from "./registry.js";
import { gameContext } from "../game-context.js";
import { stageBus } from "../stage-bus.js";
import { clear, clone, el, money, sleep } from "../stage-kit.js";

const ARROWS = ["↑", "→", "↓", "←"];
const CAR_LABELS: Record<string, string> = {
  compact: "COM",
  sedan: "SED",
  suv: "SUV",
  sport: "SPT",
  truck: "TRK",
};
const CAR_TYPES = ["compact", "sedan", "suv", "sport", "truck"];
const CORNER_SLOTS = new Set([0, 3, 4, 7, 8, 11, 12, 15]);
const COP_LABELS = ["TL", "TR", "BR", "BL"];
const T = { multiplier: 180, move: 420 };
const STEP = [
  { dc: 0, dr: -1 },
  { dc: 1, dr: 0 },
  { dc: 0, dr: 1 },
  { dc: -1, dr: 0 },
];

interface Car {
  arrow: number;
  carType: string;
}
type Board = (Car | null)[];
type WsMove = [from: number, to: number, direction: number, winAmount: number];
type Multiplier = [copIndex: number, slotIndex: number, value: number];
interface Point {
  x: number;
  y: number;
}

interface RushRound {
  grid: [number, number][];
  ws: unknown[];
  multipliers?: Multiplier[];
  mode?: string;
  totalWin?: number;
  isCapped?: boolean;
  clearBonus?: boolean;
  clearBonusAmount?: number;
  winEventType?: string;
}

interface Els {
  root: HTMLElement;
  board: HTMLElement;
  fxLayer: HTMLElement;
  mode: HTMLSelectElement;
  betAmount: HTMLInputElement;
  hudSlots: HTMLElement;
  hudMode: HTMLElement;
  hudMove: HTMLElement;
  hudClear: HTMLElement;
  hudCapped: HTMLElement;
  hudWin: HTMLElement;
}

// ---------------------------------------------------------------- saf yardımcılar
const decodeGrid = (grid: [number, number][]): Board =>
  grid.map(([symbolId, direction]) => ({
    arrow: direction,
    carType: CAR_TYPES[symbolId] ?? "compact",
  }));

function cellExitSlotId(from: number, direction: number): number {
  const col = Math.floor(from / 4);
  const row = from % 4;
  if (direction === 0) return col;
  if (direction === 1) return 4 + row;
  if (direction === 2) return 8 + (3 - col);
  return 12 + (3 - row);
}

const isWsMove = (entry: unknown): entry is WsMove =>
  Array.isArray(entry) &&
  entry.length === 4 &&
  typeof entry[0] === "number" &&
  typeof entry[1] === "number";

/** Düz ws[] kabul eder; eski replay'lerdeki tick-gruplu ws[][] düzleştirilir. */
function normalizeWs(ws: unknown): WsMove[] {
  if (!Array.isArray(ws) || ws.length === 0) return [];
  if (isWsMove(ws[0])) return ws as WsMove[];
  return ws.flatMap((group) => (Array.isArray(group) ? group : [])) as WsMove[];
}

function nextCellIndex(from: number, direction: number): number | null {
  const col = Math.floor(from / 4);
  const row = from % 4;
  const step = STEP[direction];
  if (!step) return null;
  const nextCol = col + step.dc;
  const nextRow = row + step.dr;
  if (nextCol < 0 || nextCol > 3 || nextRow < 0 || nextRow > 3) return null;
  return nextCol * 4 + nextRow;
}

function buildMovePath(orig: number, to: number, direction: number): number[] {
  const path = [orig];
  let current = orig;

  if (to === -1) {
    for (let next = nextCellIndex(current, direction); next !== null; ) {
      path.push(next);
      current = next;
      next = nextCellIndex(current, direction);
    }
    return path;
  }

  while (current !== to) {
    const next = nextCellIndex(current, direction);
    if (next === null) break;
    path.push(next);
    current = next;
    if (path.length > 16) break;
  }
  return path;
}

const countExits = (round: { ws: unknown }): number =>
  normalizeWs(round.ws).filter(([, to]) => to === -1).length;

function resolveBoosts(multipliers: Multiplier[] = []): number[] {
  const boosts = Array<number>(16).fill(1);
  for (const [, slotIndex, value] of multipliers) boosts[slotIndex] = value;
  return boosts;
}

// ---------------------------------------------------------------- stage
class RushHourStage extends BaseStage<RushRound, Partial<RushRound>> {
  private board: Board = Array(16).fill(null);
  private selectedSlots = new Set<number>([0]);
  private slotBetAmount = 1;
  private els: Els | null = null;

  private get ui(): Els {
    if (!this.els) throw new Error("stage mount edilmedi");
    return this.els;
  }

  mount(root: HTMLElement): void {
    clear(root);
    root.className = "stage stage-rush-hour";
    root.innerHTML = `
      <div class="rush-layout">
        <div class="rush-game">
          <div class="rush-officer rush-officer-0" data-officer="0"><span>P</span></div>
          <div class="rush-officer rush-officer-1" data-officer="1"><span>P</span></div>
          <div class="rush-officer rush-officer-2" data-officer="2"><span>P</span></div>
          <div class="rush-officer rush-officer-3" data-officer="3"><span>P</span></div>
          <div class="rush-edge rush-top" data-edge="top"></div>
          <div class="rush-middle">
            <div class="rush-edge rush-side" data-edge="left"></div>
            <div class="rush-board" data-rush="board"></div>
            <div class="rush-edge rush-side" data-edge="right"></div>
          </div>
          <div class="rush-edge rush-bottom" data-edge="bottom"></div>
          <div class="rush-fx-layer" data-rush="fx" aria-hidden="true"></div>
        </div>
        <div class="stage-hud">
          <div class="rush-controls">
            <label>Mode
              <select class="form-select form-select-sm" data-rush="mode">
                <option value="base">BASE</option>
                <option value="ante">ANTE</option>
                <option value="super">SUPER</option>
                <option value="mega">MEGA</option>
              </select>
            </label>
            <label>Bet per slot
              <input type="number" class="form-control form-control-sm" data-rush="bet-amount" value="1" min="0.01" step="0.01">
            </label>
            <small>Çevredeki slotlara tıklayarak bahis seç.</small>
          </div>
          <div class="stage-stat"><span>Selected Slots</span><b data-rush="slots">0</b></div>
          <div class="stage-stat"><span>Round Mode</span><b data-rush="round-mode">-</b></div>
          <div class="stage-stat"><span>Move</span><b data-rush="move">-</b></div>
          <div class="stage-stat"><span>Board Clear</span><b data-rush="clear">NO</b></div>
          <div class="stage-stat"><span>Win Capped</span><b data-rush="capped">NO</b></div>
          <div class="stage-stat"><span>Total Win</span><b data-rush="win">0.00</b></div>
          <div class="stage-notes"></div>
        </div>
      </div>`;

    const q = <E extends HTMLElement>(name: string) => root.querySelector<E>(`[data-rush="${name}"]`)!;
    this.els = {
      root,
      board: q("board"),
      fxLayer: q("fx"),
      mode: q("mode"),
      betAmount: q("bet-amount"),
      hudSlots: q("slots"),
      hudMode: q("round-mode"),
      hudMove: q("move"),
      hudClear: q("clear"),
      hudCapped: q("capped"),
      hudWin: q("win"),
    };

    this.els.betAmount.addEventListener("change", () => {
      this.slotBetAmount = Math.max(0.01, Number(this.ui.betAmount.value) || 1);
    });

    const edge = (name: string) => root.querySelector<HTMLElement>(`[data-edge="${name}"]`)!;
    this.appendSlots(edge("top"), [0, 1, 2, 3]);
    this.appendSlots(edge("right"), [4, 5, 6, 7]);
    this.appendSlots(edge("bottom"), [11, 10, 9, 8]);
    this.appendSlots(edge("left"), [15, 14, 13, 12]);
    this.board = Array(16).fill(null);
    this.renderBoard();
    this.renderSlotSelections();
  }

  getSpinInput(): Record<string, unknown> {
    const ctx = gameContext.current;
    const betLevels = ctx?.betLevels ?? [1];
    const levelIndex = Number(
      (document.getElementById("betIndex") as HTMLInputElement | null)?.value ??
        ctx?.betLevelIndex ??
        0,
    );
    const count = Math.max(1, Math.round(this.slotBetAmount));
    const level = betLevels[levelIndex] ?? betLevels[0];
    const unit = typeof level === "number" ? level : 1;
    const amount = Math.round((count * unit + Number.EPSILON) * 100) / 100;
    const betLevelIndexes = [{ index: String(levelIndex), count }];
    return {
      mode: this.els?.mode.value ?? "base",
      bets: [...this.selectedSlots]
        .sort((a, b) => a - b)
        .map((slotId) => ({ index: slotId, amount, betLevelIndexes })),
    };
  }

  protected isPlayable(round: RushRound): boolean {
    return Array.isArray(round?.grid) && Array.isArray(round?.ws);
  }

  protected onReset(history: Partial<RushRound>): void {
    if (!history) return;
    const ws = normalizeWs(history.ws);
    this.clearRoundSlotState();
    this.renderMultipliers(history.multipliers ?? [], false);
    this.board = decodeGrid(clone(history.grid ?? []));
    for (const move of ws) this.applyWsMove(move);
    this.renderBoard();
    this.renderBoosts(resolveBoosts(history.multipliers));
    this.setHud(history as RushRound, `${ws.length}/${ws.length}`);
    stageBus.setStatus("idle", "last round");
  }

  protected async onPlayRound(round: RushRound): Promise<void> {
    const ws = normalizeWs(round.ws);

    this.clearRoundSlotState();
    this.renderMultipliers([], false);
    this.board = decodeGrid(clone(round.grid));
    this.renderBoard();
    this.renderSlotSelections();
    this.setHud(round, `0/${ws.length}`, false);
    stageBus.setStatus("busy", "multipliers");

    this.renderMultipliers(round.multipliers ?? []);
    this.renderBoosts(resolveBoosts(round.multipliers));
    await sleep(T.multiplier);

    for (let index = 0; index < ws.length; index += 1) {
      await this.animateWsMove(ws[index]);
      this.setHud(round, `${index + 1}/${ws.length}`, false);
      stageBus.setStatus("busy", `move ${index + 1}/${ws.length}`);
      await sleep(40);
    }

    this.setHud(round, `${ws.length}/${ws.length}`);
    const capped = round.isCapped ? " (CAPPED)" : "";
    const clear = round.clearBonus ? ` · clear +${money(round.clearBonusAmount ?? 0)}` : "";
    stageBus.note(
      `round OK · ${countExits(round)} exits · total ${money(round.totalWin ?? 0)}${capped}${clear}`,
      (round.totalWin ?? 0) > 0 ? "ok" : "",
    );
    stageBus.setStatus("ok", "round complete");
  }

  // ------------------------------------------------------------------ slotlar
  private createSlot(slot: number): HTMLButtonElement {
    const odds = CORNER_SLOTS.has(slot) ? 3 : 4;
    const element = el("button", "rush-slot");
    element.type = "button";
    element.dataset.slot = String(slot);
    element.innerHTML = `
      <span>${slot}</span>
      <small class="rush-slot-odds">×${odds}</small>
      <b data-boost></b>`;
    element.addEventListener("click", () => {
      if (!this.selectedSlots.has(slot)) this.selectedSlots.add(slot);
      else if (this.selectedSlots.size > 1) this.selectedSlots.delete(slot);
      this.renderSlotSelections();
    });
    return element;
  }

  private appendSlots(container: HTMLElement, slots: number[]): void {
    for (const slot of slots) container.appendChild(this.createSlot(slot));
  }

  private slotElements(): HTMLElement[] {
    return Array.from(this.ui.root.querySelectorAll<HTMLElement>(".rush-slot"));
  }

  private renderSlotSelections(): void {
    for (const slot of this.slotElements()) {
      slot.classList.toggle("is-selected", this.selectedSlots.has(Number(slot.dataset.slot)));
    }
    this.ui.hudSlots.textContent = [...this.selectedSlots].sort((a, b) => a - b).join(", ");
  }

  private renderBoosts(boosts: number[]): void {
    for (const slot of this.slotElements()) {
      const boost = boosts?.[Number(slot.dataset.slot)] ?? 1;
      slot.querySelector("[data-boost]")!.textContent = boost > 1 ? `×${boost}` : "";
      slot.classList.toggle("is-boosted", boost > 1);
    }
  }

  private clearRoundSlotState(): void {
    for (const slot of this.slotElements()) {
      slot.classList.remove("is-exit", "is-win", "is-boosted");
      slot.querySelector("[data-boost]")!.textContent = "";
    }
  }

  private renderMultipliers(multipliers: Multiplier[] = [], logNotes = true): void {
    const officers = Array.from(this.ui.root.querySelectorAll<HTMLElement>(".rush-officer"));
    for (const officer of officers) {
      officer.classList.remove("did-fire");
      officer.innerHTML = "<span>P</span>";
    }

    const firedCops = new Set<number>();
    for (const [copIndex, slotIndex, value] of multipliers) {
      firedCops.add(copIndex);
      if (logNotes) {
        stageBus.note(`cop ${copIndex} (${COP_LABELS[copIndex]}) → slot ${slotIndex} ×${value}`, "warn");
      }
    }

    for (const officer of officers) {
      if (firedCops.has(Number(officer.dataset.officer))) {
        officer.getBoundingClientRect();
        officer.classList.add("did-fire");
      }
    }
  }

  // ------------------------------------------------------------------ tahta
  private renderBoard(): void {
    clear(this.ui.board);
    for (let index = 0; index < 16; index += 1) {
      const car = this.board[index];
      const cell = el("div", "rush-cell");
      cell.dataset.cell = String(index);
      if (!car) {
        cell.classList.add("is-empty");
      } else {
        cell.classList.add(`car-${car.carType}`);
        cell.innerHTML = `
          <span class="rush-arrow">${ARROWS[car.arrow] ?? "?"}</span>
          <small>${CAR_LABELS[car.carType] ?? car.carType}</small>`;
      }
      this.ui.board.appendChild(cell);
    }
  }

  private cellElement(index: number): HTMLElement | null {
    return this.ui.board.querySelector<HTMLElement>(`[data-cell="${index}"]`);
  }

  private getCellCenter(index: number): Point | null {
    const cell = this.cellElement(index);
    if (!cell) return null;
    const layerRect = this.ui.fxLayer.getBoundingClientRect();
    const cellRect = cell.getBoundingClientRect();
    return {
      x: cellRect.left - layerRect.left + cellRect.width / 2,
      y: cellRect.top - layerRect.top + cellRect.height / 2,
    };
  }

  private exitPointAfterCell(index: number, direction: number): Point | null {
    const center = this.getCellCenter(index);
    if (!center) return null;
    const offset = 72;
    if (direction === 0) return { x: center.x, y: center.y - offset };
    if (direction === 1) return { x: center.x + offset, y: center.y };
    if (direction === 2) return { x: center.x, y: center.y + offset };
    return { x: center.x - offset, y: center.y };
  }

  private clearPathHighlights(): void {
    for (const cell of Array.from(this.ui.board.querySelectorAll(".rush-cell.is-path"))) {
      cell.classList.remove("is-path");
    }
  }

  private setPathHighlights(path: number[], activeIndex: number): void {
    this.clearPathHighlights();
    for (let index = 1; index < path.length; index += 1) {
      const cell = this.cellElement(path[index]);
      cell?.classList.add("is-path");
      cell?.classList.toggle("is-path-active", index === activeIndex);
    }
  }

  private setHud(round: RushRound, moveText: string, showResult = true): void {
    const ui = this.ui;
    const isGridCleared = countExits(round) === 16;
    ui.hudMode.textContent = round.mode ?? "-";
    ui.hudMove.textContent = moveText;
    ui.hudWin.textContent = money(showResult ? (round.totalWin ?? 0) : 0);
    ui.hudClear.textContent =
      showResult && isGridCleared
        ? `YES${round.clearBonus ? ` (+${money(round.clearBonusAmount ?? 0)})` : ""}`
        : "NO";
    ui.hudCapped.textContent = showResult && round.isCapped ? "YES" : "NO";
    ui.hudWin.title =
      showResult && round.winEventType && round.winEventType !== "none" ? round.winEventType : "";
  }

  // ------------------------------------------------------------------ hareketler
  private applyWsMove([fromCell, to, direction, winAmount]: WsMove): void {
    const car = this.board[fromCell];
    this.board[fromCell] = null;

    if (to === -1) {
      const slotId = cellExitSlotId(fromCell, direction);
      const slot = this.ui.root.querySelector(`[data-slot="${slotId}"]`);
      slot?.classList.add("is-exit");
      if (winAmount > 0) {
        slot?.classList.add("is-win");
        stageBus.note(`cell ${fromCell} → slot ${slotId} · win ${money(winAmount)}`, "ok");
      }
      return;
    }
    if (car) this.board[to] = car;
  }

  private assertMovePathClear(from: number, to: number, direction: number) {
    const path = buildMovePath(from, to, direction);
    for (const cellIndex of path.slice(1)) {
      if (this.board[cellIndex] !== null) return { ok: false, blockedAt: cellIndex };
    }
    return { ok: true, blockedAt: -1 };
  }

  private moveToken(token: HTMLElement, point: Point, durationMs: number): Promise<void> {
    return new Promise((resolve) => {
      token.style.transition = `left ${durationMs}ms linear, top ${durationMs}ms linear`;
      token.style.left = `${point.x}px`;
      token.style.top = `${point.y}px`;
      window.setTimeout(resolve, durationMs + 16);
    });
  }

  private createCarToken(car: Car, direction: number): HTMLElement {
    const token = el("div", `rush-car-token car-${car.carType}`);
    token.innerHTML = `
      <span class="rush-arrow">${ARROWS[direction] ?? ARROWS[car.arrow] ?? "?"}</span>
      <small>${CAR_LABELS[car.carType] ?? car.carType}</small>`;
    return token;
  }

  private async animateWsMove(move: WsMove): Promise<void> {
    const [fromCell, to, direction] = move;
    const car = this.board[fromCell];
    if (!car) {
      this.applyWsMove(move);
      this.renderBoard();
      return;
    }

    const pathCheck = this.assertMovePathClear(fromCell, to, direction);
    if (!pathCheck.ok) {
      stageBus.note(
        `cell ${fromCell}: path blocked at ${pathCheck.blockedAt} (logic bug or stale ws)`,
        "err",
      );
      this.applyWsMove(move);
      this.renderBoard();
      return;
    }

    const path = buildMovePath(fromCell, to, direction);
    const lastCell = path[path.length - 1] ?? fromCell;
    this.board[fromCell] = null;
    this.renderBoard();

    const start = this.getCellCenter(fromCell);
    if (!start) {
      this.applyWsMove(move);
      this.renderBoard();
      return;
    }

    const token = this.createCarToken(car, direction);
    token.style.left = `${start.x}px`;
    token.style.top = `${start.y}px`;
    this.ui.fxLayer.appendChild(token);

    const segmentCount = Math.max(1, path.length - 1 + (to === -1 ? 1 : 0));
    const segmentMs = Math.max(70, Math.floor(T.move / segmentCount));

    stageBus.note(`${fromCell} → ${to === -1 ? "exit" : to} · path [${path.join("→")}]`, "");

    for (let step = 1; step < path.length; step += 1) {
      this.setPathHighlights(path, step);
      const point = this.getCellCenter(path[step]);
      if (point) await this.moveToken(token, point, segmentMs);
    }

    if (to === -1) {
      const exitPoint = this.exitPointAfterCell(lastCell, direction);
      if (exitPoint) await this.moveToken(token, exitPoint, segmentMs);
      token.classList.add("is-exiting");
      await sleep(80);
    }

    this.clearPathHighlights();
    token.remove();

    if (to === -1) {
      this.applyWsMove(move);
    } else {
      if (this.board[to] !== null) {
        stageBus.note(`cell ${fromCell}: cell ${to} occupied after move`, "err");
      }
      this.board[to] = car;
    }
    this.renderBoard();
  }
}

registerStage("rush-hour", new RushHourStage());
