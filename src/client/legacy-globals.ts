import * as StageKit from "./stage-kit.js";
import { stageConfig } from "./stage-config.js";
import { stageBus } from "./stage-bus.js";

// GEÇİCİ KÖPRÜ: TS'e çevrilmemiş eski JS dosyaları bunlara window üzerinden erişiyor.
// Hepsi TS'e çevrildiğinde bu dosya silinecek.
declare global {
  interface Window {
    StageKit: typeof StageKit;
    StageConfig: typeof stageConfig;
    StageBus: typeof stageBus;
    GameStages: Record<string, unknown>;
  }
}

window.StageKit = StageKit;
window.StageConfig = stageConfig;
window.StageBus = stageBus;