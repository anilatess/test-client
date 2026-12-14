import { stageBus } from "../stage-bus.js";

/** Stage iskeleti: sıraya alma ve hata yakalama burada, oyuna özel kısımlar alt sınıfta. */
export abstract class BaseStage<TRound = unknown, THistory = unknown> {
  private queue: Promise<void> = Promise.resolve();

  abstract mount(root: HTMLElement): void;
  protected abstract isPlayable(round: TRound): boolean;
  protected abstract onReset(history: THistory): void | Promise<void>;
  protected abstract onPlayRound(round: TRound): Promise<void>;

  reset(history: THistory): void {
    this.enqueue(() => this.onReset(history));
  }

  playRound(round: TRound): void {
    if (!this.isPlayable(round)) return;
    this.enqueue(() => this.onPlayRound(round));
  }

  private enqueue(task: () => void | Promise<void>): void {
    this.queue = this.queue.then(task).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      stageBus.note(`replay hatasi: ${message}`, "err");
      stageBus.setStatus("fail", "replay error");
    });
  }
}