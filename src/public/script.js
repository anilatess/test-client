const $ = (id) => document.getElementById(id);
const logEl = $("log");
let socket = null;
let activeStage = null;
let lastRound = null; // last replayable round for the Replay button
let gameCtx = null; // { type, lines } captured from the init payload

// Per-action button metadata (label + bootstrap style).
const ACTION_META = {
  spin: { label: "Spin", cls: "btn-primary" },
  freeSpin: { label: "Free Spin", cls: "btn-warning" },
  respin: { label: "Respin", cls: "btn-warning" },
  bonus: { label: "Bonus", cls: "btn-info" },
  buyFeature: { label: "Buy Feature", cls: "btn-success" },
  buySuperFreeSpin: { label: "Buy Super FS", cls: "btn-danger" },
};

// Which action buttons each mechanic (numeric meta.type) exposes.
// LINE:0, CASCADE:1, CASCADE_SUPER:2, FLOW:3, MINI:5
const BUTTON_CONFIG = {
  0: ["spin", "freeSpin", "bonus"],
  1: ["spin", "freeSpin", "buyFeature"],
  2: ["spin", "freeSpin", "buyFeature", "buySuperFreeSpin"],
  3: ["spin", "freeSpin", "buyFeature"],
  5: ["spin"],
};

// freeSpin/bonus are continuations (only when the server routes there);
// everything else starts a fresh round from the base state.
const CONTINUATION_ACTIONS = new Set(["freeSpin", "respin", "bonus"]);

const TRIPLE_PERSISTENCE_GAME_IDS = new Set(["triple-dragon", "triple-spirits"]);
const CASH_TREE_GAME_ID = "cash-tree";

function isTripleSpiritsGameId(gameId) {
  return window.StageRouter?.HOLD_WIN_GAME_IDS?.has(gameId) ?? gameId === "triple-spirits";
}

function setReplayEnabled(on) {
  $("btnReplay").disabled = !on;
}

/** Builds the action button row for the mechanic (called on READY). */
function buildActionButtons(type, gameId) {
  const host = $("actionButtons");
  host.innerHTML = "";
  const actions = isTripleSpiritsGameId(gameId)
    ? ["spin", "respin", "buyFeature"]
    : gameId === CASH_TREE_GAME_ID
      ? ["spin", "freeSpin", "buyFeature"]
      : TRIPLE_PERSISTENCE_GAME_IDS.has(gameId)
        ? ["spin", "freeSpin", "buyFeature"]
        : BUTTON_CONFIG[type] || ["spin", "freeSpin"];
  for (const action of actions) {
    const meta = ACTION_META[action] || { label: action, cls: "btn-secondary" };
    const btn = document.createElement("button");
    btn.className = `btn ${meta.cls}`;
    btn.dataset.action = action;
    btn.textContent = meta.label;
    btn.disabled = true;
    btn.onclick = async () => {
      const tier =
        action === "buyFeature" && gameCtx?.gameId === CASH_TREE_GAME_ID
          ? await askCashTreeBuyTier()
          : action === "buyFeature" && TRIPLE_PERSISTENCE_GAME_IDS.has(gameCtx?.gameId)
            ? await askTriplePersistenceBuyTier(gameCtx.gameId)
            : null;
      if (tier === false) return;
      sendAction(action, actionPayload(action, tier));
    };
    host.appendChild(btn);
  }
}

/** Payload per action; line spin also needs the number of lines to play. */
function actionPayload(action, tier) {
  if (CONTINUATION_ACTIONS.has(action)) return {};
  const payload = { betIndex: Number($("betIndex").value) };
  if (action === "buyFeature" && gameCtx?.gameId === CASH_TREE_GAME_ID) {
    payload.tier = tier || "50x";
  }
  if (action === "buyFeature" && TRIPLE_PERSISTENCE_GAME_IDS.has(gameCtx?.gameId)) {
    payload.tier = tier || "single";
  }
  if (action === "spin" && gameCtx?.type === 0 && gameCtx?.gameId !== CASH_TREE_GAME_ID) {
    payload.lines = gameCtx.lines || 25;
  }
  if (action === "spin" && activeStage?.getSpinInput) {
    Object.assign(payload, activeStage.getSpinInput());
  }
  return payload;
}

