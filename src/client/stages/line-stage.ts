import { registerStage } from "./registry.js";
import { GridStage, LINE_SKIN, type GridWin } from "./grid-stage.js";
import { stat } from "./hud-stage.js";
import { SpinCheats } from "./spin-cheats.js";
import { stageBus } from "../stage-bus.js";
import { freeSpinText, type FreeSpinInfo } from "./free-spin.js";
import { clone, colorForId, money, roundMoney, sleep } from "../stage-kit.js";

interface Win extends Omit<GridWin, "positions"> {
  positions: number[] | number[][]; // payline: reel başına satır, scatter: [col,row] listesi
  temp?: { awardedFreespin?: number };
}

interface LineRound {
  reels: number[][];
  ws?: Win[];
  totalWin?: number;
  winEventType?: string;
  nextAction?: string;
  freeSpin?: FreeSpinInfo;
}

interface LineHistory {
  reels?: number[][];
}

const SYMBOL_NAMES: Record<number, string> = {
  8: "SCA", 9: "WLD", 10: "BNS", 7: "AN1", 6: "AN2", 5: "AN3",
  4: "AN4", 3: "ACE", 2: "KNG", 1: "QUE", 0: "JCK",
};

const T = { win: 900, pause: 500 };
// Döngü gerçek zamanla çalışır, anlık modda bile görünür kalsın.
const LOOP_MS = 850;

const isScatterWin = (win: Win): boolean => win.line === -1 || Array.isArray(win.positions?.[0]);

const fsText = (round: LineRound): string =>
  freeSpinText(round.freeSpin, (fs) => `feature ${money(fs.featureWin || 0)}`);

class LineStage extends GridStage<LineRound, LineHistory> {
  protected readonly skin = LINE_SKIN;
  protected override readonly cheats = new SpinCheats({
    forces: ["scatter", "bonus"],
    stopPlaceholder: "5,12,3",
    stopUnit: "reel",
  });

  protected hudTemplate(): string {
    return (
      this.cheats.template() +
      stat("Total Win", "win", "0.00") +
      stat("Event", "event") +
      stat("Free Spins", "fs")
    );
  }

  protected isPlayable(round: LineRound): boolean {
    return Array.isArray(round?.reels);
  }

  protected onReset(history: LineHistory): void {
    this.stopWinLoop();
    if (!this.isMounted || !Array.isArray(history?.reels)) return;
    this.renderReels(history.reels);
    stageBus.setStatus("idle", "idle reels");
    this.setHud({ win: 0, event: "-", fs: "-" });
    stageBus.note("init reels yuklendi", "ok");
  }

  protected async onPlayRound(round: LineRound): Promise<void> {
    this.stopWinLoop();
    this.renderReels(clone(round.reels || []));
    stageBus.setStatus("busy", "revealing");
    this.setHud({ win: 0, event: round.winEventType || "-", fs: fsText(round) });
    await sleep(T.pause);

    const ws = Array.isArray(round.ws) ? round.ws : [];
    let running = 0;

    for (const win of ws) {
      const scatter = isScatterWin(win);
      this.highlightWin(win, !scatter);
      if (scatter) {
        const fs = win.temp?.awardedFreespin;
        stageBus.note(
          `SCATTER sym ${win.symbol} -> +${money(win.payout)}${fs ? ` | +${fs} free spins` : ""}`,
          "warn",
        );
      } else {
        const count = (win.positions as number[]).length;
        stageBus.note(`line ${win.line}: sym ${win.symbol} x${count} -> +${money(win.payout)}`, "ok");
      }
      running += win.payout || 0;
      this.setHud({ win: running });
      await sleep(T.win);
      await sleep(T.pause);
    }

    const total = roundMoney(round.totalWin || 0);
    this.setHud({ win: total, fs: fsText(round) });
    stageBus.setStatus(ws.length ? "ok" : "idle", ws.length ? "wins looping" : "no win");
    stageBus.note(
      `round OK - totalWin ${money(total)}${round.nextAction ? ` | next: ${round.nextAction}` : ""}`,
      ws.length ? "ok" : "",
    );

    // Kazançlar, durum değişene kadar döngüyle görünür kalır.
    this.startWinLoop(ws, (win) => this.highlightWin(win, true), LOOP_MS);
  }

  private renderReels(reels: number[][]): void {
    this.renderGrid(reels, (id, cell) => {
      cell.style.setProperty("--sym", colorForId(id));
      this.setSymbol(cell, id, SYMBOL_NAMES[id]);
    });
  }

  private setHud(patch: { win?: unknown; event?: string; fs?: string }): void {
    this.setText({
      win: patch.win === undefined ? undefined : money(patch.win),
      event: patch.event,
      fs: patch.fs,
    });
  }

  /** Tek bir kazancı vurgular (istenirse üstünde küçük bir etiketle). */
  private highlightWin(win: Win, withPop: boolean): void {
    if (isScatterWin(win)) {
      this.highlightSymbol(win.symbol);
      return;
    }

    const rows = win.positions as number[];
    this.highlightLine(rows);

    if (withPop) this.addPop(this.cellEl(0, rows[0]), `line ${win.line} · +${money(win.payout)}`);
  }

  private highlightSymbol(symbol: number): void {
    this.clearHighlights();
    for (const cell of this.cells()) {
      const hit = Number(cell.dataset.symbol) === symbol;
      cell.classList.toggle("is-dim", !hit);
      cell.classList.toggle("is-win", hit);
    }
  }
}

registerStage("line", new LineStage());
