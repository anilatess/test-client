import { registerStage } from "./registry.js";
import { GridStage } from "./grid-stage.js";
import { stat, type StageSkin } from "./hud-stage.js";
import { SpinCheats } from "./spin-cheats.js";
import { stageBus } from "../stage-bus.js";
import { clone, colorForId, el, money, roundMoney, sleep } from "../stage-kit.js";

type CascadeGrid = (number | null)[][];

interface CascadeStep {
  reelsBefore?: CascadeGrid;
  reelsAfter?: CascadeGrid;
  explosions?: number[][]; // [col,row] kazanan hücreler
  wins?: { winAmount: number; positions?: unknown[]; symbolId: number }[];
  multipliers?: { position?: number[]; value: number }[];
}

interface CascadeRound {
  steps: CascadeStep[];
  totalWin?: number;
  winEventType?: string;
  isCapped?: boolean;
  scatters?: { winAmount?: number; count?: number }[];
  freeSpin?: {
    totalRounds?: number;
    playedRounds?: number;
    globalMultiplier?: number;
    extraRounds?: number;
  };
}

interface CascadeHistory {
  steps?: CascadeStep[];
}

const CASCADE_SKIN: StageSkin = {
  prefix: "casc",
  stage: "stage stage-cascade",
  layout: "stage-cascade-layout",
};

const SYMBOL_NAMES: Record<number, string> = {
  0: "SCA", 1: "SYM1", 2: "SYM2", 3: "SYM3", 4: "SYM4", 5: "SYM5",
  6: "SYM6", 7: "SYM7", 8: "SYM8", 9: "SYM9", 10: "SUSCA", 11: "MLTP",
};

const T = { explode: 520, settle: 340, pause: 260 };

function fsText(round: CascadeRound): string {
  const fs = round.freeSpin;
  if (!fs) return "-";
  const remaining = (fs.totalRounds ?? 0) - (fs.playedRounds ?? 0);
  let text = `${remaining}/${fs.totalRounds} kaldi | x${fs.globalMultiplier ?? 1}`;
  if ((fs.extraRounds ?? 0) > 0) text += ` | +${fs.extraRounds}`;
  return text;
}

/** "col-row" -> çarpan değeri */
function multiplierMap(multipliers: CascadeStep["multipliers"]): Record<string, number> {
  const map: Record<string, number> = {};
  for (const m of multipliers || []) {
    const [col, row] = m.position || [];
    if (col !== undefined) map[`${col}-${row}`] = m.value;
  }
  return map;
}

class CascadeStage extends GridStage<CascadeRound, CascadeHistory> {
  protected readonly skin = CASCADE_SKIN;
  protected override readonly cheats = new SpinCheats({
    forces: ["scatter"],
    stopPlaceholder: "5,12,3,8,0,14",
    stopUnit: "col",
  });

  protected hudTemplate(): string {
    return (
      this.cheats.template() +
      stat("Round Win", "win", "0.00") +
      stat("Step", "step") +
      stat("Event", "event") +
      stat("Free Spins", "fs")
    );
  }

  protected isPlayable(round: CascadeRound): boolean {
    return Array.isArray(round?.steps);
  }

  protected onReset(history: CascadeHistory): void {
    if (!this.isMounted || !history) return;
    const first = history.steps?.[0];
    const grid = first && (first.reelsAfter || first.reelsBefore);
    if (!Array.isArray(grid)) return;

    this.renderStepGrid(grid, []);
    stageBus.setStatus("idle", "idle reels");
    this.setHud({ win: 0, step: "-", event: "-", fs: "-" });
    stageBus.note("init grid yuklendi", "ok");
  }

  protected async onPlayRound(round: CascadeRound): Promise<void> {
    const steps = Array.isArray(round.steps) ? round.steps : [];
    stageBus.setStatus("busy", "cascading");

    // Round Win, sunucunun totalWin değeridir. İstemci hiçbir şeyi toplamaz,
    // sadece animasyonu oynatır ve GS'in döndürdüğünü yazar.
    const total = roundMoney(round.totalWin || 0);
    this.setHud({ win: total, step: `0/${steps.length}`, event: round.winEventType || "-", fs: fsText(round) });

    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i];
      this.setHud({ step: `${i + 1}/${steps.length}` });

      const before = step.reelsBefore || step.reelsAfter || [];
      this.renderStepGrid(clone(before), step.multipliers);

      const explosions = step.explosions || [];
      if (explosions.length) {
        for (const [col, row] of explosions) this.cellEl(col, row)?.classList.add("is-explode");

        for (const w of step.wins || []) {
          if (w.winAmount > 0) {
            stageBus.note(
              `step ${i}: sym ${w.symbolId} x${(w.positions || []).length} -> +${money(w.winAmount)}`,
              "ok",
            );
          }
        }
        await sleep(T.explode);
      }

      // Tumble sonrası görüntü (düşen semboller + yeni dolanlar).
      this.renderStepGrid(clone(step.reelsAfter || before), step.multipliers);
      await sleep(explosions.length ? T.settle : T.pause);
    }

    for (const sc of round.scatters || []) {
      if (sc && sc.winAmount) stageBus.note(`SCATTER x${sc.count} -> +${money(sc.winAmount)}`, "warn");
    }

    this.setHud({ win: total, fs: fsText(round) });
    stageBus.note(`round OK - totalWin ${money(total)}${round.isCapped ? " CAPPED" : ""}`, "ok");
    stageBus.setStatus("ok", "round OK");
  }

  private renderStepGrid(grid: CascadeGrid, multipliers: CascadeStep["multipliers"]): void {
    const mults = multiplierMap(multipliers);

    this.renderGrid(grid, (id, cell, col, row) => {
      if (id === null || id === undefined) {
        cell.classList.add("is-empty");
      } else {
        cell.style.setProperty("--sym", colorForId(id));
        this.setSymbol(cell, id, SYMBOL_NAMES[id]);
      }

      const mult = mults[`${col}-${row}`];
      if (mult) {
        const badge = el("div", "casc-mult");
        badge.textContent = `x${mult}`;
        cell.appendChild(badge);
      }
    });
  }

  private setHud(patch: { win?: unknown; step?: string; event?: string; fs?: string }): void {
    this.setText({
      win: patch.win === undefined ? undefined : money(patch.win),
      step: patch.step,
      event: patch.event,
      fs: patch.fs,
    });
  }
}

registerStage("cascade", new CascadeStage());