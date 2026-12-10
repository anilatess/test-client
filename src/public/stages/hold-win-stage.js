/**
 * Triple Spirits — column-major grid: grid[col][row] (TSDataStructure.md).
 */
(() => {
  const T = { reveal: 120, win: 700, pause: 350 };
  const kit = () => window.StageKit;

  const SYMBOL_META = {
    0: { label: "LOW01", color: "#eab308" },
    1: { label: "LOW02", color: "#84cc16" },
    2: { label: "LOW03", color: "#22c55e" },
    3: { label: "LOW04", color: "#14b8a6" },
    4: { label: "LOW05", color: "#06b6d4" },
    5: { label: "HIGH01", color: "#3b82f6" },
    6: { label: "HIGH02", color: "#6366f1" },
    7: { label: "HIGH03", color: "#8b5cf6" },
    8: { label: "HIGH04", color: "#a855f7" },
    9: { label: "HIGH05", color: "#d946ef" },
    10: { label: "WILD", color: "#f59e0b" },
    11: { label: "EXTENDED", color: "#a855f7", accent: "#e9d5ff" },
    12: { label: "MULTIPLIER", color: "#22c55e", accent: "#fde047" },
    13: { label: "JACKPOT", color: "#dc2626", accent: "#fbbf24" },
    14: { label: "COIN", color: "#fbbf24", accent: "#b45309" },
    15: { label: "CHEST", color: "#b91c1c" },
    16: { label: "MULT TILE", color: "#0ea5e9" },
    17: { label: "BLANK", color: "#334155" },
  };

  /** @type {number[][]} column-major: grid[col][row] */
  let grid = [];
  let els = null;
  let queue = Promise.resolve();

  function gridSize() {
    const cols = grid.length;
    const rows = cols ? grid[0].length : 0;
    return { cols, rows };
  }

  function featureCellMap(round) {
    const map = new Map();
    for (const entry of round?.respin?.holdReels || []) {
      const [col, row, amount] = entry;
      map.set(`${col}-${row}`, { kind: "coin", amount });
    }
    for (const entry of round?.boosters?.multiplier || []) {
      const [col, row, mult] = entry;
      map.set(`${col}-${row}`, { kind: "tile", multiplier: mult });
    }
    return map;
  }

  function cellDisplayLabel(symbolId, featureCell) {
    if (featureCell?.kind === "coin" && featureCell.amount != null) {
      return `COIN ${kit().money(featureCell.amount)}`;
    }
    if (featureCell?.kind === "tile" && featureCell.multiplier != null) {
      return `MULT ×${featureCell.multiplier}`;
    }
    return symbolMeta(symbolId).label;
  }

  function renderBoard(round) {
    const { cols, rows } = gridSize();
    const overlays = featureCellMap(round);
    kit().clear(els.board);
    els.board.style.gridTemplateColumns = `repeat(${cols}, var(--line-cell))`;
    els.board.style.gridTemplateRows = `repeat(${rows}, var(--line-cell))`;

    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const symbolId = grid[col][row];
        const featureCell = overlays.get(`${col}-${row}`);
        const meta = symbolMeta(symbolId);
        const cell = kit().el("div", "line-cell");
        cell.dataset.col = String(col);
        cell.dataset.row = String(row);
        cell.dataset.cell = `${col}-${row}`;
        cell.style.setProperty("--sym", meta.color);
        cell.style.borderColor = meta.accent || meta.color;
        cell.style.color = readableTextColor(meta.color);
        if (featureCell?.kind === "coin") cell.classList.add("has-coin");
        if (featureCell?.kind === "tile") cell.classList.add("has-tile");
        const label = cellDisplayLabel(symbolId, featureCell);
        cell.innerHTML = `<span class="line-sym">${symbolId}</span><span class="line-name">${label}</span>`;
        if (isProgressCell(round, col, row)) cell.classList.add("is-win");
        els.board.appendChild(cell);
      }
    }
  }

  function setHud(round) {
    els.hudWin.textContent = kit().money(round.totalWin || 0);
    els.hudEvent.textContent = round.winEventType || "-";
    els.hudFeature.textContent = featureText(round);
    els.hudLives.textContent = livesText(round);
    els.hudJackpot.textContent = jackpotText(round.boosters?.jackpot);
    els.hudProgress.textContent = progressText(round.progress);
    els.hudBoosters.textContent = JSON.stringify(round.boosters || {});
  }

  function clearHighlights() {
    for (const el of els.board.querySelectorAll(".line-cell")) {
      el.classList.remove("is-win", "is-dim");
    }
  }

  function cellEl(col, row) {
    return els.board.querySelector(`[data-cell="${col}-${row}"]`);
  }

  function highlightWin(win) {
    clearHighlights();
    for (const el of els.board.querySelectorAll(".line-cell")) el.classList.add("is-dim");
    for (let col = 0; col < win.positions.length; col += 1) {
      const row = win.positions[col];
      const el = cellEl(col, row);
      if (!el) continue;
      el.classList.remove("is-dim");
      el.classList.add("is-win");
    }
  }

  async function replayRound(round) {
    if (!round || !Array.isArray(round.grid)) return;
    grid = kit().clone(round.grid);
    renderBoard(round);
    setHud(round);
    window.StageBus.setStatus("busy", "hold & win");
    await kit().sleep(T.reveal);

    const wins = Array.isArray(round.winSituations) ? round.winSituations : [];
    for (const win of wins) {
      highlightWin(win);
      window.StageBus.note(
        `line ${win.line}: sym ${win.symbol} -> +${kit().money(win.payout)}`,
        "ok",
      );
      await kit().sleep(T.win);
      await kit().sleep(T.pause);
    }

    highlightFeatureEvents(round);
    for (const message of featureEventNotes(round)) {
      window.StageBus.note(message, "warn");
    }

    window.StageBus.note(protocolSummary(round), wins.length ? "ok" : "");
    window.StageBus.setStatus("ok", round.nextAction ? `next: ${round.nextAction}` : "ready");
  }

  function highlightFeatureEvents(round) {
    const coinBoost = round.boosters?.coinBoost;
    const jackpot = round.boosters?.jackpot;
    if (!coinBoost && !jackpot) return;

    clearHighlights();
    for (const el of els.board.querySelectorAll(".line-cell")) el.classList.add("is-dim");

    const positions = [
      ...(coinBoost?.winAmountPositions || []),
      ...(coinBoost?.coins || []),
      ...(jackpot?.winAmountPositions || []),
      ...(jackpot?.mini || []),
      ...(jackpot?.minor || []),
      ...(jackpot?.major || []),
      ...(jackpot?.grand || []),
    ];

    for (const pos of positions) {
      const col = pos[0];
      const row = pos[1];
      const el = cellEl(col, row);
      if (!el) continue;
      el.classList.remove("is-dim");
      el.classList.add("is-win");
    }
  }

  function featureEventNotes(round) {
    const messages = [];
    for (const [col, row, amount] of round.respin?.holdReels || []) {
      messages.push(`held coin [${col},${row}] ${kit().money(amount ?? 0)}`);
    }
    for (const [col, row, mult] of round.boosters?.multiplier || []) {
      messages.push(`multiplier x${mult} at [${col},${row}]`);
    }

    const jackpot = round.boosters?.jackpot;
    if (jackpot) {
      for (const tier of jackpot.winningJackpots || []) {
        messages.push(`jackpot tier hit: ${tier}`);
      }
      for (const tier of ["grand", "major", "minor", "mini"]) {
        for (const pos of jackpot[tier] || []) {
          messages.push(`chest ${tier} at [${pos[0]},${pos[1]}]`);
        }
      }
    }

    return messages;
  }

  function protocolSummary(round) {
    const boosters = round.boosters || {};
    const active = [
      boosters.reelBoost ? "extended" : null,
      boosters.multiplier !== null ? "multiplier" : null,
      boosters.jackpot !== null ? "jackpot" : null,
    ].filter(Boolean);
    return `Hold&Win OK | win ${kit().money(round.totalWin || 0)} | modes ${active.join("+") || "-"} | ${featureText(round)}`;
  }

  function livesText(round) {
    const respin = round.respin;
    if (!respin) return "-";
    return `${respin.totalRounds} lives | played ${respin.playedRounds} | held ${respin.holdReels?.length ?? 0}`;
  }

  function jackpotText(jackpot) {
    if (!jackpot || !Array.isArray(jackpot.values)) return "-";
    return `JP [G,Mj,mn,mi]: ${jackpot.values.join(", ")}`;
  }

  function featureText(round) {
    const respin = round.respin;
    if (!respin) return "base";
    return `feature win ${kit().money(respin.featureWin || 0)} | ${livesText(round)}`;
  }

  function isProgressCell(round, col, row) {
    const progress = round.progress || {};
    return Object.values(progress).some((entry) => {
      const pos = entry?.positions;
      if (!Array.isArray(pos)) return false;
      if (Array.isArray(pos[0])) {
        return pos.some(([pCol, pRow]) => pCol === col && pRow === row);
      }
      return pos[0] === col && pos[1] === row;
    });
  }

  function progressText(progress) {
    const mult = progress?.multiplierProgress?.current ?? 0;
    const extended = progress?.reelBoostProgress?.current ?? 0;
    const jackpot = progress?.jackpotProgress?.current ?? 0;
    return `MULT cup: ${mult} | EXTENDED cup: ${extended} | JACKPOT cup: ${jackpot}`;
  }

  function symbolMeta(id) {
    return SYMBOL_META[id] || { label: `SYM ${id}`, color: kit().colorForId(id) };
  }

  function readableTextColor(hex) {
    const normalized = hex.replace("#", "");
    const r = parseInt(normalized.slice(0, 2), 16);
    const g = parseInt(normalized.slice(2, 4), 16);
    const b = parseInt(normalized.slice(4, 6), 16);
    return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? "#111827" : "#f8fafc";
  }

  function mount(root) {
    kit().clear(root);
    root.className = "stage stage-line";
    root.innerHTML = `
      <div class="stage-line-layout">
        <div class="line-board" data-hw="board"></div>
        <div class="stage-hud">
          <div class="stage-stat"><span>Total Win</span><b data-hw="win">0.00</b></div>
          <div class="stage-stat"><span>Event</span><b data-hw="event">-</b></div>
          <div class="stage-stat"><span>Feature</span><b data-hw="feature">-</b></div>
          <div class="stage-stat"><span>Lives</span><b data-hw="lives">-</b></div>
          <div class="stage-stat"><span>Jackpot</span><b data-hw="jackpot">-</b></div>
          <div class="stage-stat"><span>Cups</span><code data-hw="progress">{}</code></div>
          <div class="stage-stat"><span>Boosters</span><code data-hw="boosters">{}</code></div>
          <div class="stage-notes"></div>
        </div>
      </div>`;
    els = {
      board: root.querySelector('[data-hw="board"]'),
      hudWin: root.querySelector('[data-hw="win"]'),
      hudEvent: root.querySelector('[data-hw="event"]'),
      hudFeature: root.querySelector('[data-hw="feature"]'),
      hudLives: root.querySelector('[data-hw="lives"]'),
      hudJackpot: root.querySelector('[data-hw="jackpot"]'),
      hudProgress: root.querySelector('[data-hw="progress"]'),
      hudBoosters: root.querySelector('[data-hw="boosters"]'),
    };
  }

  window.GameStages = window.GameStages || {};
  window.GameStages["triple-spirits"] = {
    mount,
    reset(history) {
      queue = queue.then(() => {
        if (!els || !history || !Array.isArray(history.grid)) return;
        grid = kit().clone(history.grid);
        renderBoard(history);
        setHud(history);
        window.StageBus.setStatus("idle", "hold & win idle");
        window.StageBus.note("init history loaded (grid col-major)", "ok");
      });
    },
    playRound(round) {
      queue = queue
        .then(() => replayRound(round))
        .catch((err) => {
          window.StageBus.note(`hold & win replay error: ${err.message}`, "err");
          window.StageBus.setStatus("fail", "replay error");
        });
    },
  };
})();
