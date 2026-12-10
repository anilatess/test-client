/**
 * Line stage - classic reel/payline visualizer.
 *
 * Payload shape (controller.toDTO / init history):
 *   reels: number[][]        // [reelIndex][rowIndex], symbol ids
 *   ws:    Array<{ positions, payout, line, symbol, temp }>
 *     - payline win: line >= 1, positions = row index per matched reel
 *     - scatter win: line === -1, positions = number[][] (per-row col ids)
 *
 * Winning cells stay highlighted in a loop until the next round/reset.
 * Registered as window.GameStages.line.
 */
(() => {
  // LINE GAME SYMBOL MAP
  const SYMBOL_MAP = {
    8: "SCA",
    9: "WLD",
    10: "BNS",
    7: "AN1",
    6: "AN2",
    5: "AN3",
    4: "AN4",
    3: "ACE",
    2: "KNG",
    1: "QUE",
    0: "JCK",
  };

  const T = { reveal: 120, win: 900, pause: 500 };
  // Loop cadence uses wall-clock time so it stays visible even at instant speed.
  const LOOP_MS = 850;

  const kit = () => window.StageKit;
  const rawSleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let reels = [];
  let els = null;
  let queue = Promise.resolve();
  let loopToken = null; // { cancelled } for the running highlight loop

  function dims() {
    const cols = reels.length;
    const rows = cols ? reels[0].length : 0;
    return { cols, rows };
  }

  function cellEl(col, row) {
    return els.board.querySelector(`[data-cell="${col}-${row}"]`);
  }

  function renderBoard() {
    const { cols, rows } = dims();
    kit().clear(els.board);
    els.board.style.gridTemplateColumns = `repeat(${cols}, var(--line-cell))`;
    els.board.style.gridTemplateRows = `repeat(${rows}, var(--line-cell))`;
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const id = reels[col][row];
        const name = SYMBOL_MAP[id] || "";
        const cell = kit().el("div", "line-cell");
        cell.dataset.cell = `${col}-${row}`;
        cell.style.setProperty("--sym", kit().colorForId(id));
        cell.innerHTML = `<span class="line-sym">${id}</span>${
          name ? `<span class="line-name">${name}</span>` : ""
        }`;
        els.board.appendChild(cell);
      }
    }
  }

  function setHud(patch) {
    if (patch.win !== undefined) els.hudWin.textContent = kit().money(patch.win);
    if (patch.event !== undefined) els.hudEvent.textContent = patch.event;
    if (patch.fs !== undefined) els.hudFs.textContent = patch.fs;
  }

  function clearHighlights() {
    if (!els) return;
    for (const el of els.board.querySelectorAll(".line-cell")) {
      el.classList.remove("is-win", "is-dim");
    }
    for (const pop of els.board.querySelectorAll(".line-win-pop")) pop.remove();
  }

  function stopHighlightLoop() {
    if (loopToken) loopToken.cancelled = true;
    loopToken = null;
    clearHighlights();
  }

  function isScatterWin(win) {
    return win.line === -1 || Array.isArray(win.positions?.[0]);
  }

  /** Applies a single win's highlight to the board (optionally a floating tag). */
  function highlightWin(win, withPop) {
    clearHighlights();
    for (const el of els.board.querySelectorAll(".line-cell")) el.classList.add("is-dim");

    if (isScatterWin(win)) {
      for (const el of els.board.querySelectorAll(".line-cell")) {
        const id = Number(el.querySelector(".line-sym").textContent);
        el.classList.toggle("is-dim", id !== win.symbol);
        if (id === win.symbol) el.classList.add("is-win");
      }
      return;
    }

    const len = win.positions.length;
    for (let reel = 0; reel < len; reel += 1) {
      const el = cellEl(reel, win.positions[reel]);
      if (el) {
        el.classList.remove("is-dim");
        el.classList.add("is-win");
      }
    }
    if (withPop) {
      const anchor = cellEl(0, win.positions[0]);
      if (anchor) {
        const pop = kit().el("div", "line-win-pop");
        pop.textContent = `line ${win.line} · +${kit().money(win.payout)}`;
        anchor.appendChild(pop);
      }
    }
  }

  /** Cycles through every win indefinitely until stopHighlightLoop() is called. */
  function startHighlightLoop(wins) {
    if (!wins.length) return;
    const token = { cancelled: false };
    loopToken = token;
    (async () => {
      let i = 0;
      while (!token.cancelled) {
        // Auto-stop if the board was swapped out (e.g. another game mounted).
        if (!els || !els.board.isConnected) break;
        highlightWin(wins[i % wins.length], true);
        i += 1;
        await rawSleep(LOOP_MS);
      }
    })();
  }

  async function replayRound(round) {
    stopHighlightLoop();
    reels = kit().clone(round.reels || []);
    renderBoard();
    window.StageBus.setStatus("busy", "revealing");
    setHud({ win: 0, event: round.winEventType || "-", fs: fsText(round) });
    await kit().sleep(T.pause);

    const ws = Array.isArray(round.ws) ? round.ws : [];
    let running = 0;

    for (const win of ws) {
      highlightWin(win, !isScatterWin(win));
      if (isScatterWin(win)) {
        const fs = win.temp?.awardedFreespin;
        window.StageBus.note(
          `SCATTER sym ${win.symbol} -> +${kit().money(win.payout)}${fs ? ` | +${fs} free spins` : ""}`,
          "warn",
        );
      } else {
        window.StageBus.note(
          `line ${win.line}: sym ${win.symbol} x${win.positions.length} -> +${kit().money(win.payout)}`,
          "ok",
        );
      }
      running += win.payout || 0;
      setHud({ win: running });
      await kit().sleep(T.win);
      await kit().sleep(T.pause);
    }

    const total = kit().roundMoney(round.totalWin || 0);
    setHud({ win: total, fs: fsText(round) });
    window.StageBus.setStatus(ws.length ? "ok" : "idle", ws.length ? "wins looping" : "no win");
    window.StageBus.note(
      `round OK - totalWin ${kit().money(total)}${round.nextAction ? ` | next: ${round.nextAction}` : ""}`,
      ws.length ? "ok" : "",
    );

    // Keep the wins visible in a loop until the state changes.
    startHighlightLoop(ws);
  }

  function fsText(round) {
    const fs = round.freeSpin;
    if (!fs) return "-";
    const remaining = (fs.totalRounds ?? 0) - (fs.playedRounds ?? 0);
    let text = `${remaining}/${fs.totalRounds} kaldi | feature ${kit().money(fs.featureWin || 0)}`;
    if (fs.extraRounds > 0) text += ` | +${fs.extraRounds}`;
    return text;
  }

  function mount(root) {
    stopHighlightLoop();
    kit().clear(root);
    root.className = "stage stage-line";
    root.innerHTML = `
      <div class="stage-line-layout">
        <div class="line-board" data-line="board"></div>
        <div class="stage-hud">
          <div class="stage-cheat">
            <label>Force
              <select class="form-select form-select-sm" data-line="force">
                <option value="">off</option>
                <option value="scatter">scatter</option>
                <option value="bonus">bonus</option>
              </select>
            </label>
            <label>Seed
              <input
                class="form-control form-control-sm"
                data-line="seed"
                type="number"
                step="1"
                placeholder="auto"
              />
            </label>
            <label>Stop Indices
              <input
                class="form-control form-control-sm"
                data-line="stopIndices"
                type="text"
                placeholder="5,12,3"
              />
            </label>
            <small>Force outcome arar. Seed doldurursan ayni spin replay olur. Stop indices: virgülle ayrilmis reel baslangiclari.</small>
          </div>
          <div class="stage-stat"><span>Total Win</span><b data-line="win">0.00</b></div>
          <div class="stage-stat"><span>Event</span><b data-line="event">-</b></div>
          <div class="stage-stat"><span>Free Spins</span><b data-line="fs">-</b></div>
          <div class="stage-notes"></div>
        </div>
      </div>`;
    els = {
      board: root.querySelector('[data-line="board"]'),
      hudWin: root.querySelector('[data-line="win"]'),
      hudEvent: root.querySelector('[data-line="event"]'),
      hudFs: root.querySelector('[data-line="fs"]'),
      force: root.querySelector('[data-line="force"]'),
      seed: root.querySelector('[data-line="seed"]'),
      stopIndices: root.querySelector('[data-line="stopIndices"]'),
    };
    reels = [];
  }

  window.GameStages = window.GameStages || {};
  window.GameStages.line = {
    mount,
    reset(history) {
      queue = queue.then(() => {
        stopHighlightLoop();
        if (!els || !history || !Array.isArray(history.reels)) return;
        reels = kit().clone(history.reels);
        renderBoard();
        window.StageBus.setStatus("idle", "idle reels");
        setHud({ win: 0, event: "-", fs: "-" });
        window.StageBus.note("init reels yuklendi", "ok");
      });
    },
    playRound(round) {
      if (!round || !Array.isArray(round.reels)) return;
      queue = queue
        .then(() => replayRound(round))
        .catch((err) => {
          window.StageBus.note(`replay hatasi: ${err.message}`, "err");
          window.StageBus.setStatus("fail", "replay error");
        });
    },
    getSpinInput() {
      const extra = {};
      const force = els?.force?.value;
      if (force === "scatter" || force === "bonus") extra.force = force;
      const seedRaw = els?.seed?.value?.trim();
      if (seedRaw) {
        const seed = Number(seedRaw);
        if (Number.isInteger(seed)) extra.seed = seed;
      }
      const stopRaw = els?.stopIndices?.value?.trim();
      if (stopRaw) {
        const indices = stopRaw.split(",").map(Number).filter(Number.isInteger);
        if (indices.length > 0) extra.stopIndices = indices;
      }
      return extra;
    },
  };
})();
