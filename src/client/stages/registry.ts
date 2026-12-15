/**
 * Stage registry: hangi oyun/mekanik için hangi stage, hangi butonlar, hangi buy-tier
 * penceresi ve hangi manuel-replay şekli kullanılacak — hepsi tek tabloda.
 * Yeni bir oyun eklemek = tabloya bir satır + stage dosyasının register çağrısı.
 */

/** Her stage'in uyduğu sözleşme. */
export interface Stage {
  mount(root: HTMLElement): void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  reset(history: any): void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  playRound(round: any): void;
  getSpinInput?(): Record<string, unknown>;
}

export interface BuyTierOption {
  tier: string;
  label: string;
  cls: string;
}

export interface BuyTierConfig {
  title: string;
  description: string;
  tiers: BuyTierOption[];
  defaultTier: string;
}

type Round = Record<string, unknown>;

export interface ReplayShape {
  /** Geçersiz round için kullanıcıya gösterilen mesaj. */
  error: string;
  isValid(round: Round): boolean;
  describe(round: Round): string;
}

export interface StageInfo {
  key: string;
  label: string;
  /** Bu stage'i seçtiren sayısal meta.type değerleri (GAME_TYPES). */
  metaTypes?: number[];
  /** Bu stage'i meta.type'tan önce seçtiren oyun slug'ları. */
  gameIds?: string[];
  /** gameId ile eşleşince kullanılan butonlar. */
  actions?: string[];
  /** meta.type ile eşleşince kullanılan butonlar. */
  actionsByType?: Record<number, string[]>;
  buyTier?: BuyTierConfig;
  /** Spin payload'ına `lines` eklensin mi. */
  sendsLines?: boolean;
  /** READY'de manuel replay seçicisi bu stage'e çekilsin mi. */
  selectInManualPanel?: boolean;
  replay: ReplayShape;
}

export const DEFAULT_ACTIONS = ["spin", "freeSpin"];

const arr = (round: Round, field: string) => Array.isArray(round[field]);
const count = (round: Round, field: string) => (round[field] as unknown[]).length;

const GRID_STEPS: ReplayShape = {
  error: "Beklenen alanlar yok: grid[] + steps[]",
  isValid: (r) => Boolean(r.grid) && arr(r, "steps"),
  describe: (r) => `replaying (${count(r, "steps")} step)`,
};

const TRIPLE_TIERS = (a: string, b: string, c: string): BuyTierOption[] => [
  { tier: "single", label: `Single Feature · ${a}`, cls: "btn-success" },
  { tier: "dual", label: `Dual Feature · ${b}`, cls: "btn-warning" },
  { tier: "triple", label: `Triple Feature · ${c}`, cls: "btn-danger" },
];

const TRIPLE_DESCRIPTION = "Tier seç; server seçilen tier içinden feature'ı random belirler.";

