import { $, must } from "./dom.js";
import type { GameContext } from "./game-context.js";
import { stageRegistry } from "./stages/registry.js";
import { BuyTierDialog } from "./buy-tier-dialog.js";
import type { StageHost } from "./stage-host.js";

const ACTION_META: Record<string, { label: string; cls: string }> = {
  spin: { label: "Spin", cls: "btn-primary" },
  freeSpin: { label: "Free Spin", cls: "btn-warning" },
  respin: { label: "Respin", cls: "btn-warning" },
  bonus: { label: "Bonus", cls: "btn-info" },
  buyFeature: { label: "Buy Feature", cls: "btn-success" },
  buySuperFreeSpin: { label: "Buy Super FS", cls: "btn-danger" },
};

// freeSpin/respin/bonus devam aksiyonlarıdır (sunucu yönlendirince); gerisi baz durumdan başlar.
const CONTINUATION_ACTIONS = new Set(["freeSpin", "respin", "bonus"]);

type SendAction = (action: string, data?: unknown) => void;

/** Mekaniğe göre aksiyon butonları: kurma, açma/kapama ve tıklanınca payload üretme. */
export class ActionBar {
  private readonly dialog = new BuyTierDialog();

  constructor(
    private readonly host: StageHost,
    private readonly send: SendAction,
    private readonly context: () => GameContext | null,
  ) {}

  private get container(): HTMLElement {
    return must("actionButtons");
  }

  private buttons(): HTMLButtonElement[] {
    return Array.from(this.container.querySelectorAll<HTMLButtonElement>("button[data-action]"));
  }

  build(type: number | undefined, gameId: string | undefined): void {
    this.container.innerHTML = "";
    for (const action of stageRegistry.actionsFor(type, gameId)) {
      const meta = ACTION_META[action] ?? { label: action, cls: "btn-secondary" };
      const button = document.createElement("button");
      button.className = `btn ${meta.cls}`;
      button.dataset.action = action;
      button.textContent = meta.label;
      button.disabled = true;
      button.onclick = () => void this.onClick(action);
      this.container.appendChild(button);
    }
  }

  private async onClick(action: string): Promise<void> {
    const buyTier = action === "buyFeature" ? stageRegistry.buyTierFor(this.context()?.gameId) : null;
    const tier = buyTier ? await this.dialog.ask(buyTier) : null;
    if (tier === false) return;
    this.send(action, this.payload(action, tier));
  }

  /** Aksiyona göre payload; line spin'i oynanacak line sayısını da ister. */
  private payload(action: string, tier: string | null): Record<string, unknown> {
    if (CONTINUATION_ACTIONS.has(action)) return {};
    const ctx = this.context();
    const payload: Record<string, unknown> = { betIndex: Number(must<HTMLInputElement>("betIndex").value) };

    if (action === "buyFeature") {
      const buyTier = stageRegistry.buyTierFor(ctx?.gameId);
      if (buyTier) payload.tier = tier || buyTier.defaultTier;
    }
    if (action === "spin") {
      if (stageRegistry.resolve(ctx?.type, ctx?.gameId).info?.sendsLines) payload.lines = ctx?.lines || 25;
      Object.assign(payload, this.host.stage?.getSpinInput?.());
    }
    return payload;
  }

  /** nextAction'a göre hangi butonların açık olacağını ayarlar. */
  setNext(nextAction?: string): void {
    const inBase = nextAction === "spin" || !nextAction;
    for (const button of this.buttons()) {
      const action = button.dataset.action ?? "";
      button.disabled = CONTINUATION_ACTIONS.has(action) ? nextAction !== action : !inBase;
    }
    const status = $("status");
    if (status) status.textContent = nextAction ? `next: ${nextAction}` : "connected";
  }

  disableAll(): void {
    for (const button of this.buttons()) button.disabled = true;
  }
}
