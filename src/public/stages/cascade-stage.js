/**
 * Cascade (Avalanche) stage - tumble/cluster visualizer.
 *
 * Payload shape (cascade toRoundDTO / init history):
 *   steps: ISteps[]  where each step has
 *     reelsBefore/reelsAfter: (number|null)[][]  // [col][row]
 *     explosions: number[][]                     // [col,row] winning cells
 *     wins: Array<{ winAmount, positions, symbolId }>
 *     multipliers: Array<{ position:[col,row], value }>
 *   scatters: Array<{ positions, winAmount, count }>
 *   init history: { steps: [{ reelsAfter }] }
 *
 * Registered as window.GameStages.cascade.
 */
(() => {
  // CASCADE GAME SYMBOL MAP
  const SYMBOL_MAP = {
    0: "SCA",
    1: "SYM1",
    2: "SYM2",
    3: "SYM3",
    4: "SYM4",
    5: "SYM5",
    6: "SYM6",
    7: "SYM7",
    8: "SYM8",
    9: "SYM9",
    10: "SUSCA",
    11: "MLTP",
  };

  const T = { explode: 520, settle: 340, pause: 260 };

  const kit = () => window.StageKit;

  let els = null;
  let queue = Promise.resolve();
  let curGrid = [];

  function gridDims(grid) {
    const cols = grid.length;
    const rows = cols ? grid[0].length : 0;
    return { cols, rows };
  }

  function renderGrid(grid, multMap) {
    curGrid = grid;
    const { cols, rows } = gridDims(grid);
    kit().clear(els.board);
    els.board.style.gridTemplateColumns = `repeat(${cols}, var(--casc-cell))`;
    els.board.style.gridTemplateRows = `repeat(${rows}, var(--casc-cell))`;
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const id = grid[col][row];
        const cell = kit().el("div", "casc-cell");
        cell.dataset.cell = `${col}-${row}`;
        if (id === null || id === undefined) {
          cell.classList.add("is-empty");
        } else {
          const name = SYMBOL_MAP[id] || "";
          cell.style.setProperty("--sym", kit().colorForId(id));
          cell.innerHTML = `<span class="casc-sym">${id}</span>${
            name ? `<span class="casc-name">${name}</span>` : ""
          }`;
        }
        const mult = multMap && multMap[`${col}-${row}`];
        if (mult) {
          const badge = kit().el("div", "casc-mult");
          badge.textContent = "x" + mult;
          cell.appendChild(badge);
        }
        els.board.appendChild(cell);
      }
    }
  }

  function cellEl(col, row) {
    return els.board.querySelector(`[data-cell="${col}-${row}"]`);
  }

  function multMapOf(multipliers) {
    const map = {};
    for (const m of multipliers || []) {
      const [col, row] = m.position || [];
      if (col !== undefined) map[`${col}-${row}`] = m.value;
    }
    return map;
  }

  function setHud(patch) {
    if (patch.win !== undefined) els.hudWin.textContent = kit().money(patch.win);
    if (patch.step !== undefined) els.hudStep.textContent = patch.step;
    if (patch.event !== undefined) els.hudEvent.textContent = patch.event;
    if (patch.fs !== undefined) els.hudFs.textContent = patch.fs;
  }

  async function replayRound(round) {
    const steps = Array.isArray(round.steps) ? round.steps : [];
    window.StageBus.setStatus("busy", "cascading");
    // Round Win is the server's totalWin verbatim - the client never sums or
    // multiplies anything, it just animates and prints what GS returned.
    const total = kit().roundMoney(round.totalWin || 0);
    setHud({
      win: total,
      step: `0/${steps.length}`,
      event: round.winEventType || "-",
      fs: fsText(round),
    });

    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i];
      setHud({ step: `${i + 1}/${steps.length}` });

      const before = step.reelsBefore || step.reelsAfter || [];
      renderGrid(before, multMapOf(step.multipliers));

      const explosions = step.explosions || [];

      if (explosions.length) {
        for (const [col, row] of explosions) {
          const el = cellEl(col, row);
          if (el) el.classList.add("is-explode");
        }
        for (const w of step.wins || []) {
          if (w.winAmount > 0) {
            window.StageBus.note(
              `step ${i}: sym ${w.symbolId} x${(w.positions || []).length} -> +${kit().money(w.winAmount)}`,
              "ok",
            );
          }
        }
        await kit().sleep(T.explode);
      }

      // Post-tumble snapshot (symbols dropped in + fresh refills).
      renderGrid(step.reelsAfter || before, multMapOf(step.multipliers));
      await kit().sleep(explosions.length ? T.settle : T.pause);
    }

    for (const sc of round.scatters || []) {
      if (sc && sc.winAmount) {
        window.StageBus.note(`SCATTER x${sc.count} -> +${kit().money(sc.winAmount)}`, "warn");
      }
    }

    setHud({ win: total, fs: fsText(round) });
    window.StageBus.note(
      `round OK - totalWin ${kit().money(total)}${round.isCapped ? " CAPPED" : ""}`,
      "ok",
    );
    window.StageBus.setStatus("ok", "round OK");
  }

  function fsText(round) {
    const fs = round.freeSpin;
    if (!fs) return "-";
    const remaining = (fs.totalRounds ?? 0) - (fs.playedRounds ?? 0);
    let text = `${remaining}/${fs.totalRounds} kaldi | x${fs.globalMultiplier ?? 1}`;
    if (fs.extraRounds > 0) text += ` | +${fs.extraRounds}`;
    return text;
  }

  function mount(root) {
    kit().clear(root);
    root.className = "stage stage-cascade";
    root.innerHTML = `
      <div class="stage-cascade-layout">
        <div class="casc-board" data-casc="board"></div>
        <div class="stage-hud">
          <div class="stage-cheat">
            <label>Force
              <select class="form-select form-select-sm" data-casc="force">
                <option value="">off</option>
                <option value="scatter">scatter</option>
              </select>
            </label>
            <label>Seed
              <input
                class="form-control form-control-sm"
                data-casc="seed"
                type="number"
                step="1"
                placeholder="auto"
              />
            </label>
            <label>Stop Indices
              <input
                class="form-control form-control-sm"
                data-casc="stopIndices"
                type="text"
                placeholder="5,12,3,8,0,14"
              />
            </label>
            <small>Force outcome arar. Seed doldurursan ayni spin replay olur. Stop indices: virgülle ayrilmis col baslangiclari.</small>
          </div>
          <div class="stage-stat"><span>Round Win</span><b data-casc="win">0.00</b></div>
          <div class="stage-stat"><span>Step</span><b data-casc="step">-</b></div>
          <div class="stage-stat"><span>Event</span><b data-casc="event">-</b></div>
          <div class="stage-stat"><span>Free Spins</span><b data-casc="fs">-</b></div>
          <div class="stage-notes"></div>
        </div>
      </div>`;
    els = {
      board: root.querySelector('[data-casc="board"]'),
      hudWin: root.querySelector('[data-casc="win"]'),
      hudStep: root.querySelector('[data-casc="step"]'),
      hudEvent: root.querySelector('[data-casc="event"]'),
      hudFs: root.querySelector('[data-casc="fs"]'),
      force: root.querySelector('[data-casc="force"]'),
      seed: root.querySelector('[data-casc="seed"]'),
      stopIndices: root.querySelector('[data-casc="stopIndices"]'),
    };
    curGrid = [];
  }

  window.GameStages = window.GameStages || {};
  window.GameStages.cascade = {
    mount,
    reset(history) {
      queue = queue.then(() => {
        if (!els || !history) return;
        const first = history.steps && history.steps[0];
        const grid = first && (first.reelsAfter || first.reelsBefore);
        if (!Array.isArray(grid)) return;
        renderGrid(grid, {});
        window.StageBus.setStatus("idle", "idle reels");
        setHud({ win: 0, step: "-", event: "-", fs: "-" });
        window.StageBus.note("init grid yuklendi", "ok");
      });
    },
    playRound(round) {
      if (!round || !Array.isArray(round.steps)) return;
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
      if (force === "scatter") extra.force = force;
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
