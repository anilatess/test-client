/**
 * Rush Hour stage — public round (RushHourPublicRoundV2).
 *
 *   protocolVersion, clientAction, nextAction, winEventType, totalWin
 *   mathVersion, mode, grid, multipliers, ws, isCapped, clearBonus, clearBonusAmount
 *
 * grid:        [symbolId, direction][]     — 16 cells, column-major
 * multipliers: [copIndex, slotIndex, value][]
 * ws:          [fromCell, to, direction, winAmount][]
 *   fromCell  = grid index where this move starts (0–15)
 *   to === -1 → exit; win on that row only
 *   to >= 0   → slide target cell; winAmount 0
 */
(() => {
  const ARROWS = ["↑", "→", "↓", "←"];
  const CAR_LABELS = {
    compact: "COM",
    sedan: "SED",
    suv: "SUV",
    sport: "SPT",
    truck: "TRK",
  };
  const CAR_TYPES = ["compact", "sedan", "suv", "sport", "truck"];
  const CORNER_SLOTS = new Set([0, 3, 4, 7, 8, 11, 12, 15]);
  const COP_LABELS = ["TL", "TR", "BR", "BL"];
  const T = { multiplier: 180, move: 420 };
  const STEP = [
    { dc: 0, dr: -1 },
    { dc: 1, dr: 0 },
    { dc: 0, dr: 1 },
    { dc: -1, dr: 0 },
  ];

  const kit = () => window.StageKit;
  let board = Array(16).fill(null);
  let selectedSlots = new Set([0]);
  let slotBetAmount = 1;
  let els = null;
  let queue = Promise.resolve();

  function createSlot(slot) {
    const odds = CORNER_SLOTS.has(slot) ? 3 : 4;
    const element = kit().el("button", "rush-slot");
    element.type = "button";
    element.dataset.slot = String(slot);
    element.innerHTML = `
      <span>${slot}</span>
      <small class="rush-slot-odds">×${odds}</small>
      <b data-boost></b>`;
    element.addEventListener("click", () => {
      if (selectedSlots.has(slot)) {
        if (selectedSlots.size > 1) selectedSlots.delete(slot);
      } else {
        selectedSlots.add(slot);
      }
      renderSlotSelections();
    });
    return element;
  }

  function appendSlots(container, slots) {
    for (const slot of slots) container.appendChild(createSlot(slot));
  }

  function renderBoard() {
    kit().clear(els.board);
    for (let index = 0; index < 16; index += 1) {
      const car = board[index];
      const cell = kit().el("div", "rush-cell");
      cell.dataset.cell = String(index);
      if (!car) {
        cell.classList.add("is-empty");
      } else {
        cell.classList.add(`car-${car.carType}`);
        cell.innerHTML = `
          <span class="rush-arrow">${ARROWS[car.arrow] ?? "?"}</span>
          <small>${CAR_LABELS[car.carType] ?? car.carType}</small>`;
      }
      els.board.appendChild(cell);
    }
  }

  function renderSlotSelections() {
    for (const slot of els.root.querySelectorAll(".rush-slot")) {
      slot.classList.toggle("is-selected", selectedSlots.has(Number(slot.dataset.slot)));
    }
    els.hudSlots.textContent = [...selectedSlots].sort((left, right) => left - right).join(", ");
  }

  function resolveBoosts(multipliers = []) {
    const boosts = Array(16).fill(1);
    for (const [, slotIndex, value] of multipliers) {
      boosts[slotIndex] = value;
    }
    return boosts;
  }

  function renderBoosts(boosts) {
    for (const slot of els.root.querySelectorAll(".rush-slot")) {
      const boost = boosts?.[Number(slot.dataset.slot)] ?? 1;
      const badge = slot.querySelector("[data-boost]");
      badge.textContent = boost > 1 ? `×${boost}` : "";
      slot.classList.toggle("is-boosted", boost > 1);
    }
  }

  function renderMultipliers(multipliers = [], { logNotes = true } = {}) {
    for (const officerElement of els.root.querySelectorAll(".rush-officer")) {
      officerElement.classList.remove("did-fire");
      officerElement.innerHTML = "<span>P</span>";
    }

    const firedCops = new Set();
    for (const [copIndex, slotIndex, value] of multipliers) {
      firedCops.add(copIndex);
      if (logNotes) {
        window.StageBus.note(
          `cop ${copIndex} (${COP_LABELS[copIndex]}) → slot ${slotIndex} ×${value}`,
          "warn",
        );
      }
    }

    for (const officerElement of els.root.querySelectorAll(".rush-officer")) {
      const officerIndex = Number(officerElement.dataset.officer);
      if (firedCops.has(officerIndex)) {
        officerElement.getBoundingClientRect();
        officerElement.classList.add("did-fire");
      }
    }
  }

  function clearRoundSlotState() {
    for (const slot of els.root.querySelectorAll(".rush-slot")) {
      slot.classList.remove("is-exit", "is-win", "is-boosted");
      slot.querySelector("[data-boost]").textContent = "";
    }
  }

  function decodeGrid(grid) {
    return grid.map(([symbolId, direction]) => ({
      arrow: direction,
      carType: CAR_TYPES[symbolId] ?? "compact",
    }));
  }

  function cellExitSlotId(from, direction) {
    const col = Math.floor(from / 4);
    const row = from % 4;
    if (direction === 0) return col;
    if (direction === 1) return 4 + row;
    if (direction === 2) return 8 + (3 - col);
    return 12 + (3 - row);
  }

  /** Single ws entry: [from, to, direction, winAmount] */
  function isWsMove(entry) {
    return (
      Array.isArray(entry) &&
      entry.length === 4 &&
      typeof entry[0] === "number" &&
      typeof entry[1] === "number"
    );
  }

  /** Accept flat ws[]; unwrap legacy tick-grouped ws[][] from old replays. */
  function normalizeWs(ws) {
    if (!Array.isArray(ws) || ws.length === 0) return [];
    if (isWsMove(ws[0])) return ws;
    return ws.flatMap((group) => (Array.isArray(group) ? group : []));
  }

  function nextCellIndex(from, direction) {
    const col = Math.floor(from / 4);
    const row = from % 4;
    const step = STEP[direction];
    if (!step) return null;
    const nextCol = col + step.dc;
    const nextRow = row + step.dr;
    if (nextCol < 0 || nextCol > 3 || nextRow < 0 || nextRow > 3) return null;
    return nextCol * 4 + nextRow;
  }

  function buildMovePath(orig, to, direction) {
    const path = [orig];
    let current = orig;

    if (to === -1) {
      while (true) {
        const next = nextCellIndex(current, direction);
        if (next === null) break;
        path.push(next);
        current = next;
      }
      return path;
    }

    while (current !== to) {
      const next = nextCellIndex(current, direction);
      if (next === null) break;
      path.push(next);
      current = next;
      if (path.length > 16) break;
    }

    return path;
  }

  function getCellCenter(cellIndex) {
    const cell = els.board.querySelector(`[data-cell="${cellIndex}"]`);
    if (!cell || !els.fxLayer) return null;
    const layerRect = els.fxLayer.getBoundingClientRect();
    const cellRect = cell.getBoundingClientRect();
    return {
      x: cellRect.left - layerRect.left + cellRect.width / 2,
      y: cellRect.top - layerRect.top + cellRect.height / 2,
    };
  }

  function exitPointAfterCell(cellIndex, direction) {
    const center = getCellCenter(cellIndex);
    if (!center) return null;
    const offset = 72;
    if (direction === 0) return { x: center.x, y: center.y - offset };
    if (direction === 1) return { x: center.x + offset, y: center.y };
    if (direction === 2) return { x: center.x, y: center.y + offset };
    return { x: center.x - offset, y: center.y };
  }

  function createCarToken(car, direction) {
    const token = kit().el("div", `rush-car-token car-${car.carType}`);
    token.innerHTML = `
      <span class="rush-arrow">${ARROWS[direction] ?? ARROWS[car.arrow] ?? "?"}</span>
      <small>${CAR_LABELS[car.carType] ?? car.carType}</small>`;
    return token;
  }

  function clearPathHighlights() {
    for (const cell of els.board.querySelectorAll(".rush-cell.is-path")) {
      cell.classList.remove("is-path");
    }
  }

  function setPathHighlights(path, activeIndex) {
    clearPathHighlights();
    for (let index = 1; index < path.length; index += 1) {
      const cell = els.board.querySelector(`[data-cell="${path[index]}"]`);
      cell?.classList.add("is-path");
      if (index === activeIndex) {
        cell?.classList.add("is-path-active");
      } else {
        cell?.classList.remove("is-path-active");
      }
    }
  }

  function animateTokenTo(token, point, durationMs) {
    return new Promise((resolve) => {
      token.style.transition = `left ${durationMs}ms linear, top ${durationMs}ms linear`;
      token.style.left = `${point.x}px`;
      token.style.top = `${point.y}px`;
      window.setTimeout(resolve, durationMs + 16);
    });
  }

  function applyWSMove([fromCell, to, direction, winAmount]) {
    const car = board[fromCell];
    board[fromCell] = null;

    if (to === -1) {
      const slotId = cellExitSlotId(fromCell, direction);
      const slot = els.root.querySelector(`[data-slot="${slotId}"]`);
      slot?.classList.add("is-exit");
      if (winAmount > 0) {
        slot?.classList.add("is-win");
        window.StageBus.note(
          `cell ${fromCell} → slot ${slotId} · win ${kit().money(winAmount)}`,
          "ok",
        );
      }
      return;
    }

    if (car) {
      board[to] = car;
    }
  }

  async function animateWSMove([fromCell, to, direction, winAmount]) {
    const car = board[fromCell];
    if (!car) {
      applyWSMove([fromCell, to, direction, winAmount]);
      renderBoard();
      return;
    }

    const pathCheck = assertMovePathClear(fromCell, to, direction);
    if (!pathCheck.ok) {
      window.StageBus.note(
        `cell ${fromCell}: path blocked at ${pathCheck.blockedAt} (logic bug or stale ws)`,
        "err",
      );
      applyWSMove([fromCell, to, direction, winAmount]);
      renderBoard();
      return;
    }

    const path = buildMovePath(fromCell, to, direction);
    const lastCell = path[path.length - 1] ?? fromCell;
    board[fromCell] = null;
    renderBoard();

    const start = getCellCenter(fromCell);
    if (!start || !els.fxLayer) {
      applyWSMove([fromCell, to, direction, winAmount]);
      renderBoard();
      return;
    }

    const token = createCarToken(car, direction);
    token.style.left = `${start.x}px`;
    token.style.top = `${start.y}px`;
    els.fxLayer.appendChild(token);

    const segmentCount = Math.max(1, path.length - 1 + (to === -1 ? 1 : 0));
    const segmentMs = Math.max(70, Math.floor(T.move / segmentCount));

    window.StageBus.note(`${fromCell} → ${to === -1 ? "exit" : to} · path [${path.join("→")}]`, "");

    for (let step = 1; step < path.length; step += 1) {
      setPathHighlights(path, step);
      const point = getCellCenter(path[step]);
      if (!point) continue;
      await animateTokenTo(token, point, segmentMs);
    }

    if (to === -1) {
      const exitPoint = exitPointAfterCell(lastCell, direction);
      if (exitPoint) {
        await animateTokenTo(token, exitPoint, segmentMs);
      }
      token.classList.add("is-exiting");
      await kit().sleep(80);
    }

    clearPathHighlights();
    token.remove();

    if (to === -1) {
      applyWSMove([fromCell, to, direction, winAmount]);
    } else if (board[to] === null) {
      board[to] = car;
    } else {
      window.StageBus.note(`cell ${fromCell}: cell ${to} occupied after move`, "err");
      board[to] = car;
    }
    renderBoard();
  }

  function pathCellsForMove(fromCell, to, direction) {
    const path = buildMovePath(fromCell, to, direction);
    const cells = [];
    for (let index = 1; index < path.length; index += 1) {
      cells.push(path[index]);
    }
    return cells;
  }

  function assertMovePathClear(fromCell, to, direction) {
    for (const cellIndex of pathCellsForMove(fromCell, to, direction)) {
      if (board[cellIndex] !== null) {
        return { ok: false, blockedAt: cellIndex };
      }
    }
    return { ok: true };
  }

  function countExits(round) {
    return normalizeWs(round.ws).filter(([, to]) => to === -1).length;
  }

  function setHud(round, moveText, showResult = true) {
    const isGridCleared = countExits(round) === 16;
    els.hudMode.textContent = round.mode ?? "-";
    els.hudMove.textContent = moveText;
    els.hudWin.textContent = kit().money(showResult ? (round.totalWin ?? 0) : 0);
    els.hudClear.textContent =
      showResult && isGridCleared
        ? `YES${round.clearBonus ? ` (+${kit().money(round.clearBonusAmount ?? 0)})` : ""}`
        : "NO";
    els.hudCapped.textContent = showResult && round.isCapped ? "YES" : "NO";
    if (showResult && round.winEventType && round.winEventType !== "none") {
      els.hudWin.title = round.winEventType;
    } else {
      els.hudWin.title = "";
    }
  }

  async function replayRound(round) {
    if (!Array.isArray(round.grid) || !Array.isArray(round.ws)) return;
    const ws = normalizeWs(round.ws);

    clearRoundSlotState();
    renderMultipliers([], { logNotes: false });
    board = decodeGrid(kit().clone(round.grid));
    renderBoard();
    renderSlotSelections();
    setHud(round, `0/${ws.length}`, false);
    window.StageBus.setStatus("busy", "multipliers");

    renderMultipliers(round.multipliers ?? []);
    renderBoosts(resolveBoosts(round.multipliers));
    await kit().sleep(T.multiplier);

    for (let index = 0; index < ws.length; index += 1) {
      await animateWSMove(ws[index]);
      setHud(round, `${index + 1}/${ws.length}`, false);
      window.StageBus.setStatus("busy", `move ${index + 1}/${ws.length}`);
      await kit().sleep(40);
    }

    setHud(round, `${ws.length}/${ws.length}`);
    window.StageBus.note(
      `round OK · ${countExits(round)} exits · total ${kit().money(round.totalWin ?? 0)}${round.isCapped ? " (CAPPED)" : ""}${round.clearBonus ? ` · clear +${kit().money(round.clearBonusAmount ?? 0)}` : ""}`,
      round.totalWin > 0 ? "ok" : "",
    );
    window.StageBus.setStatus("ok", "round complete");
  }

  function mount(root) {
    kit().clear(root);
    root.className = "stage stage-rush-hour";
    root.innerHTML = `
      <div class="rush-layout">
        <div class="rush-game">
          <div class="rush-officer rush-officer-0" data-officer="0"><span>P</span></div>
          <div class="rush-officer rush-officer-1" data-officer="1"><span>P</span></div>
          <div class="rush-officer rush-officer-2" data-officer="2"><span>P</span></div>
          <div class="rush-officer rush-officer-3" data-officer="3"><span>P</span></div>
          <div class="rush-edge rush-top" data-edge="top"></div>
          <div class="rush-middle">
            <div class="rush-edge rush-side" data-edge="left"></div>
            <div class="rush-board" data-rush="board"></div>
            <div class="rush-edge rush-side" data-edge="right"></div>
          </div>
          <div class="rush-edge rush-bottom" data-edge="bottom"></div>
          <div class="rush-fx-layer" data-rush="fx" aria-hidden="true"></div>
        </div>
        <div class="stage-hud">
          <div class="rush-controls">
            <label>Mode
              <select class="form-select form-select-sm" data-rush="mode">
                <option value="base">BASE</option>
                <option value="ante">ANTE</option>
                <option value="super">SUPER</option>
                <option value="mega">MEGA</option>
              </select>
            </label>
            <label>Bet per slot
              <input type="number" class="form-control form-control-sm" data-rush="bet-amount" value="1" min="0.01" step="0.01">
            </label>
            <small>Çevredeki slotlara tıklayarak bahis seç.</small>
          </div>
          <div class="stage-stat"><span>Selected Slots</span><b data-rush="slots">0</b></div>
          <div class="stage-stat"><span>Round Mode</span><b data-rush="round-mode">-</b></div>
          <div class="stage-stat"><span>Move</span><b data-rush="move">-</b></div>
          <div class="stage-stat"><span>Board Clear</span><b data-rush="clear">NO</b></div>
          <div class="stage-stat"><span>Win Capped</span><b data-rush="capped">NO</b></div>
          <div class="stage-stat"><span>Total Win</span><b data-rush="win">0.00</b></div>
          <div class="stage-notes"></div>
        </div>
      </div>`;

    els = {
      root,
      board: root.querySelector('[data-rush="board"]'),
      fxLayer: root.querySelector('[data-rush="fx"]'),
      mode: root.querySelector('[data-rush="mode"]'),
      betAmount: root.querySelector('[data-rush="bet-amount"]'),
      hudSlots: root.querySelector('[data-rush="slots"]'),
      hudMode: root.querySelector('[data-rush="round-mode"]'),
      hudMove: root.querySelector('[data-rush="move"]'),
      hudClear: root.querySelector('[data-rush="clear"]'),
      hudCapped: root.querySelector('[data-rush="capped"]'),
      hudWin: root.querySelector('[data-rush="win"]'),
    };

    if (els.betAmount) {
      els.betAmount.addEventListener("change", () => {
        slotBetAmount = Math.max(0.01, Number(els.betAmount.value) || 1);
      });
    }

    appendSlots(root.querySelector('[data-edge="top"]'), [0, 1, 2, 3]);
    appendSlots(root.querySelector('[data-edge="right"]'), [4, 5, 6, 7]);
    appendSlots(root.querySelector('[data-edge="bottom"]'), [11, 10, 9, 8]);
    appendSlots(root.querySelector('[data-edge="left"]'), [15, 14, 13, 12]);
    board = Array(16).fill(null);
    renderBoard();
    renderSlotSelections();
  }

  window.GameStages = window.GameStages || {};
  window.GameStages["rush-hour"] = {
    mount,
    reset(history) {
      queue = queue.then(() => {
        if (!history) return;
        const ws = normalizeWs(history.ws);
        clearRoundSlotState();
        renderMultipliers(history.multipliers ?? [], { logNotes: false });
        board = decodeGrid(kit().clone(history.grid ?? []));
        for (const move of ws) applyWSMove(move);
        renderBoard();
        renderBoosts(resolveBoosts(history.multipliers));
        setHud(history, `${ws.length}/${ws.length}`);
        window.StageBus.setStatus("idle", "last round");
      });
    },
    playRound(round) {
      queue = queue
        .then(() => replayRound(round))
        .catch((error) => {
          window.StageBus.note(`replay error: ${error.message}`, "err");
          window.StageBus.setStatus("fail", "replay error");
        });
    },
    getSpinInput() {
      const betLevels = window.gameCtx?.betLevels ?? window.gameCtx?.rules?.betLevels ?? [1];
      const levelIndex = Number(
        document.getElementById("betIndex")?.value ?? window.gameCtx?.betLevelIndex ?? 0,
      );
      const count = Math.max(1, Math.round(slotBetAmount));
      const unit = betLevels[levelIndex] ?? betLevels[0] ?? 1;
      const amount = Math.round((count * unit + Number.EPSILON) * 100) / 100;
      const betLevelIndexes = [{ index: String(levelIndex), count }];
      return {
        mode: els?.mode.value ?? "base",
        bets: [...selectedSlots]
          .sort((left, right) => left - right)
          .map((slotId) => ({
            index: slotId,
            amount,
            betLevelIndexes,
          })),
      };
    },
  };
})();
