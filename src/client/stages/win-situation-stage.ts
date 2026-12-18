import { GridStage, type GridWin } from "./grid-stage.js";
import { stageBus } from "../stage-bus.js";
import { sleep } from "../stage-kit.js";

export interface WinSituationRound {
  winSituations?: GridWin[];
  nextAction?: string;
}

/**
 * winSituations[] + feature olayları (booster, jackpot, coin...) taşıyan GS cevapları
 * için ortak oynatma akışı: tahtayı çiz, hattları sırayla oynat, feature'ları duyur.
 * Alt sınıf sadece çizimi, HUD'ı ve feature metinlerini yazar.
 */
export abstract class WinSituationStage<TRound extends WinSituationRound> extends GridStage<TRound, TRound> {
  /** Round oynarken rozette görünen yazı. */
  protected abstract readonly busyLabel: string;

  protected abstract renderBoard(round: TRound): void;
  protected abstract setHud(round: TRound): void;
  /** Hat animasyonundan sonra feature hücrelerini vurgular ve olay notlarını yazar. */
  protected abstract announceFeatures(round: TRound): void;
  protected abstract protocolNote(round: TRound): string;

  protected async onPlayRound(round: TRound): Promise<void> {
    this.renderBoard(round);
    this.setHud(round);
    stageBus.setStatus("busy", this.busyLabel);
    await sleep(this.timing.reveal);

    const wins = Array.isArray(round.winSituations) ? round.winSituations : [];
    await this.playLineWins(wins);

    this.announceFeatures(round);
    stageBus.note(this.protocolNote(round), wins.length ? "ok" : "");
    stageBus.setStatus("ok", round.nextAction ? `next: ${round.nextAction}` : "ready");
  }
}