function askCashTreeBuyTier() {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "position-fixed top-0 start-0 w-100 h-100 bg-dark bg-opacity-75";
    backdrop.style.zIndex = "1080";
    const tiers = [
      { tier: "50x", label: "50x · 1 wild reel", cls: "btn-success" },
      { tier: "150x", label: "150x · 2 wild reels", cls: "btn-warning" },
      { tier: "350x", label: "350x · 3 wild reels", cls: "btn-danger" },
      { tier: "100x", label: "100x · gamble wild count", cls: "btn-primary" },
    ];
    const tierButtons = tiers
      .map((t) => `<button class="btn ${t.cls}" data-tier="${t.tier}">${t.label}</button>`)
      .join("");
    backdrop.innerHTML = `
      <div class="h-100 d-flex align-items-center justify-content-center p-3">
        <div class="card bg-secondary-subtle text-dark shadow" style="max-width: 420px; width: 100%">
          <div class="card-body">
            <h2 class="h6 mb-2">Cash Tree Buy Feature</h2>
            <p class="small text-muted mb-3">Tier server tarafindan dogrulanir; 5 free spin baslar.</p>
            <div class="d-grid gap-2">
              ${tierButtons}
              <button class="btn btn-outline-secondary mt-2" data-tier="">Cancel</button>
            </div>
          </div>
        </div>
      </div>`;
    const close = (value) => {
      backdrop.remove();
      resolve(value);
    };
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) close(false);
    });
    for (const button of backdrop.querySelectorAll("button[data-tier]")) {
      button.addEventListener("click", () => close(button.dataset.tier || false));
    }
    document.body.appendChild(backdrop);
  });
}

const BUY_TIER_UI = {
  "triple-dragon": {
    title: "Triple Dragon Buy Feature",
    tiers: [
      { tier: "single", label: "Single Feature · 25x", cls: "btn-success" },
      { tier: "dual", label: "Dual Feature · 50x", cls: "btn-warning" },
      { tier: "triple", label: "Triple Feature · 150x", cls: "btn-danger" },
    ],
  },
  "triple-spirits": {
    title: "Triple Spirits Buy Feature",
    tiers: [
      { tier: "single", label: "Single Feature · 35x", cls: "btn-success" },
      { tier: "dual", label: "Dual Feature · 70x", cls: "btn-warning" },
      { tier: "triple", label: "Triple Feature · 200x", cls: "btn-danger" },
    ],
  },
};

function askTriplePersistenceBuyTier(gameId) {
  const ui = BUY_TIER_UI[gameId];
  if (!ui) return Promise.resolve("single");

  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    backdrop.className = "position-fixed top-0 start-0 w-100 h-100 bg-dark bg-opacity-75";
    backdrop.style.zIndex = "1080";
    const tierButtons = ui.tiers
      .map((t) => `<button class="btn ${t.cls}" data-tier="${t.tier}">${t.label}</button>`)
      .join("");
    backdrop.innerHTML = `
      <div class="h-100 d-flex align-items-center justify-content-center p-3">
        <div class="card bg-secondary-subtle text-dark shadow" style="max-width: 420px; width: 100%">
          <div class="card-body">
            <h2 class="h6 mb-2">${ui.title}</h2>
            <p class="small text-muted mb-3">Tier seç; server seçilen tier içinden feature'ı random belirler.</p>
            <div class="d-grid gap-2">
              ${tierButtons}
              <button class="btn btn-outline-secondary mt-2" data-tier="">Cancel</button>
            </div>
          </div>
        </div>
      </div>`;

    const close = (value) => {
      backdrop.remove();
      resolve(value);
    };

    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) close(false);
    });

    for (const button of backdrop.querySelectorAll("button[data-tier]")) {
      button.addEventListener("click", () => {
        const tier = button.dataset.tier;
        close(tier || false);
      });
    }

    document.body.appendChild(backdrop);
  });
}

