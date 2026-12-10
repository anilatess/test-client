/**
 * Flow (Bloom Shot) stage - reference client for the flow wire protocol (v3).
 *
 * The protocol is now SLIM: each SpinStep carries only the animation events the
 * client asked for - petal transfers (`t`), blooms (`b`) and refills (`ns`) plus
 * the step win. This client DERIVES the rest itself from the spin-start grid:
 *   1. apply transfers (t)         -> petal counts change
 *   2. blooms (b)                  -> full bloom win pops (applied multiplier)
 *   3. multiplier tiles (m)        -> place/spill tile values onto the layer
 *   4. removals                    -> full blooms / 0-petal flowers / empty wilds go
 *   5. gravity                     -> survivors fall to the bottom of each reel
 *   6. refill (ns)                 -> new symbols drop into the emptied top cells
 *
 * The positional multiplier layer is AUTHORITATIVE from the server: each step's
 * `m` carries, per bloom, the resulting per-tile totals (tile values are RNG, so
 * the client cannot derive them - it just paints what `m` says). The layer is
 * positional (persists across removals/gravity), resets per spin in base and is
 * carried forward from `freeSpin.multipliers` in Free Spins. Wins are
 * authoritative from `b`/`win`, never re-derived.
 *
 * Coordinates are reel-major: pos = reel * ROWS + row; grids are g[reel][row]
 * with shape [COLS][ROWS].
 *
 * Registered as window.GameStages.flow.
 */
