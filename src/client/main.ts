import { GameSession } from "./game-session.js";
import { Logger } from "./logger.js";
import { bindSpeedSelector } from "./stage-config.js";

// Stage dosyaları import edilince kendilerini registry'ye kaydeder.
import "./stages/flow-stage.js";
import "./stages/line-stage.js";
import "./stages/cash-tree-stage.js";
import "./stages/cascade-stage.js";
import "./stages/triple-dragon-stage.js";
import "./stages/hold-win-stage.js";
import "./stages/rush-hour-stage.js";

bindSpeedSelector();
new GameSession(new Logger()).bind();