/** Remembers a round and (re)plays it on the active stage. */
function normalizePlayRound(round) {
  if (!round || typeof round !== "object") return round;
  if (round.data && typeof round.data === "object" && !Array.isArray(round.data)) {
    if (Array.isArray(round.data.outcomes) || Array.isArray(round.data.reels)) {
      return round.data;
    }
  }
  return round;
}

function playOnStage(round) {
  if (!activeStage || !round) return;
  const payload = normalizePlayRound(round);
  lastRound = payload;
  setReplayEnabled(true);
  activeStage.playRound(payload);
}

/**
 * Pick the mechanic-specific stage from the init payload's numeric meta.type,
 * mount it into #stageMount and show its idle/init state. Called on READY so
 * every subsequent action response replays through the same stage.
 */
function selectStage(meta, gameId) {
  const type = meta?.type;
  const router = window.StageRouter;
  const resolved = router
    ? router.resolve(type, gameId)
    : { key: null, stage: null, label: undefined };
  const { key, stage, label } = resolved;
  activeStage = stage;
  lastRound = null;
  setReplayEnabled(false);
  window.StageBus?.setMechanic(label || router?.LABEL[key] || (key ?? `type ${type}`));
  const mount = $("stageMount");
  if (stage && mount) {
    stage.mount(mount);
    window.StageBus?.clearNotes();
  } else {
    if (mount) mount.innerHTML = "";
    window.StageBus?.setStatus("idle", key ? "stage bulunamadi" : `desteklenmeyen tip: ${type}`);
    log(`No stage registered for meta.type=${type}`, "log-err");
  }
  return stage;
}

function log(msg, cls = "log-muted", obj) {
  const t = new Date().toLocaleTimeString();
  let line = `[${t}] ${msg}`;
  if (obj !== undefined) line += "\n" + JSON.stringify(obj, null, 2);
  const span = document.createElement("span");
  span.className = `log-line ${cls}`;
  span.textContent = line;
  logEl.appendChild(span);
  logEl.scrollTop = logEl.scrollHeight;
}

function setNext(nextAction) {
  const inBase = nextAction === "spin" || !nextAction;
  for (const btn of $("actionButtons").querySelectorAll("button[data-action]")) {
    const action = btn.dataset.action;
    btn.disabled = CONTINUATION_ACTIONS.has(action) ? nextAction !== action : !inBase;
  }
  $("status").textContent = nextAction ? `next: ${nextAction}` : "connected";
}

/** Disables every action button (used before connect / after disconnect). */
function disableActions() {
  for (const btn of $("actionButtons").querySelectorAll("button[data-action]")) {
    btn.disabled = true;
  }
}

function setManualActionEnabled(on) {
  const btn = $("btnManualAction");
  if (btn) btn.disabled = !on;
}

function updateManualActionCustomVisibility() {
  const select = $("manualAction");
  const custom = $("manualActionCustom");
  if (!select || !custom) return;
  const showCustom = select.value === "__custom__";
  custom.classList.toggle("d-none", !showCustom);
}

const MANUAL_ACTION_DATA_MODE_HELP = {
  object: "Parse edilen JSON object data olarak gider.",
  omit: "Payload yalnizca { action } — data alani yok.",
  null: "Payload { action, data: null }.",
};

function updateManualActionDataModeUi() {
  const mode = $("manualActionDataMode")?.value ?? "object";
  const textarea = $("manualActionData");
  const help = $("manualActionDataHelp");
  const useTextarea = mode === "object";
  if (textarea) {
    textarea.disabled = !useTextarea;
    textarea.classList.toggle("opacity-50", !useTextarea);
  }
  if (help) {
    help.textContent = MANUAL_ACTION_DATA_MODE_HELP[mode] ?? MANUAL_ACTION_DATA_MODE_HELP.object;
  }
}

