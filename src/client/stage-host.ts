import { $ } from "./dom.js";
import type { Logger } from "./logger.js";
import { stageBus } from "./stage-bus.js";
import { stageRegistry, type ResolvedStage, type Stage } from "./stages/registry.js";

/** Socket cevabını ({ data: { outcomes|reels } } zarfı) stage'in beklediği round'a açar. */
function normalizePlayRound(round: unknown): unknown {
  if (!round || typeof round !== "object") return round;
  const data = (round as { data?: unknown }).data;
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const d = data as { outcomes?: unknown; reels?: unknown };
    if (Array.isArray(d.outcomes) || Array.isArray(d.reels)) return data;
  }
  return round;
}

/** Aktif stage'i, son round'u ve Replay butonunu yönetir. */
export class StageHost {
  private activeStage: Stage | null = null;
  private lastRound: unknown = null;

  constructor(private readonly logger: Logger) {}

  get stage(): Stage | null {
    return this.activeStage;
  }

  private setReplayEnabled(on: boolean): void {
    const button = $<HTMLButtonElement>("btnReplay");
    if (button) button.disabled = !on;
  }

  disableReplay(): void {
    this.setReplayEnabled(false);
  }

  /** READY payload'ına göre stage'i seçip #stageMount'a kurar. */
  select(type: number | undefined, gameId: string | undefined): ResolvedStage {
    const resolved = stageRegistry.resolve(type, gameId);
    const { key, stage, label } = resolved;
    this.activeStage = stage;
    this.lastRound = null;
    this.setReplayEnabled(false);
    stageBus.setMechanic(label || (key ?? `type ${type}`));

    const mount = $("stageMount");
    if (stage && mount) {
      stage.mount(mount);
      stageBus.clearNotes();
    } else {
      if (mount) mount.innerHTML = "";
      stageBus.setStatus("idle", key ? "stage bulunamadi" : `desteklenmeyen tip: ${type}`);
      this.logger.log(`No stage registered for meta.type=${type}`, "log-err");
    }
    return resolved;
  }

  /** Socket bağlantısı olmadan, anahtarıyla stage kurar (manuel replay için). */
  mountByKey(key: string): Stage | null {
    const stage = stageRegistry.get(key);
    const mount = $("stageMount");
    if (!stage || !mount) {
      this.logger.log(`No stage registered for "${key}"`, "log-err");
      return null;
    }
    stage.mount(mount);
    this.activeStage = stage;
    stageBus.setMechanic(stageRegistry.info(key)?.label || key);
    stageBus.clearNotes();
    return stage;
  }

  play(round: unknown): void {
    if (!this.activeStage || !round) return;
    const payload = normalizePlayRound(round);
    this.lastRound = payload;
    this.setReplayEnabled(true);
    this.activeStage.playRound(payload);
  }

  replayLast(): void {
    if (this.lastRound) this.activeStage?.playRound(this.lastRound);
  }
}
