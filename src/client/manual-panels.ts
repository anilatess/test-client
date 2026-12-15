import { $ } from "./dom.js";
import type { Logger } from "./logger.js";
import type { StageHost } from "./stage-host.js";
import { stageRegistry } from "./stages/registry.js";

type Round = Record<string, unknown>;
const isObject = (value: unknown): value is Round =>
  !!value && typeof value === "object" && !Array.isArray(value);

// ---------------------------------------------------------------- manuel aksiyon
const DATA_MODE_HELP: Record<string, string> = {
  object: "Parse edilen JSON object data olarak gider.",
  omit: "Payload yalnizca { action } — data alani yok.",
  null: "Payload { action, data: null }.",
};

type SendRaw = (action: string, data?: unknown, options?: { omitData?: boolean }) => void;

/** Elle yazılan { action, data } olaylarını gönderen panel. */
export class ManualActionPanel {
  constructor(
    private readonly send: SendRaw,
    private readonly logger: Logger,
  ) {}

  bind(): void {
    $("manualAction")?.addEventListener("change", () => this.updateCustomVisibility());
    $("manualActionDataMode")?.addEventListener("change", () => this.updateDataModeUi());
    const button = $("btnManualAction");
    if (button) button.onclick = () => this.submit();
    this.updateCustomVisibility();
    this.updateDataModeUi();
  }

  setEnabled(on: boolean): void {
    const button = $<HTMLButtonElement>("btnManualAction");
    if (button) button.disabled = !on;
  }

  private updateCustomVisibility(): void {
    const select = $<HTMLSelectElement>("manualAction");
    const custom = $("manualActionCustom");
    if (select && custom) custom.classList.toggle("d-none", select.value !== "__custom__");
  }

  private get dataMode(): string {
    return $<HTMLSelectElement>("manualActionDataMode")?.value ?? "object";
  }

  private updateDataModeUi(): void {
    const mode = this.dataMode;
    const textarea = $<HTMLTextAreaElement>("manualActionData");
    const help = $("manualActionDataHelp");
    if (textarea) {
      textarea.disabled = mode !== "object";
      textarea.classList.toggle("opacity-50", mode !== "object");
    }
    if (help) help.textContent = DATA_MODE_HELP[mode] ?? DATA_MODE_HELP.object;
  }

  private readActionName(): string {
    const select = $<HTMLSelectElement>("manualAction");
    if (!select) throw new Error("Manual action control missing");
    if (select.value !== "__custom__") return select.value;
    const custom = $<HTMLInputElement>("manualActionCustom")?.value.trim();
    if (!custom) throw new Error("Custom action name is required");
    return custom;
  }

  private parseData(raw: string): Round {
    const trimmed = raw.trim();
    if (!trimmed) return {};
    const parsed: unknown = JSON.parse(trimmed);
    if (!isObject(parsed)) throw new Error('Data must be a JSON object (e.g. {} or { "betIndex": 0 })');
    return parsed;
  }

  private submit(): void {
    const hint = $("manualActionHint");
    try {
      const action = this.readActionName();
      const mode = this.dataMode;
      const omit = mode === "omit";
      const data = mode === "null" ? null : omit ? undefined : this.parseData($<HTMLTextAreaElement>("manualActionData")!.value);

      if (hint) hint.textContent = "";
      this.logger.log(
        `Manual action → ${action}`,
        "log-info",
        omit ? { wire: "{ action } only" } : { wire: "{ action, data }", data },
      );
      if (omit) this.send(action, undefined, { omitData: true });
      else this.send(action, data);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (hint) hint.textContent = message;
      this.logger.log(`Manual action: ${message}`, "log-err");
    }
  }
}

// ---------------------------------------------------------------- manuel replay
/** Socket zarfı { data: round }; yapıştırılan JSON zarflı olabilir. */
function unwrapReplayJson(parsed: unknown): unknown {
  if (!isObject(parsed)) return parsed;
  const inner = parsed.data;
  if (!isObject(inner)) return parsed;
  if (inner.grid || inner.reels || inner.ws || inner.steps || Array.isArray(inner.outcomes)) return inner;
  if (isObject(inner.data) && Array.isArray(inner.data.outcomes)) return inner.data;
  return parsed;
}

/** Round şekline bakıp hangi stage'in oynatacağını tahmin eder. */
function detectStageKey(round: unknown, selected: string): string {
  if (!isObject(round)) return selected;
  const has = (field: string) => Array.isArray(round[field]);
  if (has("outcomes")) return "cash-tree";
  if (has("grid") && selected === "triple-spirits") return "triple-spirits";
  if (has("reels")) return selected === "triple-dragon" ? "triple-dragon" : "triple-spirits";
  if (has("grid") && has("ws")) return "rush-hour";
  if (round.grid && has("steps")) {
    return ["flow", "cascade", "line"].includes(selected) ? selected : "flow";
  }
  return selected;
}

/** Yapıştırılan oyun cevabını soket olmadan stage'de oynatan panel. */
export class ManualReplayPanel {
  constructor(
    private readonly host: StageHost,
    private readonly logger: Logger,
  ) {}

  bind(): void {
    const replay = $("btnReplay");
    if (replay) replay.onclick = () => this.host.replayLast();
    const manual = $("btnManualReplay");
    if (manual) manual.onclick = () => this.submit();
  }

  /** READY'de ilgili stage'i manuel seçicide işaretler. */
  selectStage(key: string | null): void {
    const select = $<HTMLSelectElement>("manualStage");
    if (!key || !select) return;
    if (select.querySelector(`option[value="${key}"]`)) select.value = key;
  }

  private submit(): void {
    const hint = $("manualHint")!;
    const raw = $<HTMLTextAreaElement>("manualJson")!.value.trim();
    if (!raw) {
      hint.textContent = "JSON bos";
      return;
    }

    let round: unknown;
    try {
      round = unwrapReplayJson(JSON.parse(raw));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      hint.textContent = `JSON parse hatasi: ${message}`;
      this.logger.log("Manual replay JSON parse error", "log-err", { error: message });
      return;
    }

    const selected = $<HTMLSelectElement>("manualStage")!.value;
    const key = detectStageKey(round, selected);
    if (key !== selected) this.selectStage(key);

    const shape = stageRegistry.info(key)?.replay ?? stageRegistry.info("flow")!.replay;
    if (!isObject(round) || !shape.isValid(round)) {
      hint.textContent = shape.error;
      return;
    }
    if (!this.host.mountByKey(key)) return;

    hint.textContent = shape.describe(round);
    this.logger.log("Manual replay", "log-info", round);
    this.host.play(round);
  }
}
