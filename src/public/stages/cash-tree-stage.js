/**
 * Cash Tree — server-authoritative visualizer (outcomes[] protocol).
 */
(() => {
  const SYMBOL_META = {
    0: { label: "L1" },
    1: { label: "L2" },
    2: { label: "L3" },
    3: { label: "L4" },
    4: { label: "M1" },
    5: { label: "H1" },
    6: { label: "H2" },
    7: { label: "7" },
    8: { label: "WLD" },
    9: { label: "COIN" },
    10: { label: "BELL" },
  };

  const T = { step: 700, pause: 400 };
  const LOOP_MS = 900;

  const kit = () => window.StageKit;
  const rawSleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let reels = [];
  let els = null;
  let queue = Promise.resolve();
  let loopToken = null;
  let highlightSteps = [];

  function num(v) {
    if (v == null) return 0;
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string") {
      const n = Number(v);
      return Number.isFinite(n) ? n : 0;
    }
    if (typeof v === "object" && v !== null && "$numberDecimal" in v) {
      return num(v.$numberDecimal);
    }
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }

  function money(v) {
    return kit().money(num(v));
  }

  function roundMoney(v) {
    return kit().roundMoney(num(v));
  }

  function isCashTreeRound(round) {
    return Array.isArray(round?.outcomes);
  }

  /** Server board is reel-major: reels[col][row]. */
  function normalizeReels(raw) {
    if (!Array.isArray(raw) || raw.length === 0) return [];

    const first = raw[0];
    if (!Array.isArray(first)) return [];

    // Row-major fallback: 3 rows × 5 cols
    if (raw.length === 3 && first.length === 5) {
      const rows = raw.length;
      const cols = first.length;
      const out = [];
      for (let col = 0; col < cols; col += 1) {
        const column = [];
        for (let row = 0; row < rows; row += 1) {
          column.push(num(raw[row][col]));
        }
        out.push(column);
      }
      return out;
    }

    return raw.map((col) => (Array.isArray(col) ? col.map((id) => num(id)) : []));
  }

  function primaryReelsFromRound(round) {
    if (!isCashTreeRound(round)) {
      return normalizeReels(round?.reels);
    }
    for (let i = round.outcomes.length - 1; i >= 0; i -= 1) {
      const board = round.outcomes[i]?.reels;
      if (Array.isArray(board) && board.length > 0) {
        return normalizeReels(board);
      }
    }
    return [];
  }

  function dims() {
    const cols = reels.length;
    const rows = cols ? reels[0].length : 0;
    return { cols, rows };
  }

  function cellEl(col, row) {
    return els.board.querySelector(`[data-cell="${col}-${row}"]`);
  }

  function renderBoard() {
    if (!els?.board) return;
    const { cols, rows } = dims();
    kit().clear(els.board);
    els.board.className = "line-board";
    if (!cols || !rows) {
      els.board.innerHTML =
        '<div class="stage-note">no reels yet (buy feature or waiting for spin)</div>';
      return;
    }
    els.board.style.display = "grid";
    els.board.style.gridTemplateColumns = `repeat(${cols}, var(--line-cell))`;
    els.board.style.gridTemplateRows = `repeat(${rows}, var(--line-cell))`;
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const id = reels[col][row];
        const meta = SYMBOL_META[id] || { label: "" };
        const cell = kit().el("div", "line-cell");
        cell.dataset.cell = `${col}-${row}`;
        cell.style.setProperty("--sym", kit().colorForId(id));
        if (id === 9) cell.classList.add("ct-coin");
        if (id === 10) cell.classList.add("ct-bell");
        if (id === 8) cell.classList.add("ct-wild");
        cell.innerHTML = `<span class="line-sym">${id}</span><span class="line-name">${meta.label}</span>`;
        els.board.appendChild(cell);
      }
    }
  }

  function setHud(patch) {
    if (!els) return;
    if (patch.win !== undefined) els.hudWin.textContent = money(patch.win);
    if (patch.event !== undefined) els.hudEvent.textContent = patch.event;
    if (patch.cup !== undefined) els.hudCup.textContent = patch.cup;
    if (patch.session !== undefined) els.hudSession.textContent = patch.session;
    if (patch.action !== undefined) els.hudAction.textContent = patch.action;
  }

  function cupText(state) {
    if (!state) return "-";
    return state.cupFilled ? "filled" : "empty";
  }

  function sessionText(session) {
    if (!session) return "-";
    const played = num(session.spinsPlayed);
    return `${played}/5 | tier ${session.buyTier ?? "-"} | var ${session.stripVariantId ?? "-"} | acc ${money(session.accumulatedWin)}`;
  }

  function clearHighlights() {
    if (!els?.board) return;
    for (const el of els.board.querySelectorAll(".line-cell")) {
      el.classList.remove("is-win", "is-dim", "is-trigger", "is-wild-col");
    }
    for (const pop of els.board.querySelectorAll(".line-win-pop")) pop.remove();
  }

  function stopHighlightLoop() {
    if (loopToken) loopToken.cancelled = true;
    loopToken = null;
    clearHighlights();
  }

  function buildHighlightSteps(outcome) {
    const steps = [];
    if (!outcome) return steps;

    for (const w of outcome.lineWins || []) {
      if (!Array.isArray(w.positions) || w.positions.length === 0) continue;
      steps.push({
        kind: "line",
        label: `line ${num(w.lineIndex) + 1} · sym ${w.symbolId} · +${money(w.payout)}`,
        cells: w.positions.map((row, reel) => ({ reel, row: num(row) })),
      });
    }

    if (num(outcome.scatterWin) > 0 && Array.isArray(outcome.scatterPositions)) {
      steps.push({
        kind: "scatter",
        label: `scatter x${num(outcome.scatterCount)} · +${money(outcome.scatterWin)}`,
        cells: outcome.scatterPositions.map((p) => ({
          reel: num(p.reel),
          row: num(p.row),
        })),
      });
    }

    for (const wr of outcome.wildReels || []) {
      if (!wr.expanded) continue;
      const cells = [];
      const { rows } = dims();
      const reel = num(wr.reel);
      for (let row = 0; row < rows; row += 1) {
        cells.push({ reel, row });
      }
      steps.push({
        kind: "wild",
        label: `wild reel ${reel + 1} x${num(wr.multiplier)}`,
        cells,
      });
    }

    return steps;
  }

  function applyHighlightStep(step, withPop) {
    clearHighlights();
    for (const el of els.board.querySelectorAll(".line-cell")) el.classList.add("is-dim");
    for (const { reel, row } of step.cells) {
      const el = cellEl(reel, row);
      if (!el) continue;
      el.classList.remove("is-dim");
      el.classList.add(step.kind === "wild" ? "is-wild-col" : "is-win");
    }
    if (withPop && step.cells[0]) {
      const anchor = cellEl(step.cells[0].reel, step.cells[0].row);
      if (anchor) {
        const pop = kit().el("div", "line-win-pop");
        pop.textContent = step.label;
        anchor.appendChild(pop);
      }
    }
  }

  function markCoinTrigger(trigger) {
    if (!trigger) return;
    const el = cellEl(num(trigger.reel), num(trigger.row));
    if (el) el.classList.add("is-trigger");
  }

  function startHighlightLoop(steps) {
    if (!steps.length) return;
    const token = { cancelled: false };
    loopToken = token;
    (async () => {
      let i = 0;
      while (!token.cancelled) {
        if (!els?.board?.isConnected) break;
        applyHighlightStep(steps[i % steps.length], true);
        i += 1;
        await rawSleep(LOOP_MS);
      }
    })();
  }

  async function replayOutcome(outcome) {
    reels = normalizeReels(outcome.reels);
    renderBoard();
    markCoinTrigger(outcome.type === "coin_feature" ? outcome.trigger : null);

    const typeLabel =
      outcome.type === "coin_feature"
        ? `coin feature (pool ${outcome.poolId})`
        : outcome.type === "free_spin"
          ? `free spin #${num(outcome.spinIndex)}`
          : "base";

    window.StageBus.note(`${typeLabel} · screen win ${money(outcome.win)}`, "ok");

    const steps = buildHighlightSteps(outcome);
    for (const step of steps) {
      applyHighlightStep(step, true);
      window.StageBus.note(step.label, step.kind === "scatter" ? "warn" : "ok");
      await kit().sleep(T.step);
      await kit().sleep(T.pause);
    }

    return steps;
  }

  async function replayRound(round) {
    if (!round || typeof round !== "object") {
      window.StageBus.note("empty round", "err");
      return;
    }

    if (!isCashTreeRound(round)) {
      window.StageBus.note("missing outcomes[] — paste full GS data object", "err");
      return;
    }

    stopHighlightLoop();
    window.StageBus.setStatus("busy", "cash tree");

    const cup = round.coinBowlState;
    setHud({
      win: 0,
      event: round.winEventType || "-",
      cup: cup ? `${cup.cupBefore ? "filled" : "empty"} → ${cupText(cup)}` : "-",
      session: sessionText(round.freeSpinSession),
      action: `${round.clientAction ?? "-"} → ${round.nextAction ?? "-"}`,
    });

    await kit().sleep(T.pause);

    if (round.clientAction === "buyFeature" && round.outcomes.length === 0) {
      reels = [];
      renderBoard();
      const session = round.freeSpinSession;
      window.StageBus.note(
        `buy feature ${session?.buyTier ?? "?"} — ${session?.wildCount ?? "?"} wild cols`,
        "warn",
      );
      setHud({ win: money(round.totalWin) });
      window.StageBus.setStatus("ok", "next: freeSpin");
      return;
    }

  let running = 0;
    highlightSteps = [];
    for (const outcome of round.outcomes) {
      const steps = await replayOutcome(outcome);
      if (steps.length) highlightSteps = steps;
      running = roundMoney(running + num(outcome.win));
      setHud({ win: running });
    }

    if (highlightSteps.length === 0 && round.outcomes[0]) {
      highlightSteps = buildHighlightSteps(round.outcomes[round.outcomes.length - 1]);
    }

    const total = roundMoney(round.totalWin);
    setHud({
      win: total,
      cup: cup ? cupText(cup) : "-",
      session: sessionText(round.freeSpinSession),
      event: round.winEventType || "-",
    });

    window.StageBus.note(
      `round OK · totalWin ${money(total)}${round.capped ? " (capped)" : ""} · next ${round.nextAction}`,
      "ok",
    );
    window.StageBus.setStatus("ok", highlightSteps.length ? "wins looping" : "idle");
    startHighlightLoop(highlightSteps);
  }

  function resetFromHistory(history) {
    stopHighlightLoop();
    if (!history) {
      reels = [];
      renderBoard();
      setHud({ win: 0, event: "-", cup: "-", session: "-", action: "-" });
      return;
    }

    reels = primaryReelsFromRound(history);
    renderBoard();

    setHud({
      win: money(history.totalWin),
      event: history.winEventType || "-",
      cup: cupText(history.coinBowlState),
      session: sessionText(history.freeSpinSession),
      action: history.nextAction ? `next: ${history.nextAction}` : "-",
    });

    const lastOutcome = history.outcomes?.[history.outcomes.length - 1];
    highlightSteps = buildHighlightSteps(lastOutcome);
    if (highlightSteps.length) startHighlightLoop(highlightSteps);
    window.StageBus.setStatus("idle", reels.length ? "history" : "no grid in history");
  }

  function mount(root) {
    stopHighlightLoop();
    kit().clear(root);
    root.className = "stage stage-line stage-cash-tree";
    root.innerHTML = `
      <div class="stage-line-layout">
        <div class="line-board" data-ct="board"></div>
        <div class="stage-hud">
          <div class="stage-stat"><span>Total Win</span><b data-ct="win">0.00</b></div>
          <div class="stage-stat"><span>Event</span><b data-ct="event">-</b></div>
          <div class="stage-stat"><span>Cup</span><b data-ct="cup">-</b></div>
          <div class="stage-stat"><span>Buy FS session</span><b data-ct="session">-</b></div>
          <div class="stage-stat"><span>Flow</span><b data-ct="action">-</b></div>
          <div class="stage-notes"></div>
        </div>
      </div>`;
    els = {
      board: root.querySelector('[data-ct="board"]'),
      hudWin: root.querySelector('[data-ct="win"]'),
      hudEvent: root.querySelector('[data-ct="event"]'),
      hudCup: root.querySelector('[data-ct="cup"]'),
      hudSession: root.querySelector('[data-ct="session"]'),
      hudAction: root.querySelector('[data-ct="action"]'),
    };
    reels = [];
    renderBoard();
  }

  window.GameStages = window.GameStages || {};
  window.GameStages["cash-tree"] = {
    mount,
    reset(history) {
      queue = queue.then(() => resetFromHistory(history));
    },
    playRound(round) {
      if (!round) return;
      queue = queue
        .then(() => replayRound(round))
        .catch((err) => {
          window.StageBus.note(`replay: ${err.message}`, "err");
          window.StageBus.setStatus("fail", "replay error");
        });
    },
    isCashTreeRound,
  };
})();