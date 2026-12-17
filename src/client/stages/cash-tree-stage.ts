/** Cash Tree: sunucu otoriteli görselleştirici (outcomes[] protokolü). */
import { registerStage } from "./registry.js";
import { GridStage, LINE_SKIN } from "./grid-stage.js";
import { stat, type StageSkin } from "./hud-stage.js";
import { stageBus } from "../stage-bus.js";
import { colorForId, money, roundMoney, sleep, toNumber, wait } from "../stage-kit.js";

interface Outcome {
  type?: string; // "base" | "free_spin" | "coin_feature"
  reels?: unknown;
  win?: unknown;
  poolId?: unknown;
  spinIndex?: unknown;
  trigger?: { reel?: unknown; row?: unknown } | null;
  lineWins?: { positions?: unknown[]; lineIndex?: unknown; symbolId?: unknown; payout?: unknown }[];
  scatterWin?: unknown;
  scatterCount?: unknown;
  scatterPositions?: { reel?: unknown; row?: unknown }[];
  wildReels?: { reel?: unknown; expanded?: boolean; multiplier?: unknown }[];
}

interface CupState {
  cupBefore?: boolean;
  cupFilled?: boolean;
}

interface Session {
  spinsPlayed?: unknown;
  buyTier?: unknown;
  stripVariantId?: unknown;
  accumulatedWin?: unknown;
  wildCount?: unknown;
}

interface CashTreeRound {
  outcomes: Outcome[];
  reels?: unknown;
  totalWin?: unknown;
  winEventType?: string;
  clientAction?: string;
  nextAction?: string;
  capped?: boolean;
  coinBowlState?: CupState;
  freeSpinSession?: Session;
}

type CashTreeHistory = Partial<CashTreeRound> | null | undefined;

interface HighlightStep {
  kind: "line" | "scatter" | "wild";
  label: string;
  cells: number[][]; // [reel, row]
}

const SKIN: StageSkin = { ...LINE_SKIN, stage: "stage stage-line stage-cash-tree" };

const SYMBOL_LABELS: Record<number, string> = {
  0: "L1", 1: "L2", 2: "L3", 3: "L4", 4: "M1", 5: "H1",
  6: "H2", 7: "7", 8: "WLD", 9: "COIN", 10: "BELL",
};

const T = { step: 700, pause: 400 };
const LOOP_MS = 900;

const isCashTreeRound = (round: unknown): round is CashTreeRound =>
  Array.isArray((round as CashTreeRound | null)?.outcomes);

/** Sunucu tahtası reel-öncelikli: reels[col][row]. Satır-öncelikli (3x5) gelirse çevirir. */
function normalizeReels(raw: unknown): number[][] {
  if (!Array.isArray(raw) || raw.length === 0) return [];

  const first = raw[0];
  if (!Array.isArray(first)) return [];

  if (raw.length === 3 && first.length === 5) {
    return first.map((_, col) => raw.map((row) => toNumber(row[col])));
  }

  return raw.map((col) => (Array.isArray(col) ? col.map((id) => toNumber(id)) : []));
}

function primaryReelsFromRound(round: Partial<CashTreeRound>): number[][] {
  if (!isCashTreeRound(round)) return normalizeReels(round?.reels);

  for (let i = round.outcomes.length - 1; i >= 0; i -= 1) {
    const board = round.outcomes[i]?.reels;
    if (Array.isArray(board) && board.length > 0) return normalizeReels(board);
  }
  return [];
}

function cupText(state?: CupState): string {
  if (!state) return "-";
  return state.cupFilled ? "filled" : "empty";
}

function sessionText(session?: Session): string {
  if (!session) return "-";
  const played = toNumber(session.spinsPlayed);
  return `${played}/5 | tier ${session.buyTier ?? "-"} | var ${session.stripVariantId ?? "-"} | acc ${money(session.accumulatedWin)}`;
}

class CashTreeStage extends GridStage<unknown, CashTreeHistory> {
  protected readonly skin = SKIN;
  protected override readonly highlightClasses = ["is-win", "is-dim", "is-trigger", "is-wild-col"];

