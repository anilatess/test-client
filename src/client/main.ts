import "./legacy-globals.js"; // en başta: eski dosyalar yüklenmeden önce köprü hazır olsun
import { bindSpeedSelector } from "./stage-config.js";

// Sıra önemli: registry önce, script.js en son (eski <script> sırasıyla aynı).
import "./stages/registry.js";
import "./stages/flow-stage.js";
import "./stages/line-stage.js";
import "./stages/cash-tree-stage.js";
import "./stages/cascade-stage.js";
import "./stages/triple-dragon-stage.js";
import "./stages/hold-win-stage.js";
import "./stages/rush-hour-stage.js";
import "./script.js";

bindSpeedSelector();