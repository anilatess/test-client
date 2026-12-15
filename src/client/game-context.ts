/** READY payload'ından alınan, oturum boyunca lazım olan oyun bilgisi. */
export interface GameContext {
  type?: number;
  lines?: number;
  gameId?: string;
  betLevels?: unknown[];
  betLevelIndex?: number;
}

class GameContextHolder {
  current: GameContext | null = null;
}

/** Stage'ler (ör. Rush Hour) ve oturum aynı bilgiyi buradan okur; window'a gerek kalmaz. */
export const gameContext = new GameContextHolder();
