import { ActionBar } from "./action-bar.js";
import { $, must } from "./dom.js";
import { gameContext, type GameContext } from "./game-context.js";
import type { Logger } from "./logger.js";
import { ManualActionPanel, ManualReplayPanel } from "./manual-panels.js";
import { StageHost } from "./stage-host.js";

interface ReadyData {
  meta?: { type?: number };
  lines?: number;
  lineConfig?: { lines?: number };
  gameId?: string;
  betLevels?: unknown[];
  betLevelIndex?: number;
  rules?: { betLevels?: unknown[]; betLevelIndex?: number };
  history?: { initialGrid?: unknown; steps?: unknown[] } & Record<string, unknown>;
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<{ ok: boolean; data: T }> {
  const res = await fetch(url, init);
  return { ok: res.ok, data: (await res.json()) as T };
}

/** Katalog yükleme, oturum açma, socket olayları ve aksiyon gönderimi. */
export class GameSession {
  private socket: ClientSocket | null = null;
  private readonly host: StageHost;
  private readonly actionBar: ActionBar;
  private readonly manualAction: ManualActionPanel;
  private readonly manualReplay: ManualReplayPanel;

  constructor(private readonly logger: Logger) {
    this.host = new StageHost(logger);
    this.actionBar = new ActionBar(this.host, (a, d) => this.sendAction(a, d), () => gameContext.current);
    this.manualAction = new ManualActionPanel((a, d, o) => this.sendAction(a, d, o), logger);
    this.manualReplay = new ManualReplayPanel(this.host, logger);
  }

  bind(): void {
    must("btnConnect").onclick = () => this.connect().catch((e: Error) => this.logger.log(e.message, "log-err"));
    must("btnDisconnect").onclick = () => this.socket?.disconnect();
    this.manualAction.bind();
    this.manualReplay.bind();
    void this.loadCatalog();
  }

  private async loadCatalog(): Promise<void> {
    const select = must<HTMLSelectElement>("game-catalog");
    const games = await this.fetchCatalog();
    select.innerHTML = "";

    if (games.length === 0) {
      select.innerHTML = '<option value="">No games found</option>';
      return;
    }
    for (const game of games) {
      const option = document.createElement("option");
      option.value = game.slug; // oturum slug ile açılır
      option.textContent = game.mechanic ? `${game.name} (${game.mechanic})` : game.name;
      select.appendChild(option);
    }
    if (games.some((g) => g.slug === "bloom-shoot")) select.value = "bloom-shoot";
    this.logger.log(`Loaded ${games.length} games into catalog`, "log-ok");
  }

  private async fetchCatalog(): Promise<{ slug: string; name: string; mechanic?: string }[]> {
    try {
      const { ok, data } = await fetchJson<unknown>("/api/games");
      if (!ok) {
        this.logger.log("Game catalog failed", "log-err", data);
        return [];
      }
      return Array.isArray(data) ? data : [];
    } catch (err) {
      this.logger.log(`Game catalog error: ${err instanceof Error ? err.message : err}`, "log-err");
      return [];
    }
  }

  private async connect(): Promise<void> {
    const gameId = must<HTMLSelectElement>("game-catalog").value;
    if (!gameId) return this.logger.log("Select a game first", "log-err");

    const mode = must<HTMLSelectElement>("sessionMode").value;
    this.logger.log(`Creating ${mode} session for "${gameId}"...`, "log-info");

    const { ok, data } = await fetchJson<{ launchUrl?: string }>("/api/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        gameId,
        currency: must<HTMLSelectElement>("currency").value,
        mode,
        operatorId: must<HTMLInputElement>("operatorId").value.trim() || "game-test-client",
        externalToken: must<HTMLInputElement>("externalToken").value.trim() || "test-client",
        userId: must<HTMLInputElement>("userId").value.trim(),
      }),
    });
    if (!ok) return this.logger.log("Session failed", "log-err", data);

    const sessionToken = data.launchUrl
      ? new URL(data.launchUrl, window.location.origin).searchParams.get("session")
      : null;
    if (!sessionToken) return this.logger.log("Session created but sessionToken missing", "log-err", data);
    this.logger.log(`Session created: ${sessionToken}`, "log-ok");

    const { data: config } = await fetchJson<{ gameServerUrl: string }>("/api/config");
    this.attachSocket(io(config.gameServerUrl, { transports: ["websocket"], auth: { id: sessionToken, device: "harness" } }));
  }

  private attachSocket(socket: ClientSocket): void {
    this.socket = socket;

    socket.on("connect", () => {
      this.logger.log(`${socket.id} connected`, "log-ok");
      must<HTMLButtonElement>("btnDisconnect").disabled = false;
      this.manualAction.setEnabled(true);
    });
    socket.on("ready", ({ data }: { data?: ReadyData }) => this.onReady(data));
    socket.on("error", (e: unknown) => this.logger.log("server error", "log-err", e));
    socket.on("connect_error", (e: Error) => this.logger.log(`connect_error: ${e.message}`, "log-err"));
    socket.on("disconnect", (reason: string) => {
      this.logger.log(`disconnected: ${reason}`, "log-err");
      this.actionBar.setNext();
      this.actionBar.disableAll();
      this.host.disableReplay();
      this.manualAction.setEnabled(false);
    });
  }

  private onReady(data?: ReadyData): void {
    this.logger.log("READY", "log-ok", { ...data });

    const ctx: GameContext = {
      type: data?.meta?.type,
      lines: data?.lines ?? data?.lineConfig?.lines,
      gameId: data?.gameId,
      betLevels: data?.betLevels ?? data?.rules?.betLevels,
      betLevelIndex: data?.betLevelIndex ?? data?.rules?.betLevelIndex,
    };
    gameContext.current = ctx;

    this.actionBar.build(ctx.type, ctx.gameId);
    this.actionBar.setNext("spin");

    const { stage, info } = this.host.select(data?.meta?.type, data?.gameId);
    if (info?.selectInManualPanel) this.manualReplay.selectStage(info.key);

    if (stage && data?.history) {
      stage.reset(data.history);
      // Flow init-history tam bir replay round'u da taşıyabilir.
      if (data.history.initialGrid && data.history.steps?.length) this.host.play(data.history);
    }
  }

  sendAction(action: string, data?: unknown, options: { omitData?: boolean } = {}): void {
    if (!this.socket?.connected) return this.logger.log("not connected", "log-err");

    const omitData = options.omitData === true;
    const payload = omitData ? { action } : { action, data };
    this.logger.log(`→ emit ${action}`, "log-info", omitData ? { wire: "{ action } only" } : data);

    this.socket.emit("event", payload, (res: { ok?: boolean; data?: { nextAction?: string }; error?: unknown }) => {
      if (res?.ok) {
        this.logger.log(`← ${action} OK`, "log-ok", res.data);
        this.actionBar.setNext(res.data?.nextAction);
        this.host.play(res.data);
      } else {
        this.logger.log(`← ${action} ERROR`, "log-err", res?.error ?? res);
      }
    });
  }
}