  private reels: number[][] = [];
  private highlightSteps: HighlightStep[] = [];
  private loop: { cancelled: boolean } | null = null;

  readonly isCashTreeRound = isCashTreeRound;

  protected hudTemplate(): string {
    return (
      stat("Total Win", "win", "0.00") +
      stat("Event", "event") +
      stat("Cup", "cup") +
      stat("Buy FS session", "session") +
      stat("Flow", "action")
    );
  }

  protected override beforeMount(): void {
    this.stopLoop();
  }

  override mount(root: HTMLElement): void {
    super.mount(root);
    this.reels = [];
    this.renderBoard();
  }

  protected isPlayable(round: unknown): boolean {
    return Boolean(round);
  }

  protected onReset(history: CashTreeHistory): void {
    this.stopLoop();
    if (!this.isMounted) return;

    if (!history) {
      this.reels = [];
      this.renderBoard();
      this.setHud({ win: 0, event: "-", cup: "-", session: "-", action: "-" });
      return;
    }

    this.reels = primaryReelsFromRound(history);
    this.renderBoard();

    this.setHud({
      win: money(history.totalWin),
      event: history.winEventType || "-",
      cup: cupText(history.coinBowlState),
      session: sessionText(history.freeSpinSession),
      action: history.nextAction ? `next: ${history.nextAction}` : "-",
    });

    const lastOutcome = history.outcomes?.[history.outcomes.length - 1];
    this.highlightSteps = this.buildHighlightSteps(lastOutcome);
    if (this.highlightSteps.length) this.startLoop(this.highlightSteps);
    stageBus.setStatus("idle", this.reels.length ? "history" : "no grid in history");
  }

  protected async onPlayRound(round: unknown): Promise<void> {
    if (typeof round !== "object" || round === null) {
      stageBus.note("empty round", "err");
      return;
    }
    if (!isCashTreeRound(round)) {
      stageBus.note("missing outcomes[] — paste full GS data object", "err");
      return;
    }

    this.stopLoop();
    stageBus.setStatus("busy", "cash tree");

    const cup = round.coinBowlState;
    this.setHud({
      win: 0,
      event: round.winEventType || "-",
      cup: cup ? `${cup.cupBefore ? "filled" : "empty"} → ${cupText(cup)}` : "-",
      session: sessionText(round.freeSpinSession),
      action: `${round.clientAction ?? "-"} → ${round.nextAction ?? "-"}`,
    });

    await sleep(T.pause);

    if (round.clientAction === "buyFeature" && round.outcomes.length === 0) {
      this.reels = [];
      this.renderBoard();
      const session = round.freeSpinSession;
      stageBus.note(
        `buy feature ${session?.buyTier ?? "?"} — ${session?.wildCount ?? "?"} wild cols`,
        "warn",
      );
      this.setHud({ win: money(round.totalWin) });
      stageBus.setStatus("ok", "next: freeSpin");
      return;
    }

    let running = 0;
    this.highlightSteps = [];
    for (const outcome of round.outcomes) {
      const steps = await this.replayOutcome(outcome);
      if (steps.length) this.highlightSteps = steps;
      running = roundMoney(running + toNumber(outcome.win));
      this.setHud({ win: running });
    }

    if (this.highlightSteps.length === 0 && round.outcomes[0]) {
      this.highlightSteps = this.buildHighlightSteps(round.outcomes[round.outcomes.length - 1]);
    }

    const total = roundMoney(round.totalWin);
    this.setHud({
      win: total,
      cup: cup ? cupText(cup) : "-",
      session: sessionText(round.freeSpinSession),
      event: round.winEventType || "-",
    });

    stageBus.note(
      `round OK · totalWin ${money(total)}${round.capped ? " (capped)" : ""} · next ${round.nextAction}`,
      "ok",
    );
    stageBus.setStatus("ok", this.highlightSteps.length ? "wins looping" : "idle");
    this.startLoop(this.highlightSteps);
  }