// Sayısal GAME_TYPES: LINE:0, CASCADE:1, CASCADE_SUPER:2, FLOW:3,
// TRIPLE_PERSISTENCE:4, MINI:5, TRIPLE_PERSISTENCE_HOLD_WIN:6
const STAGE_INFOS: StageInfo[] = [
  {
    key: "line",
    label: "Line",
    metaTypes: [0],
    actionsByType: { 0: ["spin", "freeSpin", "bonus"] },
    sendsLines: true,
    replay: GRID_STEPS,
  },
  {
    key: "cascade",
    label: "Cascade",
    metaTypes: [1, 2],
    actionsByType: {
      1: ["spin", "freeSpin", "buyFeature"],
      2: ["spin", "freeSpin", "buyFeature", "buySuperFreeSpin"],
    },
    replay: GRID_STEPS,
  },
  {
    key: "flow",
    label: "Bloom / Flow",
    metaTypes: [3],
    actionsByType: { 3: ["spin", "freeSpin", "buyFeature"] },
    replay: GRID_STEPS,
  },
  {
    key: "triple-dragon",
    label: "Triple Dragon",
    metaTypes: [4],
    gameIds: ["triple-dragon"],
    actions: ["spin", "freeSpin", "buyFeature"],
    buyTier: {
      title: "Triple Dragon Buy Feature",
      description: TRIPLE_DESCRIPTION,
      tiers: TRIPLE_TIERS("25x", "50x", "150x"),
      defaultTier: "single",
    },
    selectInManualPanel: true,
    replay: {
      error: "Beklenen alan yok: reels[]",
      isValid: (r) => arr(r, "reels"),
      describe: () => "replaying Triple Dragon",
    },
  },
  {
    key: "triple-spirits",
    label: "Triple Spirits",
    metaTypes: [6],
    gameIds: ["triple-spirits"],
    actions: ["spin", "respin", "buyFeature"],
    buyTier: {
      title: "Triple Spirits Buy Feature",
      description: TRIPLE_DESCRIPTION,
      tiers: TRIPLE_TIERS("35x", "70x", "200x"),
      defaultTier: "single",
    },
    selectInManualPanel: true,
    replay: {
      error: "Beklenen alan yok: grid[]",
      isValid: (r) => arr(r, "grid"),
      describe: () => "replaying Triple Spirits",
    },
  },
  {
    key: "rush-hour",
    label: "Rush Hour",
    metaTypes: [5],
    actionsByType: { 5: ["spin"] },
    selectInManualPanel: true,
    replay: {
      error: "Beklenen alanlar yok: grid[] + ws[]",
      isValid: (r) => arr(r, "grid") && arr(r, "ws"),
      describe: (r) => `replaying Rush Hour (${count(r, "ws")} moves)`,
    },
  },
  {
    key: "cash-tree",
    label: "Cash Tree",
    gameIds: ["cash-tree"],
    actions: ["spin", "freeSpin", "buyFeature"],
    buyTier: {
      title: "Cash Tree Buy Feature",
      description: "Tier server tarafindan dogrulanir; 5 free spin baslar.",
      tiers: [
        { tier: "50x", label: "50x · 1 wild reel", cls: "btn-success" },
        { tier: "150x", label: "150x · 2 wild reels", cls: "btn-warning" },
        { tier: "350x", label: "350x · 3 wild reels", cls: "btn-danger" },
        { tier: "100x", label: "100x · gamble wild count", cls: "btn-primary" },
      ],
      defaultTier: "50x",
    },
    selectInManualPanel: true,
    replay: {
      error: "Beklenen alan yok: outcomes[]",
      isValid: (r) => arr(r, "outcomes"),
      describe: (r) => `replaying Cash Tree (${count(r, "outcomes")} outcome(s))`,
    },
  },
];

export interface ResolvedStage {
  key: string | null;
  label: string | undefined;
  stage: Stage | null;
  info: StageInfo | null;
}

export class StageRegistry {
  private readonly stages = new Map<string, Stage>();

  constructor(private readonly infos: readonly StageInfo[]) {}

  register(key: string, stage: Stage): void {
    this.stages.set(key, stage);
  }

  get(key: string): Stage | null {
    return this.stages.get(key) ?? null;
  }

  info(key: string): StageInfo | null {
    return this.infos.find((i) => i.key === key) ?? null;
  }

  byGameId(gameId?: string): StageInfo | null {
    return (gameId && this.infos.find((i) => i.gameIds?.includes(gameId))) || null;
  }

  byMetaType(type?: number): StageInfo | null {
    return (type !== undefined && this.infos.find((i) => i.metaTypes?.includes(type))) || null;
  }

  /** Önce oyun slug'ı, sonra sayısal meta.type. */
  resolve(type?: number, gameId?: string): ResolvedStage {
    const info = this.byGameId(gameId) ?? this.byMetaType(type);
    return {
      key: info?.key ?? null,
      label: info?.label,
      stage: info ? this.get(info.key) : null,
      info,
    };
  }

  actionsFor(type?: number, gameId?: string): string[] {
    const byGame = this.byGameId(gameId);
    if (byGame?.actions) return byGame.actions;
    return (type !== undefined && this.byMetaType(type)?.actionsByType?.[type]) || DEFAULT_ACTIONS;
  }

  buyTierFor(gameId?: string): BuyTierConfig | null {
    return this.byGameId(gameId)?.buyTier ?? null;
  }
}

export const stageRegistry = new StageRegistry(STAGE_INFOS);

export const registerStage = (key: string, stage: Stage): void => stageRegistry.register(key, stage);