function parseManualActionData(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  const parsed = JSON.parse(trimmed);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error('Data must be a JSON object (e.g. {} or { "betIndex": 0 })');
  }
  return parsed;
}

/** @returns {{ omitData: true } | { omitData: false, data: Record<string, unknown> | null }} */
function resolveManualActionWireData() {
  const mode = $("manualActionDataMode")?.value ?? "object";
  if (mode === "omit") {
    return { omitData: true };
  }
  if (mode === "null") {
    return { omitData: false, data: null };
  }
  return { omitData: false, data: parseManualActionData($("manualActionData").value) };
}

function readManualActionName() {
  const select = $("manualAction");
  if (!select) throw new Error("Manual action control missing");
  if (select.value !== "__custom__") return select.value;
  const custom = $("manualActionCustom")?.value.trim();
  if (!custom) throw new Error("Custom action name is required");
  return custom;
}

function sendManualAction() {
  const hint = $("manualActionHint");
  try {
    const action = readManualActionName();
    const wire = resolveManualActionWireData();
    if (hint) hint.textContent = "";
    const logPayload = wire.omitData
      ? { wire: "{ action } only" }
      : { wire: "{ action, data }", data: wire.data };
    log(`Manual action → ${action}`, "log-info", logPayload);
    if (wire.omitData) {
      sendAction(action, undefined, { omitData: true });
    } else {
      sendAction(action, wire.data);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (hint) hint.textContent = message;
    log(`Manual action: ${message}`, "log-err");
  }
}

async function fetchGameCatalog() {
  try {
    const res = await fetch("/api/games");
    const data = await res.json();
    if (!res.ok) {
      log("Game catalog failed", "log-err", data);
      return [];
    }
    return Array.isArray(data) ? data : [];
  } catch (err) {
    log(`Game catalog error: ${err.message}`, "log-err");
    return [];
  }
}

async function connect() {
  // The session is created against the game SLUG (core-api getGameBySlug),
  // which is exactly what the catalog dropdown carries as its option value.
  const gameId = $("game-catalog").value;
  if (!gameId) return log("Select a game first", "log-err");

  const mode = $("sessionMode").value;
  const operatorId = $("operatorId").value.trim() || "game-test-client";
  const externalToken = $("externalToken").value.trim() || "test-client";
  const userId = $("userId").value.trim();

  log(`Creating ${mode} session for "${gameId}"...`, "log-info");
  const res = await fetch("/api/session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      gameId,
      currency: $("currency").value,
      mode,
      operatorId,
      externalToken,
      userId,
    }),
  });
  const data = await res.json();
  if (!res.ok) return log("Session failed", "log-err", data);
  const sessionToken = data.launchUrl
    ? new URL(data.launchUrl, window.location.origin).searchParams.get("session")
    : null;
  if (!sessionToken) return log("Session created but sessionToken missing", "log-err", data);
  log(`Session created: ${sessionToken}`, "log-ok");

  const { gameServerUrl } = await (await fetch("/api/config")).json();
  socket = io(gameServerUrl, {
    transports: ["websocket"],
    auth: { id: sessionToken, device: "harness" },
  });

  socket.on("connect", () => {
    log(`${socket.id} connected`, "log-ok");
    $("btnDisconnect").disabled = false;
    setManualActionEnabled(true);
  });
  socket.on("ready", ({ data }) => {
    log("READY", "log-ok", {
      ...data,
    });
    // Capture game context and build the mechanic-specific action buttons.
    gameCtx = {
      type: data?.meta?.type,
      lines: data?.lines ?? data?.lineConfig?.lines,
      gameId: data?.gameId,
      betLevels: data?.betLevels ?? data?.rules?.betLevels,
      betLevelIndex: data?.betLevelIndex ?? data?.rules?.betLevelIndex,
    };
    buildActionButtons(gameCtx.type, gameCtx.gameId);
    setNext("spin");
    // Route to the mechanic-specific stage based on the config game type,
    // then hand it the init-history so it can render the idle board.
    const stage = selectStage(data?.meta, data?.gameId);
    if (data?.gameId === "rush-hour") {
      setManualStageSelect("rush-hour");
    } else if (data?.meta?.type === 5) {
      setManualStageSelect("rush-hour");
    } else if (data?.gameId === "triple-dragon") {
      setManualStageSelect("triple-dragon");
    } else if (isTripleSpiritsGameId(data?.gameId)) {
      setManualStageSelect("triple-spirits");
    } else if (data?.gameId === CASH_TREE_GAME_ID) {
      setManualStageSelect("cash-tree");
    }
    if (stage && data?.history) {
      stage.reset(data.history);
      // Flow init-history can also carry a full replayable round.
      if (data.history.initialGrid && data.history.steps?.length) {
        playOnStage(data.history);
      }
    }
  });
  socket.on("error", (e) => log("server error", "log-err", e));
  socket.on("connect_error", (e) => log(`connect_error: ${e.message}`, "log-err"));
  socket.on("disconnect", (r) => {
    log(`disconnected: ${r}`, "log-err");
    setNext();
    disableActions();
    setReplayEnabled(false);
    setManualActionEnabled(false);
  });
}