(() => {
  const ROWS = 5;
  const COLS = 6;
  const MAX_PETALS = 8;
  const SCATTER = 9;
  const WILD = 10;

  const COLORS = {
    1: { name: "Scarlet", hex: "#ef233c" },
    2: { name: "Indigo", hex: "#4361ee" },
    3: { name: "Magenta", hex: "#e14fd0" },
    4: { name: "Gold", hex: "#f4c430" },
    5: { name: "Violet", hex: "#9d4edd" },
    6: { name: "Crimson", hex: "#a4133c" },
    7: { name: "Teal", hex: "#2ec4b6" },
    8: { name: "Amber", hex: "#fb8500" },
  };

  // Animation timings (ms) at 1x speed.
  const T = { transfer: 240, bloom: 550, tile: 320, remove: 320, drop: 380, pause: 140 };

  const kit = () => window.StageKit;
  const speed = () => window.StageConfig.speed;

  // Internal state is reel-major to mirror the wire grids: grid[reel][row].
  let grid = emptyGrid();
  let mults = zeros();
  let queue = Promise.resolve();
  let els = null;

  function zeros() {
    return Array.from({ length: COLS }, () => Array.from({ length: ROWS }, () => 0));
  }
  function emptyGrid() {
    return Array.from({ length: COLS }, () => Array.from({ length: ROWS }, () => 0));
  }
  function clone(x) {
    return JSON.parse(JSON.stringify(x));
  }
  function hasMultipliers(matrix) {
    return Array.isArray(matrix) && matrix.some((reel) => reel?.some((value) => value > 0));
  }
  /** Reel-major decode: pos = reel * ROWS + row -> [reel, row]. */
  function idx2pos(p) {
    return [Math.floor(p / ROWS), p % ROWS];
  }
  function isFlower(cell) {
    return cell !== 0 && cell.length === 2 && cell[0] !== WILD;
  }
  function isWild(cell) {
    return cell !== 0 && cell[0] === WILD;
  }
  function isScatter(cell) {
    return cell !== 0 && cell[0] === SCATTER;
  }
  function roundMoney(v) {
    return Number(v.toFixed(2));
  }
  function fmt(v) {
    return roundMoney(v).toFixed(2);
  }
  function fmtMult(v) {
    return String(roundMoney(v));
  }
  function sleep(ms) {
    return kit().sleep(ms);
  }

  // ---------------------------------------------------------------- render
  /** DOM is laid out row-major (row * COLS + reel); state is reel-major. */
  function cellEl(reel, row) {
    return els.board.children[row * COLS + reel];
  }

  function renderCell(reel, row) {
    const el = cellEl(reel, row);
    const cell = grid[reel][row];
    const mult = mults[reel][row];
    el.className = "bloom-cell";
    el.innerHTML = "";
    el.style.removeProperty("--flower");
    el.style.removeProperty("--fill");

    if (cell !== 0) {
      if (isScatter(cell)) {
        el.classList.add("is-scatter");
        el.innerHTML = '<div class="bloom-symbol">&#9733;</div><div class="bloom-tag">SC</div>';
      } else if (isWild(cell)) {
        el.classList.add("is-wild");
        const dots = cell[1]
          .map((code) => `<i style="background:${COLORS[code].hex}"></i>`)
          .join("");
        el.innerHTML = `<div class="bloom-symbol">W</div><div class="bloom-wild-dots">${dots}</div>`;
      } else {
        const [code, petals] = cell;
        el.classList.add("is-flower");
        el.style.setProperty("--flower", COLORS[code].hex);
        el.style.setProperty("--fill", String(petals / MAX_PETALS));
        el.innerHTML = `<div class="bloom-petals">${petals}</div><div class="bloom-tag">${COLORS[code].name.slice(0, 3)}</div>`;
      }
    }

    if (mult > 0) {
      const badge = document.createElement("div");
      badge.className = "bloom-mult";
      badge.textContent = "x" + fmtMult(mult);
      el.appendChild(badge);
    }
  }

  function renderBoard() {
    for (let reel = 0; reel < COLS; reel += 1)
      for (let row = 0; row < ROWS; row += 1) renderCell(reel, row);
  }

  function setHud(patch) {
    if (patch.win !== undefined) els.hudWin.textContent = fmt(patch.win);
    if (patch.scatters !== undefined) els.hudScatters.textContent = patch.scatters;
    if (patch.step !== undefined) els.hudStep.textContent = patch.step;
    if (patch.fs !== undefined) els.hudFs.textContent = patch.fs;
  }

  function note(msg, kind) {
    window.StageBus.note(msg, kind);
  }

  function centerOf(reel, row) {
    const cell = cellEl(reel, row).getBoundingClientRect();
    const board = els.board.getBoundingClientRect();
    return [cell.left - board.left + cell.width / 2, cell.top - board.top + cell.height / 2];
  }

  // ---------------------------------------------------------------- phases
  async function flyPetal(waypoints, colorHex) {
    if (speed() <= 0) return;
    const dot = document.createElement("div");
    dot.className = "bloom-fly";
    dot.style.background = colorHex;
    const [x0, y0] = waypoints[0];
    dot.style.transform = `translate(${x0}px, ${y0}px)`;
    els.board.appendChild(dot);
    dot.getBoundingClientRect();

    const legMs = (T.transfer * speed()) / (waypoints.length - 1);
    dot.style.transition = `transform ${legMs}ms linear`;
    for (let i = 1; i < waypoints.length; i += 1) {
      const [x, y] = waypoints[i];
      dot.style.transform = `translate(${x}px, ${y}px)`;
      await new Promise((r) => setTimeout(r, legMs));
    }
    dot.remove();
  }

  // Petal flows. Mutates the live grid petal counts as each transfer resolves;
  // the derived removal/gravity phases below depend on these updated counts.
  async function phaseTransfers(step) {
    for (const t of step.t) {
      const [from, to, amount] = t;
      const path = t[3] || [];
      const [fReel, fRow] = idx2pos(from);
      const [tReel, tRow] = idx2pos(to);
      const src = grid[fReel][fRow];
      const dst = grid[tReel][tRow];
      const colorHex = isFlower(dst) ? COLORS[dst[0]].hex : "#ffffff";

      const waypoints = [centerOf(fReel, fRow)];
      for (const wp of path) {
        const [reel, row] = idx2pos(wp);
        waypoints.push(centerOf(reel, row));
      }
      waypoints.push(centerOf(tReel, tRow));

      cellEl(fReel, fRow).classList.add("is-source");
      await flyPetal(waypoints, colorHex);
      cellEl(fReel, fRow).classList.remove("is-source");

      if (isFlower(dst)) {
        if (isWild(src)) {
          const i = src[1].indexOf(dst[0]);
          if (i !== -1) src[1].splice(i, 1);
          dst[1] += 1;
        } else if (isFlower(src)) {
          src[1] -= amount;
          dst[1] += amount;
        }
        renderCell(fReel, fRow);
        renderCell(tReel, tRow);
      }
    }
  }

  async function phaseBlooms(step) {
    if (step.b.length === 0) return;
    for (const [pos, mult, win] of step.b) {
      const [reel, row] = idx2pos(pos);
      const el = cellEl(reel, row);
      el.classList.add("is-bloom");
      const pop = document.createElement("div");
      pop.className = "bloom-win-pop";
      pop.textContent = `+${fmt(win)}` + (mult > 1 ? ` (x${fmtMult(mult)})` : "");
      el.appendChild(pop);
    }
    await sleep(T.bloom);
  }

  // Places the server's multiplier tiles. Each `m` entry is just the affected
  // cells: [[pos, newTotal], ...] with the bloom cell FIRST. The layer is
  // authoritative: we write the totals into `mults` and paint. The drawn tile
  // value (for the pop) is derived from the bloom cell delta before writing.
  async function phaseMultipliers(step) {
    const tiles = step.m || [];
    if (tiles.length === 0) return;
    for (const affected of tiles) {
      if (affected.length === 0) continue;
      const [tilePos, bloomTotal] = affected[0];
      const [tReel, tRow] = idx2pos(tilePos);
      const tileValue = bloomTotal - mults[tReel][tRow]; // delta = drawn full value

      for (const [pos, newTotal] of affected) {
        const [reel, row] = idx2pos(pos);
        mults[reel][row] = newTotal;
        renderCell(reel, row);
      }

      const el = cellEl(tReel, tRow);
      el.classList.add("is-tiled");
      const pop = document.createElement("div");
      pop.className = "bloom-tile-pop";
      pop.textContent = "x" + fmtMult(tileValue);
      el.appendChild(pop);
      await sleep(T.tile);
      el.classList.remove("is-tiled");
      pop.remove();
    }
  }

  // Derives which cells dissolve this step (was the wire's `x`): full blooms
  // (petals === MAX), spent flowers (0 petals) and emptied wilds. Scatters stay.
  // Must run AFTER transfers so petal counts are final.
  function deriveRemovals() {
    const removed = [];
    for (let reel = 0; reel < COLS; reel += 1) {
      for (let row = 0; row < ROWS; row += 1) {
        const cell = grid[reel][row];
        if (cell === 0) continue;
        if (isWild(cell)) {
          if (cell[1].length === 0) removed.push([reel, row]);
        } else if (isFlower(cell)) {
          if (cell[1] >= MAX_PETALS || cell[1] <= 0) removed.push([reel, row]);
        }
      }
    }
    return removed;
  }

  async function phaseRemoval(removed) {
    if (removed.length === 0) return false;
    for (const [reel, row] of removed) cellEl(reel, row).classList.add("is-removing");
    await sleep(T.remove);
    for (const [reel, row] of removed) grid[reel][row] = 0;
    renderBoard();
    return true;
  }

  // Derives gravity (survivors fall to the bottom of each reel) and applies the
  // explicit refills (step.ns) into the emptied top cells, then animates both.
  // Replaces the old snap-to-g/ml + explicit gm path.
  async function phaseGravityRefill(step) {
    const offsets = {}; // `${reel}:${row}` -> rows dropped (for the translateY anim)

    for (let reel = 0; reel < COLS; reel += 1) {
      // Survivors, top-to-bottom, with their original rows.
      const survivors = [];
      const survivorRows = [];
      for (let row = 0; row < ROWS; row += 1) {
        if (grid[reel][row] !== 0) {
          survivors.push(grid[reel][row]);
          survivorRows.push(row);
        }
      }

      const newReel = Array.from({ length: ROWS }, () => 0);
      const startRow = ROWS - survivors.length;

      // Fallen survivors keep their order and pack against the bottom.
      for (let i = 0; i < survivors.length; i += 1) {
        const newRow = startRow + i;
        newReel[newRow] = survivors[i];
        if (newRow !== survivorRows[i]) offsets[`${reel}:${newRow}`] = newRow - survivorRows[i];
      }

      // Refills fill the emptied top cells in arrival order (ns[reel][0] = top).
      const incoming = (step.ns && step.ns[reel]) || [];
      for (let i = 0; i < incoming.length; i += 1) {
        newReel[i] = clone(incoming[i]);
        offsets[`${reel}:${i}`] = incoming.length - i;
      }

      grid[reel] = newReel;
    }

    renderBoard();

    if (speed() > 0 && Object.keys(offsets).length > 0) {
      const cellH = els.board.children[0].getBoundingClientRect().height + 6;
      for (const key of Object.keys(offsets)) {
        const [reel, row] = key.split(":").map(Number);
        const drop = offsets[key];
        if (drop <= 0) continue;
        const el = cellEl(reel, row);
        el.style.transition = "none";
        el.style.transform = `translateY(${-drop * cellH}px)`;
        el.getBoundingClientRect();
        el.style.transition = `transform ${T.drop * speed()}ms cubic-bezier(.25,.9,.4,1.15)`;
        el.style.transform = "translateY(0)";
      }
      await sleep(T.drop + 60);
      for (const el of els.board.children) {
        el.style.removeProperty("transition");
        el.style.removeProperty("transform");
      }
    }
  }

  // ---------------------------------------------------------------- rounds
  async function replayRound(round) {
    grid = clone(round.grid);
    // Base/buy-feature entries start with no persistent multipliers.
    // Free Spins normally continue from the stage's current layer; if the stage
    // has no layer (manual replay/reconnect/cleared state), use the response's
    // authoritative multipliers so the persistent layer never visually vanishes.
    if (round.clientAction !== "freeSpin") {
      mults = zeros();
    } else if (!hasMultipliers(mults) && hasMultipliers(round.freeSpin?.multipliers)) {
      mults = clone(round.freeSpin.multipliers);
    }
    renderBoard();
    window.StageBus.setStatus("busy", "replaying...");

    let accumulated = 0;
    setHud({ win: 0, scatters: round.scatters?.length ?? "-", step: `0/${round.steps.length}` });
    updateFsHud(round);
    await sleep(T.pause);

    for (let i = 0; i < round.steps.length; i += 1) {
      const step = round.steps[i];
      setHud({ step: `${i + 1}/${round.steps.length}` });

      await phaseTransfers(step);
      await phaseBlooms(step);
      await phaseMultipliers(step);
      await phaseRemoval(deriveRemovals());
      await phaseGravityRefill(step);

      accumulated += step.win;
      setHud({ win: accumulated });
      window.StageBus.setStatus("ok", `step ${i + 1}/${round.steps.length}`);
      await sleep(T.pause);
    }

    // Server is authoritative for the total - just display it, no reconciliation.
    const total = roundMoney(round.totalWin || 0);
    setHud({ win: total });
    note(
      `round OK - totalWin ${fmt(total)}${round.scatterWin ? ` (scatter +${fmt(round.scatterWin)})` : ""}`,
      "ok",
    );
    window.StageBus.setStatus("ok", `totalWin ${fmt(total)}`);
    if (round.isCapped) note("WIN CAP! feature 15.000x tavanina ulasti", "warn");
    if (round.freeSpin?.multipliers) {
      mults = clone(round.freeSpin.multipliers);
      renderBoard();
    }
  }

  function updateFsHud(round) {
    const fs = round.freeSpin;
    if (!fs) {
      setHud({ fs: "-" });
      return;
    }
    const remaining = fs.totalRounds - fs.playedRounds;
    let text = `${remaining}/${fs.totalRounds} kaldi | feature ${fmt(fs.featureWin)}`;
    if (fs.extraRounds > 0) text += ` | RETRIGGER +${fs.extraRounds}`;
    setHud({ fs: text });
  }

  // ---------------------------------------------------------------- mount
  function mount(root) {
    window.StageKit.clear(root);
    root.className = "stage stage-flow";
    root.innerHTML = `
      <div class="stage-flow-layout">
        <div class="bloom-board" data-flow="board"></div>
        <div class="stage-hud">
          <div class="stage-cheat">
            <label>Force
              <select class="form-select form-select-sm" data-flow="force">
                <option value="">off</option>
                <option value="scatter">scatter</option>
              </select>
            </label>
            <label>Seed
              <input
                class="form-control form-control-sm"
                data-flow="seed"
                type="number"
                step="1"
                placeholder="auto"
              />
            </label>
            <label>Stop Indices
              <input
                class="form-control form-control-sm"
                data-flow="stopIndices"
                type="text"
                placeholder="5,12,3,8,0,14"
              />
            </label>
            <small>Force outcome arar. Seed doldurursan ayni spin replay olur. Stop indices: virgülle ayrilmis col baslangiclari.</small>
          </div>
          <div class="stage-stat"><span>Round Win</span><b data-flow="win">0.00</b></div>
          <div class="stage-stat"><span>Scatters</span><b data-flow="scatters">-</b></div>
          <div class="stage-stat"><span>Step</span><b data-flow="step">-</b></div>
          <div class="stage-stat"><span>Free Spins</span><b data-flow="fs">-</b></div>
          <div class="stage-notes"></div>
        </div>
      </div>`;
    els = {
      board: root.querySelector('[data-flow="board"]'),
      hudWin: root.querySelector('[data-flow="win"]'),
      hudScatters: root.querySelector('[data-flow="scatters"]'),
      hudStep: root.querySelector('[data-flow="step"]'),
      hudFs: root.querySelector('[data-flow="fs"]'),
      force: root.querySelector('[data-flow="force"]'),
      seed: root.querySelector('[data-flow="seed"]'),
      stopIndices: root.querySelector('[data-flow="stopIndices"]'),
    };
    for (let i = 0; i < ROWS * COLS; i += 1) {
      els.board.appendChild(window.StageKit.el("div", "bloom-cell"));
    }
    grid = emptyGrid();
    mults = zeros();
    renderBoard();
  }

  window.GameStages = window.GameStages || {};
  window.GameStages.flow = {
    mount,
    reset(history) {
      queue = queue.then(() => {
        if (!els || !history || !history.grid) return;
        grid = clone(history.grid);
        mults = history.freeSpin?.multipliers ? clone(history.freeSpin.multipliers) : zeros();
        renderBoard();
        window.StageBus.setStatus("idle", "hazir");
        setHud({ win: 0, scatters: "-", step: "-", fs: "-" });
        note("init grid yuklendi", "ok");
      });
    },
    playRound(round) {
      if (!round || !round.grid) return;
      queue = queue
        .then(() => replayRound(round))
        .catch((err) => {
          note(`replay hatasi: ${err.message}`, "err");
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
