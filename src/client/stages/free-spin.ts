/** GS cevaplarındaki freeSpin bloğu; stage'ler ihtiyaç duydukları alanları okur. */
export interface FreeSpinInfo {
  totalRounds?: number;
  playedRounds?: number;
  featureWin?: number;
  extraRounds?: number;
  globalMultiplier?: number;
}

/**
 * HUD'daki "kalan/toplam kaldi | <detay> | +retrigger" satırı. freeSpin yoksa "-".
 * Detay oyuna göre değişir (feature kazancı, global çarpan...).
 */
export function freeSpinText(
  fs: FreeSpinInfo | undefined,
  detail: (fs: FreeSpinInfo) => string,
  retriggerPrefix = "+",
): string {
  if (!fs) return "-";
  const remaining = (fs.totalRounds ?? 0) - (fs.playedRounds ?? 0);
  let text = `${remaining}/${fs.totalRounds} kaldi | ${detail(fs)}`;
  if ((fs.extraRounds ?? 0) > 0) text += ` | ${retriggerPrefix}${fs.extraRounds}`;
  return text;
}