function sendAction(action, data, options = {}) {
  if (!socket?.connected) return log("not connected", "log-err");
  const omitData = options.omitData === true;
  const payload = omitData ? { action } : { action, data };
  log(`→ emit ${action}`, "log-info", omitData ? { wire: "{ action } only" } : data);
  socket.emit("event", payload, (res) => {
    if (res?.ok) {
      log(`← ${action} OK`, "log-ok", res.data);
      setNext(res.data.nextAction);
      // Replay the round on whichever stage was mounted at READY.
      playOnStage(res.data);
    } else {
      log(`← ${action} ERROR`, "log-err", res?.error ?? res);
    }
  });
}

// when page loaded
document.addEventListener("DOMContentLoaded", async () => {
  const gameCatalogSelect = $("game-catalog");
  const gameCatalog = await fetchGameCatalog();
  gameCatalogSelect.innerHTML = "";

  if (gameCatalog.length === 0) {
    gameCatalogSelect.innerHTML = '<option value="">No games found</option>';
    return;
  }

  gameCatalog.forEach((game) => {
    const option = document.createElement("option");
    // Session creation resolves the game by slug, so the slug is the value.
    option.value = game.slug;
    option.textContent = game.mechanic ? `${game.name} (${game.mechanic})` : game.name;
    gameCatalogSelect.appendChild(option);
  });

  // Preserve the previous default selection when it is available.
  if (gameCatalog.some((game) => game.slug === "bloom-shoot")) {
    gameCatalogSelect.value = "bloom-shoot";
  }
  log(`Loaded ${gameCatalog.length} games into catalog`, "log-ok");

  $("manualAction")?.addEventListener("change", updateManualActionCustomVisibility);
  $("manualActionDataMode")?.addEventListener("change", updateManualActionDataModeUi);
  updateManualActionCustomVisibility();
  updateManualActionDataModeUi();
});

$("btnConnect").onclick = () => connect().catch((e) => log(e.message, "log-err"));
$("btnManualAction").onclick = () => sendManualAction();
$("btnDisconnect").onclick = () => socket?.disconnect();
$("btnReplay").onclick = () => {
  if (lastRound) activeStage?.playRound(lastRound);
};

/**
 * Mounts a mechanic stage by its registry key (flow/cascade/line) without a
 * socket connection, so a pasted GS response can be replayed offline.
 */
function mountStageByKey(key) {
  const stage = window.GameStages?.[key];
  const mount = $("stageMount");
  if (!stage || !mount) {
    log(`No stage registered for "${key}"`, "log-err");
    return null;
  }
  stage.mount(mount);
  activeStage = stage;
  window.StageBus?.setMechanic(window.StageRouter?.LABEL[key] || key);
  window.StageBus?.clearNotes();
  return stage;
}

