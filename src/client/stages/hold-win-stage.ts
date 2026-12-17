/** Triple Spirits: sütun-öncelikli ızgara, grid[col][row]. */
import { registerStage } from "./registry.js";
import {
  GridStage,
  LINE_SKIN,
  isProgressCell,
  symbolMeta,
  type CoinBoost,
  type GridWin,
  type Progress,
  type SymbolMeta,
} from "./grid-stage.js";
import { stat } from "./hud-stage.js";
import { stageBus } from "../stage-bus.js";
import { clone, money, sleep } from "../stage-kit.js";

type TileTier = "grand" | "major" | "minor" | "mini";

interface Jackpot {
  winAmountPositions?: number[][];
  winningJackpots?: string[];
  values?: number[];
  mini?: number[][];
  minor?: number[][];
  major?: number[][];
  grand?: number[][];
}

interface Respin {
  holdReels?: number[][]; // [col, row, amount]
  totalRounds?: number;
  playedRounds?: number;
  featureWin?: number;
}

interface HoldWinRound {
  grid: number[][];
  totalWin?: number;
  winEventType?: string;
  winSituations?: GridWin[];
  nextAction?: string;
  progress?: Progress;
  respin?: Respin;
  boosters?: {
    reelBoost?: unknown;
    coinBoost?: CoinBoost | null;
    multiplier?: number[][] | null; // [col, row, çarpan]
    jackpot?: Jackpot | null;
  };
}

type FeatureCell = { kind: "coin"; amount: number } | { kind: "tile"; multiplier: number };

const SYMBOLS: Record<number, SymbolMeta> = {
  0: { label: "LOW01", color: "#eab308" },
  1: { label: "LOW02", color: "#84cc16" },
  2: { label: "LOW03", color: "#22c55e" },
  3: { label: "LOW04", color: "#14b8a6" },
  4: { label: "LOW05", color: "#06b6d4" },
  5: { label: "HIGH01", color: "#3b82f6" },
  6: { label: "HIGH02", color: "#6366f1" },
  7: { label: "HIGH03", color: "#8b5cf6" },
  8: { label: "HIGH04", color: "#a855f7" },
  9: { label: "HIGH05", color: "#d946ef" },
  10: { label: "WILD", color: "#f59e0b" },
  11: { label: "EXTENDED", color: "#a855f7", accent: "#e9d5ff" },
  12: { label: "MULTIPLIER", color: "#22c55e", accent: "#fde047" },
  13: { label: "JACKPOT", color: "#dc2626", accent: "#fbbf24" },
  14: { label: "COIN", color: "#fbbf24", accent: "#b45309" },
  15: { label: "CHEST", color: "#b91c1c" },
  16: { label: "MULT TILE", color: "#0ea5e9" },
  17: { label: "BLANK", color: "#334155" },
};

function livesText(round: HoldWinRound): string {
  const respin = round.respin;
  if (!respin) return "-";
  return `${respin.totalRounds} lives | played ${respin.playedRounds} | held ${respin.holdReels?.length ?? 0}`;
}

function featureText(round: HoldWinRound): string {
  if (!round.respin) return "base";
  return `feature win ${money(round.respin.featureWin || 0)} | ${livesText(round)}`;
}

function jackpotText(jackpot?: Jackpot | null): string {
  if (!jackpot || !Array.isArray(jackpot.values)) return "-";
  return `JP [G,Mj,mn,mi]: ${jackpot.values.join(", ")}`;
}

function progressText(progress?: Progress): string {
  const mult = progress?.multiplierProgress?.current ?? 0;
  const extended = progress?.reelBoostProgress?.current ?? 0;
  const jackpot = progress?.jackpotProgress?.current ?? 0;
  return `MULT cup: ${mult} | EXTENDED cup: ${extended} | JACKPOT cup: ${jackpot}`;
}

function protocolSummary(round: HoldWinRound): string {
  const boosters = round.boosters || {};
  const active = [
    boosters.reelBoost ? "extended" : null,
    boosters.multiplier !== null ? "multiplier" : null,
    boosters.jackpot !== null ? "jackpot" : null,
  ].filter(Boolean);
  return `Hold&Win OK | win ${money(round.totalWin || 0)} | modes ${active.join("+") || "-"} | ${featureText(round)}`;
}

/** Hücre üstünde ek bilgi gösterilecek koordinatlar: tutulan coin'ler ve çarpan karoları. */
function featureCellMap(round: HoldWinRound): Map<string, FeatureCell> {
  const map = new Map<string, FeatureCell>();
  for (const [col, row, amount] of round.respin?.holdReels || []) {
    map.set(`${col}-${row}`, { kind: "coin", amount });
  }
  for (const [col, row, multiplier] of round.boosters?.multiplier || []) {
    map.set(`${col}-${row}`, { kind: "tile", multiplier });
  }
  return map;
}

