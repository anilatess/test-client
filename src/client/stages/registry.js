/**
 * Stage registry - her mekanik için stage'i bulan router.
 * (StageKit, StageBus ve StageConfig TypeScript modüllerine taşındı.)
 *
 * Her mekanik, window.GameStages[key] altına şu sözleşmeye uyan bir nesne kaydeder:
 *
 *   window.GameStages[key] = {
 *     mount(rootEl),      // board + hud'ı rootEl içine bir kez kur (idempotent)
 *     reset(history),     // boşta / init-history durumunu çiz
 *     playRound(round),   // tam bir round replay'ini kuyruğa ekle (spin / freeSpin cevabı)
 *   }
 *
 * script.js stage'i init payload'ındaki sayısal meta.type'tan seçer (StageRouter).
 */
(() => {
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
  window.StageRouter = StageRouter;
  window.StageRouter.CASH_TREE_GAME_ID = CASH_TREE_GAME_ID;
})();