function setManualStageSelect(key) {
  const select = $("manualStage");
  if (!select) return;
  if (select.querySelector(`option[value="${key}"]`)) {
    select.value = key;
  }
}

/** Socket callback is { data: round }; manual paste may include that envelope. */
function unwrapManualReplayJson(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return parsed;
  }
  const inner = parsed.data;
  if (inner && typeof inner === "object" && !Array.isArray(inner)) {
    if (inner.grid || inner.reels || inner.ws || inner.steps || Array.isArray(inner.outcomes)) {
      return inner;
    }
    if (inner.data && Array.isArray(inner.data.outcomes)) {
      return inner.data;
    }
  }
  return parsed;
}

function detectManualStageKey(round, selectedKey) {
  if (!round || typeof round !== "object") {
    return selectedKey;
  }
  if (Array.isArray(round.outcomes)) {
    return "cash-tree";
  }
  if (Array.isArray(round.grid) && selectedKey === "triple-spirits") {
    return "triple-spirits";
  }
  if (Array.isArray(round.reels)) {
    if (selectedKey === "triple-dragon") {
      return "triple-dragon";
    }
    return "triple-spirits";
  }
  if (Array.isArray(round.grid) && Array.isArray(round.ws)) {
    return "rush-hour";
  }
  if (round.grid && Array.isArray(round.steps)) {
    if (selectedKey === "flow" || selectedKey === "cascade" || selectedKey === "line") {
      return selectedKey;
    }
    return "flow";
  }
  return selectedKey;
}

function manualReplayShapeError(key) {
  if (key === "cash-tree") {
    return "Beklenen alan yok: outcomes[]";
  }
  if (key === "triple-spirits") {
    return "Beklenen alan yok: grid[]";
  }
  if (key === "triple-dragon") {
    return "Beklenen alan yok: reels[]";
  }
  if (key === "rush-hour") {
    return "Beklenen alanlar yok: grid[] + ws[]";
  }
  return "Beklenen alanlar yok: grid[] + steps[]";
}

function isValidManualReplayRound(round, key) {
  if (!round || typeof round !== "object") {
    return false;
  }
  if (key === "cash-tree") {
    return Array.isArray(round.outcomes);
  }
  if (key === "triple-spirits") {
    return Array.isArray(round.grid);
  }
  if (key === "triple-dragon") {
    return Array.isArray(round.reels);
  }
  if (key === "rush-hour") {
    return Array.isArray(round.grid) && Array.isArray(round.ws);
  }
  return Boolean(round.grid) && Array.isArray(round.steps);
}

// Manual replay: parse the pasted GS response and play it on a freshly mounted
// stage (the round shape { grid, steps, ... } is exactly what playRound wants).
$("btnManualReplay").onclick = () => {
  const raw = $("manualJson").value.trim();
  const hint = $("manualHint");
  if (!raw) {
    hint.textContent = "JSON bos";
    return;
  }
  let round;
  try {
    round = unwrapManualReplayJson(JSON.parse(raw));
  } catch (e) {
    hint.textContent = `JSON parse hatasi: ${e.message}`;
    log("Manual replay JSON parse error", "log-err", { error: e.message });
    return;
  }
  const selectedKey = $("manualStage").value;
  const key = detectManualStageKey(round, selectedKey);
  if (key !== selectedKey) {
    setManualStageSelect(key);
  }
  if (!isValidManualReplayRound(round, key)) {
    hint.textContent = manualReplayShapeError(key);
    return;
  }
  if (!mountStageByKey(key)) return;
  hint.textContent =
    key === "cash-tree"
      ? `replaying Cash Tree (${round.outcomes.length} outcome(s))`
      : key === "triple-dragon"
      ? "replaying Triple Dragon"
      : key === "triple-spirits"
        ? "replaying Triple Spirits"
        : key === "rush-hour"
          ? `replaying Rush Hour (${round.ws.length} moves)`
          : `replaying (${round.steps.length} step)`;
  log("Manual replay", "log-info", round);
  playOnStage(round);
};