function cellLabel(symbolId: number, featureCell?: FeatureCell): string {
  if (featureCell?.kind === "coin" && featureCell.amount != null) {
    return `COIN ${money(featureCell.amount)}`;
  }
  if (featureCell?.kind === "tile" && featureCell.multiplier != null) {
    return `MULT ×${featureCell.multiplier}`;
  }
  return symbolMeta(SYMBOLS, symbolId).label;
}

function featureEventNotes(round: HoldWinRound): string[] {
  const messages: string[] = [];
  for (const [col, row, amount] of round.respin?.holdReels || []) {
    messages.push(`held coin [${col},${row}] ${money(amount ?? 0)}`);
  }
  for (const [col, row, mult] of round.boosters?.multiplier || []) {
    messages.push(`multiplier x${mult} at [${col},${row}]`);
  }

  const jackpot = round.boosters?.jackpot;
  if (jackpot) {
    for (const tier of jackpot.winningJackpots || []) messages.push(`jackpot tier hit: ${tier}`);
    for (const tier of ["grand", "major", "minor", "mini"] as TileTier[]) {
      for (const pos of jackpot[tier] || []) {
        messages.push(`chest ${tier} at [${pos[0]},${pos[1]}]`);
      }
    }
  }
  return messages;
}

class HoldWinStage extends GridStage<HoldWinRound, HoldWinRound> {
  protected readonly skin = LINE_SKIN;

  protected hudTemplate(): string {
    return (
      stat("Total Win", "win", "0.00") +
      stat("Event", "event") +
      stat("Feature", "feature") +
      stat("Lives", "lives") +
      stat("Jackpot", "jackpot") +
      stat("Cups", "progress", "{}", "code") +
      stat("Boosters", "boosters", "{}", "code")
    );
  }

  protected isPlayable(round: HoldWinRound): boolean {
    return Array.isArray(round?.grid);
  }

  protected onReset(history: HoldWinRound): void {
    if (!this.isMounted || !Array.isArray(history?.grid)) return;
    this.renderBoard(history);
    this.setHud(history);
    stageBus.setStatus("idle", "hold & win idle");
    stageBus.note("init history loaded (grid col-major)", "ok");
  }

  protected async onPlayRound(round: HoldWinRound): Promise<void> {
    this.renderBoard(round);
    this.setHud(round);
    stageBus.setStatus("busy", "hold & win");
    await sleep(this.timing.reveal);

    const wins = Array.isArray(round.winSituations) ? round.winSituations : [];
    await this.playLineWins(wins);

    this.highlightFeatureEvents(round);
    for (const message of featureEventNotes(round)) stageBus.note(message, "warn");

    stageBus.note(protocolSummary(round), wins.length ? "ok" : "");
    stageBus.setStatus("ok", round.nextAction ? `next: ${round.nextAction}` : "ready");
  }

  private renderBoard(round: HoldWinRound): void {
    const overlays = featureCellMap(round);

    this.renderGrid(clone(round.grid), (symbolId, cell, col, row) => {
      const featureCell = overlays.get(`${col}-${row}`);
      const meta = symbolMeta(SYMBOLS, symbolId);

      cell.dataset.col = String(col);
      cell.dataset.row = String(row);
      this.paintSymbol(cell, meta);
      if (featureCell?.kind === "coin") cell.classList.add("has-coin");
      if (featureCell?.kind === "tile") cell.classList.add("has-tile");
      this.setSymbol(cell, symbolId, cellLabel(symbolId, featureCell));
      if (isProgressCell(round.progress, col, row)) cell.classList.add("is-win");
    });
  }

  private setHud(round: HoldWinRound): void {
    this.setText({
      win: money(round.totalWin || 0),
      event: round.winEventType || "-",
      feature: featureText(round),
      lives: livesText(round),
      jackpot: jackpotText(round.boosters?.jackpot),
      progress: progressText(round.progress),
      boosters: JSON.stringify(round.boosters || {}),
    });
  }

  private highlightFeatureEvents(round: HoldWinRound): void {
    const coinBoost = round.boosters?.coinBoost;
    const jackpot = round.boosters?.jackpot;
    if (!coinBoost && !jackpot) return;

    this.highlightCells([
      ...(coinBoost?.winAmountPositions || []),
      ...(coinBoost?.coins || []),
      ...(jackpot?.winAmountPositions || []),
      ...(jackpot?.mini || []),
      ...(jackpot?.minor || []),
      ...(jackpot?.major || []),
      ...(jackpot?.grand || []),
    ]);
  }
}

registerStage("triple-spirits", new HoldWinStage());