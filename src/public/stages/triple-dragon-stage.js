(() => {
  const T = { reveal: 120, win: 700, pause: 350 };
  const kit = () => window.StageKit;
  const SYMBOL_META = {
    0: { label: "TEN", color: "#facc15" },
    1: { label: "JACK", color: "#7dd3fc" },
    2: { label: "QUEEN", color: "#86efac" },
    3: { label: "KING", color: "#ef4444" },
    4: { label: "ACE", color: "#a855f7" },
    5: { label: "TDCS1", color: "#f7d774" },
    6: { label: "TDCS2", color: "#2563eb" },
    7: { label: "TDCS3", color: "#16a34a" },
    8: { label: "TDCS4", color: "#7f1d1d" },
    9: { label: "TDCS5", color: "#581c87" },
    10: { label: "WILD", color: "#f59e0b" },
    11: { label: "REEL-BOOST", color: "#dbeafe", accent: "#2563eb" },
    12: { label: "COIN-BOOST", color: "#22c55e", accent: "#fde047" },
    13: { label: "JACKPOT-BOOST", color: "#dc2626", accent: "#fbbf24" },
    14: { label: "CHEST", color: "#b91c1c" },
    16: { label: "HORN", color: "#92400e" },
    15: { label: "GOLDEN EGG", color: "#b45309" },
    17: { label: "OPEN GOLDEN EGG", color: "#78350f" },
    18: { label: "OPEN CHEST", color: "#991b1b" },
  };

  let reels = [];
  let els = null;
  let queue = Promise.resolve();

  function dims() {
    const cols = reels.length;
    const rows = cols ? reels[0].length : 0;
    return { cols, rows };
  }

  function renderBoard(round) {
    const { cols, rows } = dims();
    kit().clear(els.board);
    els.board.style.gridTemplateColumns = `repeat(${cols}, var(--line-cell))`;
    els.board.style.gridTemplateRows = `repeat(${rows}, var(--line-cell))`;

    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const id = reels[col][row];
        const meta = symbolMeta(id);
        const cell = kit().el("div", "line-cell");
        cell.dataset.cell = `${col}-${row}`;
        cell.style.setProperty("--sym", meta.color);
        cell.style.borderColor = meta.accent || meta.color;
        cell.style.color = readableTextColor(meta.color);
        cell.innerHTML = `<span class="line-sym">${id}</span><span class="line-name">${meta.label}</span>`;
        if (isProgressCell(round, col, row)) cell.classList.add("is-win");
        els.board.appendChild(cell);
      }
    }
  }

  function setHud(round) {
    els.hudWin.textContent = kit().money(round.totalWin || 0);
    els.hudEvent.textContent = round.winEventType || "-";
    els.hudFs.textContent = fsText(round);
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
      const el = cellEl(col, win.positions[col]);
      if (!el) continue;
      el.classList.remove("is-dim");
      el.classList.add("is-win");
    }
  }

  async function replayRound(round) {
    if (!round || !Array.isArray(round.reels)) return;
    reels = kit().clone(round.reels);
    renderBoard(round);
    setHud(round);
    window.StageBus.setStatus("busy", "triple dragon response");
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

    highlightCoinBoost(round);
    for (const message of coinBoostSummary(round)) {
      window.StageBus.note(message, "warn");
    }

    window.StageBus.note(protocolSummary(round), wins.length ? "ok" : "");
    window.StageBus.setStatus("ok", round.nextAction ? `next: ${round.nextAction}` : "ready");
  }

  function highlightCoinBoost(round) {
    const coinBoost = round.boosters?.coinBoost;
    if (!coinBoost) return;

    clearHighlights();
    for (const el of els.board.querySelectorAll(".line-cell")) el.classList.add("is-dim");

    const positions = [...(coinBoost.winAmountPositions || []), ...(coinBoost.coins || [])];

    for (const [col, row] of positions) {
      const el = cellEl(col, row);
      if (!el) continue;
      el.classList.remove("is-dim");
      el.classList.add("is-win");
    }
  }

  function coinBoostSummary(round) {
    const coinBoost = round.boosters?.coinBoost;
    if (!coinBoost) return [];

    const messages = [];
    const winAmount = (coinBoost.beforeAmount || 0) + (coinBoost.addedAmount || 0);
    for (const [col, row] of coinBoost.winAmountPositions || []) {
      messages.push(`GOLDEN EGG awards ${kit().money(winAmount)} reel-position [${col},${row}]`);
    }

    for (const [col, row, amount] of coinBoost.coins || []) {
      messages.push(
        `HORN awards 1 free-spin and adds ${kit().money(amount)} reel-position [${col},${row}]`,
      );
    }

    return messages;
  }

  function protocolSummary(round) {
    const boosters = round.boosters || {};
    const active = [
      boosters.reelBoost ? "reel" : null,
      boosters.coinBoost ? "coin" : null,
      boosters.jackpot ? "jackpot" : null,
    ].filter(Boolean);
    return `TD OK | win ${kit().money(round.totalWin || 0)} | boosters ${active.join("+") || "-"} | ${fsText(round)}`;
  }

  function fsText(round) {
    const fs = round.freeSpin;
    if (!fs) return "base";
    const remaining = Math.max(0, (fs.totalRounds ?? 0) - (fs.playedRounds ?? 0));
    return `FS ${remaining}/${fs.totalRounds} | feature ${kit().money(fs.featureWin || 0)}`;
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
    const coin = progress?.coinBoostProgress?.current ?? 0;
    const reel = progress?.reelBoostProgress?.current ?? 0;
    const jackpot = progress?.jackpotProgress?.current ?? 0;
    return `COIN_BOOST: ${coin} | REEL_BOOST: ${reel} | JACKPOT_BOOST: ${jackpot}`;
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
        <div class="line-board" data-td="board"></div>
        <div class="stage-hud">
          <div class="stage-stat"><span>Total Win</span><b data-td="win">0.00</b></div>
          <div class="stage-stat"><span>Event</span><b data-td="event">-</b></div>
          <div class="stage-stat"><span>Free Spins</span><b data-td="fs">-</b></div>
          <div class="stage-stat"><span>Progress</span><code data-td="progress">{}</code></div>
          <div class="stage-stat"><span>Boosters</span><code data-td="boosters">{}</code></div>
          <div class="stage-notes"></div>
        </div>
      </div>`;
    els = {
      board: root.querySelector('[data-td="board"]'),
      hudWin: root.querySelector('[data-td="win"]'),
      hudEvent: root.querySelector('[data-td="event"]'),
      hudFs: root.querySelector('[data-td="fs"]'),
      hudProgress: root.querySelector('[data-td="progress"]'),
      hudBoosters: root.querySelector('[data-td="boosters"]'),
    };
  }

  window.GameStages = window.GameStages || {};
  window.GameStages["triple-dragon"] = {
    mount,
    reset(history) {
      queue = queue.then(() => {
        if (!els || !history || !Array.isArray(history.reels)) return;
        reels = kit().clone(history.reels);
        renderBoard(history);
        window.StageBus.setStatus("idle", "triple dragon idle");
        window.StageBus.note("triple dragon init reels yuklendi", "ok");
      });
    },
    playRound(round) {
      queue = queue
        .then(() => replayRound(round))
        .catch((err) => {
          window.StageBus.note(`triple dragon replay hatasi: ${err.message}`, "err");
          window.StageBus.setStatus("fail", "replay error");
        });
    },
  };
})();
