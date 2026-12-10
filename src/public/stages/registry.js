/**
 * Stage registry - shared plumbing for every mechanic-specific visualizer.
 *
 * Each mechanic ships a stage object registered under window.GameStages[key]:
 *
 *   window.GameStages[key] = {
 *     mount(rootEl),      // build the board + hud once into rootEl (idempotent)
 *     reset(history),     // render the idle / init-history state
 *     playRound(round),   // queue a full round replay (spin / freeSpin response)
 *   }
 *
 * script.js picks the stage from the init payload's numeric meta.type
 * (see StageRouter) and forwards ready/action payloads to it.
 */
(() => {
  // Global animation speed multiplier. 0 = instant.
  const StageConfig = { speed: 35 };

  const StageKit = {
    roundMoney(v) {
      return Number(StageKit.money(v));
    },
    money(v) {
      if (v == null) return "0.00";
      if (typeof v === "number" && Number.isFinite(v)) return v.toFixed(2);
      if (typeof v === "string") {
        const n = Number(v);
        return Number.isFinite(n) ? n.toFixed(2) : "0.00";
      }
      if (typeof v === "object" && v !== null && "$numberDecimal" in v) {
        return StageKit.money(v.$numberDecimal);
      }
      const n = Number(v);
      return Number.isFinite(n) ? n.toFixed(2) : "0.00";
    },
    /** Speed-scaled delay. Resolves immediately in instant mode. */
    sleep(ms) {
      const scaled = ms * StageConfig.speed;
      return scaled <= 0 ? Promise.resolve() : new Promise((r) => setTimeout(r, scaled));
    },
    clone(x) {
      return JSON.parse(JSON.stringify(x));
    },
    clear(el) {
      while (el && el.firstChild) el.removeChild(el.firstChild);
    },
    el(tag, cls, html) {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (html != null) e.innerHTML = html;
      return e;
    },
    /** Deterministic, readable colour for an arbitrary numeric symbol id. */
    colorForId(id) {
      const n = Number(id) || 0;
      const hue = (n * 47) % 360;
      const sat = 60 + ((n * 13) % 25);
      const light = 45 + ((n * 7) % 18);
      return `hsl(${hue} ${sat}% ${light}%)`;
    },
  };

  const StageBus = {
    setStatus(state, text) {
      const badge = document.getElementById("stageStatus");
      if (!badge) return;
      const cls =
        state === "ok"
          ? "text-bg-success"
          : state === "fail"
            ? "text-bg-danger"
            : state === "busy"
              ? "text-bg-info"
              : "text-bg-secondary";
      badge.className = "badge ms-auto " + cls;
      badge.textContent = text;
    },
    setMechanic(label) {
      const el = document.getElementById("stageMechanic");
      if (el) el.textContent = label;
    },
    /** Append a line to the active stage's note feed (lives inside its HUD). */
    note(msg, kind) {
      const feed = document.querySelector("#stageMount .stage-notes");
      if (!feed) return;
      // ths format is : hh:mm
      const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      const line = StageKit.el("div", "stage-note " + (kind || ""));
      line.textContent = `${time} ${msg}`;
      feed.prepend(line);
      while (feed.children.length > 40) feed.lastChild.remove();
    },
    clearNotes() {
      StageKit.clear(document.querySelector("#stageMount .stage-notes"));
    },
  };

  /** Triple Spirits (Hold & Win mechanic) — stage impl in `hold-win-stage.js`. */
  const HOLD_WIN_GAME_IDS = new Set(["triple-spirits"]);
  const HOLD_WIN_STAGE_KEY = "triple-spirits";
  const CASH_TREE_GAME_ID = "cash-tree";

  const StageRouter = {
    HOLD_WIN_GAME_IDS,
    HOLD_WIN_STAGE_KEY,
    // Numeric GAME_TYPES (packages/games core/shared/game.config.ts) -> stage key.
    // LINE:0, CASCADE:1, CASCADE_SUPER:2, FLOW:3, TRIPLE_PERSISTENCE:4, MINI:5, TRIPLE_PERSISTENCE_HOLD_WIN:6
    STAGE_BY_TYPE: {
      0: "line",
      1: "cascade",
      2: "cascade",
      3: "flow",
      4: "triple-dragon",
      5: "rush-hour",
      6: "triple-spirits",
    },
    LABEL: {
      line: "Line",
      cascade: "Cascade",
      flow: "Bloom / Flow",
      "triple-dragon": "Triple Dragon",
      "triple-spirits": "Triple Spirits",
      "rush-hour": "Rush Hour",
      "cash-tree": "Cash Tree",
    },
    resolve(metaType, gameId) {
      if (gameId === CASH_TREE_GAME_ID) {
        const key = CASH_TREE_GAME_ID;
        return {
          key,
          stage: window.GameStages?.[key] ?? null,
          label: StageRouter.LABEL[key],
        };
      }
      if (HOLD_WIN_GAME_IDS.has(gameId)) {
        const key = HOLD_WIN_STAGE_KEY;
        return {
          key,
          stage: window.GameStages?.[key] ?? null,
          label: StageRouter.LABEL[gameId] ?? StageRouter.LABEL[key],
        };
      }
      if (gameId === "triple-dragon") {
        return {
          key: "triple-dragon",
          stage: window.GameStages?.["triple-dragon"] ?? null,
          label: StageRouter.LABEL["triple-dragon"],
        };
      }
      const key = StageRouter.STAGE_BY_TYPE[metaType];
      return {
        key,
        stage: (window.GameStages && window.GameStages[key]) || null,
        label: key ? StageRouter.LABEL[key] : undefined,
      };
    },
  };

  window.GameStages = window.GameStages || {};
  window.StageConfig = StageConfig;
  window.StageKit = StageKit;
  window.StageBus = StageBus;
  window.StageRouter = StageRouter;
  window.StageRouter.CASH_TREE_GAME_ID = CASH_TREE_GAME_ID;

  // Wire the shared speed selector once the DOM is ready.
  document.addEventListener("DOMContentLoaded", () => {
    const sel = document.getElementById("stageSpeed");
    if (sel) {
      StageConfig.speed = Number(sel.value);
      sel.addEventListener("change", () => {
        StageConfig.speed = Number(sel.value);
      });
    }
  });
})();