  private async replayOutcome(outcome: Outcome): Promise<HighlightStep[]> {
    this.reels = normalizeReels(outcome.reels);
    this.renderBoard();
    if (outcome.type === "coin_feature" && outcome.trigger) {
      this.cellEl(toNumber(outcome.trigger.reel), toNumber(outcome.trigger.row))?.classList.add("is-trigger");
    }

    const typeLabel =
      outcome.type === "coin_feature"
        ? `coin feature (pool ${outcome.poolId})`
        : outcome.type === "free_spin"
          ? `free spin #${toNumber(outcome.spinIndex)}`
          : "base";

    stageBus.note(`${typeLabel} · screen win ${money(outcome.win)}`, "ok");

    const steps = this.buildHighlightSteps(outcome);
    for (const step of steps) {
      this.applyHighlightStep(step, true);
      stageBus.note(step.label, step.kind === "scatter" ? "warn" : "ok");
      await sleep(T.step);
      await sleep(T.pause);
    }
    return steps;
  }

  private renderBoard(): void {
    if (!this.isMounted) return;

    const cols = this.reels.length;
    const rows = cols ? this.reels[0].length : 0;
    if (!cols || !rows) {
      this.board.innerHTML =
        '<div class="stage-note">no reels yet (buy feature or waiting for spin)</div>';
      return;
    }

    this.board.style.display = "grid";
    this.renderGrid(this.reels, (id, cell) => {
      cell.style.setProperty("--sym", colorForId(id));
      if (id === 8) cell.classList.add("ct-wild");
      if (id === 9) cell.classList.add("ct-coin");
      if (id === 10) cell.classList.add("ct-bell");
      this.setSymbol(cell, id, SYMBOL_LABELS[id] ?? "");
    });
  }

  private setHud(patch: { win?: unknown; event?: string; cup?: string; session?: string; action?: string }): void {
    this.setText({
      win: patch.win === undefined ? undefined : money(patch.win),
      event: patch.event,
      cup: patch.cup,
      session: patch.session,
      action: patch.action,
    });
  }

  private buildHighlightSteps(outcome?: Outcome): HighlightStep[] {
    const steps: HighlightStep[] = [];
    if (!outcome) return steps;

    for (const w of outcome.lineWins || []) {
      if (!Array.isArray(w.positions) || w.positions.length === 0) continue;
      steps.push({
        kind: "line",
        label: `line ${toNumber(w.lineIndex) + 1} · sym ${w.symbolId} · +${money(w.payout)}`,
        cells: w.positions.map((row, reel) => [reel, toNumber(row)]),
      });
    }

    if (toNumber(outcome.scatterWin) > 0 && Array.isArray(outcome.scatterPositions)) {
      steps.push({
        kind: "scatter",
        label: `scatter x${toNumber(outcome.scatterCount)} · +${money(outcome.scatterWin)}`,
        cells: outcome.scatterPositions.map((p) => [toNumber(p.reel), toNumber(p.row)]),
      });
    }

    const rows = this.reels.length ? this.reels[0].length : 0;
    for (const wr of outcome.wildReels || []) {
      if (!wr.expanded) continue;
      const reel = toNumber(wr.reel);
      steps.push({
        kind: "wild",
        label: `wild reel ${reel + 1} x${toNumber(wr.multiplier)}`,
        cells: Array.from({ length: rows }, (_, row) => [reel, row]),
      });
    }

    return steps;
  }

  private applyHighlightStep(step: HighlightStep, withPop: boolean): void {
    this.clearHighlights();
    this.dimAll();
    this.markWin(step.cells, step.kind === "wild" ? "is-wild-col" : "is-win");
    if (withPop && step.cells[0]) this.addPop(this.cellEl(step.cells[0][0], step.cells[0][1]), step.label);
  }

  private stopLoop(): void {
    if (this.loop) this.loop.cancelled = true;
    this.loop = null;
    this.clearHighlights();
  }

  private startLoop(steps: HighlightStep[]): void {
    if (!steps.length) return;
    const token = { cancelled: false };
    this.loop = token;

    void (async () => {
      let i = 0;
      while (!token.cancelled) {
        if (!this.isMounted || !this.board.isConnected) break;
        this.applyHighlightStep(steps[i % steps.length], true);
        i += 1;
        await wait(LOOP_MS);
      }
    })();
  }
}

registerStage("cash-tree", new CashTreeStage());
