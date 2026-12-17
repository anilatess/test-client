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

interface FreeSpin {
  totalRounds?: number;
  playedRounds?: number;
  featureWin?: number;
}

interface TripleDragonRound {
  reels: number[][];
  totalWin?: number;
  winEventType?: string;
  winSituations?: GridWin[];
  nextAction?: string;
  freeSpin?: FreeSpin;
  progress?: Progress;
  boosters?: { reelBoost?: unknown; coinBoost?: CoinBoost | null; jackpot?: unknown };
}

const SYMBOLS: Record<number, SymbolMeta> = {
  0: { label: "TEN", color: "#facc15" },
  1: { label: "JACK", color: "#7dd3fc" },
  2: { label: "QUEEN", color: "#86efac" },
  3: { label: "KING", color: "#ef4444" },
  4: { label: "ACE", color: "#a855f7" },
  5: { label: "TDCS1", color: "#f7d774" },
  6: { label: "TDCS2", color: "#2563eb" },
  7: { label: "TDCS3", color: "#16a34a" },
  8: { label: "TDCS4", color: "#7f1d1d" },
  9: { label: "TDCS5", color: "#581c87" },
  10: { label: "WILD", color: "#f59e0b" },
  11: { label: "REEL-BOOST", color: "#dbeafe", accent: "#2563eb" },
  12: { label: "COIN-BOOST", color: "#22c55e", accent: "#fde047" },
  13: { label: "JACKPOT-BOOST", color: "#dc2626", accent: "#fbbf24" },
  14: { label: "CHEST", color: "#b91c1c" },
  15: { label: "GOLDEN EGG", color: "#b45309" },
  16: { label: "HORN", color: "#92400e" },
  17: { label: "OPEN GOLDEN EGG", color: "#78350f" },
  18: { label: "OPEN CHEST", color: "#991b1b" },
};

function fsText(round: TripleDragonRound): string {
  const fs = round.freeSpin;
  if (!fs) return "base";
  const remaining = Math.max(0, (fs.totalRounds ?? 0) - (fs.playedRounds ?? 0));
  return `FS ${remaining}/${fs.totalRounds} | feature ${money(fs.featureWin || 0)}`;
}

function progressText(progress?: Progress): string {
  const coin = progress?.coinBoostProgress?.current ?? 0;
  const reel = progress?.reelBoostProgress?.current ?? 0;
  const jackpot = progress?.jackpotProgress?.current ?? 0;
  return `COIN_BOOST: ${coin} | REEL_BOOST: ${reel} | JACKPOT_BOOST: ${jackpot}`;
}

function protocolSummary(round: TripleDragonRound): string {
  const boosters = round.boosters || {};
  const active = [
    boosters.reelBoost ? "reel" : null,
    boosters.coinBoost ? "coin" : null,
    boosters.jackpot ? "jackpot" : null,
  ].filter(Boolean);
  return `TD OK | win ${money(round.totalWin || 0)} | boosters ${active.join("+") || "-"} | ${fsText(round)}`;
}

function coinBoostSummary(round: TripleDragonRound): string[] {
  const coinBoost = round.boosters?.coinBoost;
  if (!coinBoost) return [];

  const messages: string[] = [];
  const winAmount = (coinBoost.beforeAmount || 0) + (coinBoost.addedAmount || 0);
  for (const [col, row] of coinBoost.winAmountPositions || []) {
    messages.push(`GOLDEN EGG awards ${money(winAmount)} reel-position [${col},${row}]`);
  }
  for (const [col, row, amount] of coinBoost.coins || []) {
    messages.push(`HORN awards 1 free-spin and adds ${money(amount)} reel-position [${col},${row}]`);
  }
  return messages;
}

class TripleDragonStage extends GridStage<TripleDragonRound, TripleDragonRound> {
  protected readonly skin = LINE_SKIN;

  protected hudTemplate(): string {
    return (
      stat("Total Win", "win", "0.00") +
      stat("Event", "event") +
      stat("Free Spins", "fs") +
      stat("Progress", "progress", "{}", "code") +
      stat("Boosters", "boosters", "{}", "code")
    );
  }

  protected isPlayable(round: TripleDragonRound): boolean {
    return Array.isArray(round?.reels);
  }

  protected onReset(history: TripleDragonRound): void {
    if (!this.isMounted || !Array.isArray(history?.reels)) return;
    this.renderBoard(history);
    stageBus.setStatus("idle", "triple dragon idle");
    stageBus.note("triple dragon init reels yuklendi", "ok");
  }

  protected async onPlayRound(round: TripleDragonRound): Promise<void> {
    this.renderBoard(round);
    this.setHud(round);
    stageBus.setStatus("busy", "triple dragon response");
    await sleep(this.timing.reveal);

    const wins = Array.isArray(round.winSituations) ? round.winSituations : [];
    await this.playLineWins(wins);

    this.highlightCoinBoost(round);
    for (const message of coinBoostSummary(round)) stageBus.note(message, "warn");

    stageBus.note(protocolSummary(round), wins.length ? "ok" : "");
    stageBus.setStatus("ok", round.nextAction ? `next: ${round.nextAction}` : "ready");
  }

  private renderBoard(round: TripleDragonRound): void {
    this.renderGrid(clone(round.reels), (id, cell, col, row) => {
      const meta = symbolMeta(SYMBOLS, id);
      this.paintSymbol(cell, meta);
      this.setSymbol(cell, id, meta.label);
      if (isProgressCell(round.progress, col, row)) cell.classList.add("is-win");
    });
  }

  private setHud(round: TripleDragonRound): void {
    this.setText({
      win: money(round.totalWin || 0),
      event: round.winEventType || "-",
      fs: fsText(round),
      progress: progressText(round.progress),
      boosters: JSON.stringify(round.boosters || {}),
    });
  }

  private highlightCoinBoost(round: TripleDragonRound): void {
    const coinBoost = round.boosters?.coinBoost;
    if (!coinBoost) return;
    this.highlightCells([...(coinBoost.winAmountPositions || []), ...(coinBoost.coins || [])]);
  }
}

registerStage("triple-dragon", new TripleDragonStage());