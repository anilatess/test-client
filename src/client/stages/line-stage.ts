import { GridStage, LINE_SKIN, stat, type GridWin } from "./grid-stage.js";
import { stageBus } from "../stage-bus.js";
import { clone, colorForId, el, money, roundMoney, sleep, wait } from "../stage-kit.js";

interface Win extends Omit<GridWin, "positions"> {
  positions: number[] | number[][]; // payline: reel başına satır, scatter: [col,row] listesi
  temp?: { awardedFreespin?: number };
}

interface FreeSpin {
  totalRounds?: number;
  playedRounds?: number;
  featureWin?: number;
  extraRounds?: number;
}

interface LineRound {
  reels: number[][];
  ws?: Win[];
  totalWin?: number;
  winEventType?: string;
  nextAction?: string;
  freeSpin?: FreeSpin;
}

interface LineHistory {
  reels?: number[][];
}

const SYMBOL_NAMES: Record<number, string> = {
  8: "SCA", 9: "WLD", 10: "BNS", 7: "AN1", 6: "AN2", 5: "AN3",
  4: "AN4", 3: "ACE", 2: "KNG", 1: "QUE", 0: "JCK",
};

const FORCES = ["scatter", "bonus"] as const;
const T = { win: 900, pause: 500 };
// Döngü gerçek zamanla çalışır, anlık modda bile görünür kalsın.
const LOOP_MS = 850;

const isScatterWin = (win: Win): boolean => win.line === -1 || Array.isArray(win.positions?.[0]);

function fsText(round: LineRound): string {
  const fs = round.freeSpin;
  if (!fs) return "-";
  const remaining = (fs.totalRounds ?? 0) - (fs.playedRounds ?? 0);
  let text = `${remaining}/${fs.totalRounds} kaldi | feature ${money(fs.featureWin || 0)}`;
  if ((fs.extraRounds ?? 0) > 0) text += ` | +${fs.extraRounds}`;
  return text;
}

class LineStage extends GridStage<LineRound, LineHistory> {
  protected readonly skin = LINE_SKIN;
  private loop: { cancelled: boolean } | null = null;

  protected hudTemplate(): string {
    return (
      this.cheatPanel({ forces: FORCES, stopPlaceholder: "5,12,3", stopUnit: "reel" }) +
      stat("Total Win", "win", "0.00") +
      stat("Event", "event") +
      stat("Free Spins", "fs")
    );
  }

  protected override beforeMount(): void {
    this.stopLoop();
  }

  getSpinInput(): Record<string, unknown> {
    return this.readCheats(FORCES);
  }

  protected isPlayable(round: LineRound): boolean {
    return Array.isArray(round?.reels);
  }

  protected onReset(history: LineHistory): void {
    this.stopLoop();
    if (!this.isMounted || !Array.isArray(history?.reels)) return;
    this.renderReels(history.reels);
    stageBus.setStatus("idle", "idle reels");
    this.setHud({ win: 0, event: "-", fs: "-" });
    stageBus.note("init reels yuklendi", "ok");
  }

  protected async onPlayRound(round: LineRound): Promise<void> {
    this.stopLoop();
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
    this.startLoop(ws);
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

  protected override clearHighlights(): void {
    super.clearHighlights();
    if (!this.isMounted) return;
    for (const pop of this.board.querySelectorAll(".line-win-pop")) pop.remove();
  }

  private stopLoop(): void {
    if (this.loop) this.loop.cancelled = true;
    this.loop = null;
    this.clearHighlights();
  }

  /** Tek bir kazancı vurgular (istenirse üstünde küçük bir etiketle). */
  private highlightWin(win: Win, withPop: boolean): void {
    if (isScatterWin(win)) {
      this.highlightSymbol(win.symbol);
      return;
    }

    const rows = win.positions as number[];
    this.highlightLine(rows);

    if (withPop) {
      const anchor = this.cellEl(0, rows[0]);
      if (anchor) {
        const pop = el("div", "line-win-pop");
        pop.textContent = `line ${win.line} · +${money(win.payout)}`;
        anchor.appendChild(pop);
      }
    }
  }

  private highlightSymbol(symbol: number): void {
    this.clearHighlights();
    for (const cell of this.cells()) {
      const hit = Number(cell.dataset.symbol) === symbol;
      cell.classList.toggle("is-dim", !hit);
      cell.classList.toggle("is-win", hit);
    }
  }

  /** stopLoop() çağrılana kadar tüm kazançları sırayla döndürür. */
  private startLoop(wins: Win[]): void {
    if (!wins.length) return;
    const token = { cancelled: false };
    this.loop = token;

    void (async () => {
      let i = 0;
      while (!token.cancelled) {
        // Tahta değiştiyse (başka stage mount edildiyse) otomatik dur.
        if (!this.isMounted || !this.board.isConnected) break;
        this.highlightWin(wins[i % wins.length], true);
        i += 1;
        await wait(LOOP_MS);
      }
    })();
  }
}

window.GameStages.line = new LineStage();