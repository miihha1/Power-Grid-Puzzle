const gridEl = document.getElementById("grid");
const uiLevel = document.getElementById("uiLevel");
const uiStatus = document.getElementById("uiStatus");
const uiTime = document.getElementById("uiTime");
const uiPlays = document.getElementById("uiPlays");
const uiBest = document.getElementById("uiBest");
const toastEl = document.getElementById("toast");

const btnPrev = document.getElementById("btnPrev");
const btnNext = document.getElementById("btnNext");
const btnRandom = document.getElementById("btnRandom");
const btnPause = document.getElementById("btnPause");
const btnRestart = document.getElementById("btnRestart");
const btnStart = document.getElementById("btnStart");
const btnNextLevel = document.getElementById("btnNextLevel");
const btnHint = document.getElementById("hintBtn");
const btnSolution = document.getElementById("btnSolution");

const SAVE_GAME_KEY = "pg_save_game";
const STATS_KEY = "pg_stats";
const SOLVED_KEY = "pg_solved_levels";

let gridSize = 6;
let levels = [];
let levelIndex = 0;
let tiles = [];
let paused = true;
let gameState = "IDLE";
let tick = null;
let startTs = 0;
let elapsedMs = 0;

init();

async function init() {
    const data = await loadLevels();
    if (!data) {
        setStatus("levels.json error");
        return;
    }

    gridSize = data.gridSize || 6;
    document.documentElement.style.setProperty("--gridSize", String(gridSize));
    levels = Array.isArray(data.levels) ? data.levels : [];

    btnPrev.onclick = () => loadByIndex(levelIndex - 1);
    btnNext.onclick = () => loadByIndex(levelIndex + 1);
    btnRandom.onclick = loadRandomLevel;
    btnPause.onclick = togglePause;
    btnRestart.onclick = restartLevel;
    btnStart.onclick = startLevel;
    btnNextLevel.onclick = () => loadByIndex(levelIndex + 1);

    if (btnHint) btnHint.onclick = showHint;
    if (btnSolution) btnSolution.onclick = showSolution;

    const saved = loadSaveGame();
    if (saved && saved.levelId) {
        const idx = levels.findIndex((l) => l.id === saved.levelId);
        levelIndex = idx >= 0 ? idx : 0;
        loadLevel(levelIndex, saved.tiles, saved.elapsedMs);
    } else {
        loadLevel(0);
    }

    checkOrientation();
    window.addEventListener("resize", checkOrientation);
    window.addEventListener("orientationchange", checkOrientation);
}

async function loadLevels() {
    try {
        const res = await fetch("levels.json", { cache: "no-store" });
        return await res.json();
    } catch {
        return null;
    }
}

function loadByIndex(idx) {
    if (!levels.length) return;
    levelIndex = (idx + levels.length) % levels.length;
    loadLevel(levelIndex);
}

function loadLevel(idx, overrideTiles = null, overrideElapsed = 0) {
    const lvl = levels[idx];
    gameState = "IDLE";
    paused = true;
    elapsedMs = overrideElapsed || 0;

    uiLevel.textContent = `Level ${lvl.id}`;
    uiTime.textContent = formatTime(elapsedMs);
    btnNextLevel.classList.add("hidden");
    document.body.classList.add("paused");
    btnPause.textContent = "Pause";

    const stats = loadStats();
    uiPlays.textContent = String(stats.plays[lvl.id] || 0);
    uiBest.textContent = stats.best[lvl.id] ? formatTime(stats.best[lvl.id]) : "—";

    const base =
        overrideTiles ||
        lvl.tiles.map((t) => ({
            id: t.id,
            type: t.type,
            x: t.x,
            y: t.y,
            rot: normalizeRot(t.rotation || 0),
            locked: !!t.locked
        }));

    tiles = cloneTiles(base);

    const nonLocked = tiles.filter((t) => !t.locked);
    const numToRandomize = Math.floor(nonLocked.length * 0.6);
    const toRandomize = nonLocked
        .slice()
        .sort(() => 0.5 - Math.random())
        .slice(0, numToRandomize);

    const allPositions = [];
    for (let x = 0; x < gridSize; x++) for (let y = 0; y < gridSize; y++) allPositions.push({ x, y });

    const occupied = new Set(
        tiles
            .filter((t) => !toRandomize.includes(t))
            .map((t) => `${t.x},${t.y}`)
    );

    const available = allPositions
        .filter((p) => !occupied.has(`${p.x},${p.y}`))
        .sort(() => 0.5 - Math.random());

    toRandomize.forEach((tile) => {
        const newPos = available.shift();
        if (newPos) {
            tile.x = newPos.x;
            tile.y = newPos.y;
        }
    });

    render();
    updatePoweredAndCheck(false);
    setStatus("Press Start");
    saveGame();
}

function startLevel() {
    if (gameState !== "IDLE") return;
    gameState = "PLAYING";
    paused = false;
    document.body.classList.remove("paused");
    startTimer();
    setStatus("Playing...");
    saveGame();
}

function togglePause() {
    if (gameState !== "PLAYING") return;
    paused = !paused;
    document.body.classList.toggle("paused", paused);
    btnPause.textContent = paused ? "Resume" : "Pause";
    saveGame();
}

function restartLevel() {
    loadLevel(levelIndex);
}

function startTimer() {
    if (tick) clearInterval(tick);
    startTs = performance.now();
    tick = setInterval(() => {
        if (!paused && gameState === "PLAYING") {
            uiTime.textContent = formatTime(elapsedMs + (performance.now() - startTs));
        }
    }, 100);
}

function stopTimer() {
    if (tick) {
        clearInterval(tick);
        elapsedMs += performance.now() - startTs;
        tick = null;
    }
}

function render() {
    gridEl.innerHTML = "";
    tiles.forEach((t) => {
        const el = document.createElement("div");
        el.className = "tile" + (t.locked ? " locked" : "");
        el.dataset.id = t.id;
        el.style.gridColumnStart = t.x + 1;
        el.style.gridRowStart = t.y + 1;
        el.style.transform = `rotate(${t.rot}deg)`;
        el.innerHTML = `<svg viewBox="0 0 100 100" aria-hidden="true"><use href="assets.svg#${iconFor(
            t.type
        )}"></use></svg>`;
        attachInteractions(el);
        gridEl.appendChild(el);
    });
}

function attachInteractions(el) {
    let startX = 0;
    let startY = 0;
    let moved = false;
    let history = [];

    el.onpointerdown = (e) => {
        if (paused || gameState !== "PLAYING") return;
        startX = e.clientX;
        startY = e.clientY;
        moved = false;
        history = [{ x: e.clientX, y: e.clientY, t: Date.now() }];
        el.setPointerCapture(e.pointerId);
        el.classList.add("dragging");
    };

    el.onpointermove = (e) => {
        if (!el.hasPointerCapture(e.pointerId)) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
            moved = true;
            history.push({ x: e.clientX, y: e.clientY, t: Date.now() });
            if (history.length > 10) history.shift();
            const tile = tiles.find((t) => t.id === el.dataset.id);
            if (tile && !tile.locked) el.style.transform = `translate(${dx}px, ${dy}px) rotate(${tile.rot}deg)`;
        }
    };

    el.onpointerup = (e) => {
        if (!el.hasPointerCapture(e.pointerId)) return;
        el.releasePointerCapture(e.pointerId);
        el.classList.remove("dragging");

        const tile = tiles.find((t) => t.id === el.dataset.id);
        if (!tile || tile.locked) {
            el.style.transform = `rotate(${tile?.rot || 0}deg)`;
            return;
        }

        el.style.transform = `rotate(${tile.rot}deg)`;

        if (!moved) {
            tile.rot = normalizeRot(tile.rot + 90);
            render();
            saveGame();
            updatePoweredAndCheck(true);
            return;
        }

        let vx = 0;
        let vy = 0;
        if (history.length >= 2) {
            const recent = history.slice(-5);
            const dt = recent[recent.length - 1].t - recent[0].t;
            if (dt > 0) {
                vx = (recent[recent.length - 1].x - recent[0].x) / dt;
                vy = (recent[recent.length - 1].y - recent[0].y) / dt;
            }
        }

        let targetCell = pointerToCell(e.clientX, e.clientY);
        if (!targetCell) {
            render();
            saveGame();
            updatePoweredAndCheck(true);
            return;
        }

        const speed = Math.hypot(vx, vy);
        if (speed > 0.6) {
            const steps = Math.min(4, Math.floor(speed * 4));
            const dirX = vx > 0 ? 1 : vx < 0 ? -1 : 0;
            const dirY = vy > 0 ? 1 : vy < 0 ? -1 : 0;

            if (Math.abs(vx) > Math.abs(vy)) targetCell.x += dirX * steps;
            else if (Math.abs(vy) > Math.abs(vx)) targetCell.y += dirY * steps;

            targetCell.x = clamp(targetCell.x, 0, gridSize - 1);
            targetCell.y = clamp(targetCell.y, 0, gridSize - 1);
        }

        const other = tiles.find((t) => t.x === targetCell.x && t.y === targetCell.y && t.id !== tile.id);

        if (other && !other.locked) {
            [tile.x, other.x] = [other.x, tile.x];
            [tile.y, other.y] = [other.y, tile.y];
        } else if (!other) {
            tile.x = targetCell.x;
            tile.y = targetCell.y;
        }

        render();
        saveGame();
        updatePoweredAndCheck(true);
    };
}

const DIRS = {
    N: { dx: 0, dy: -1, opp: "S" },
    E: { dx: 1, dy: 0, opp: "W" },
    S: { dx: 0, dy: 1, opp: "N" },
    W: { dx: -1, dy: 0, opp: "E" }
};

function connectors(t) {
    if (t.type === "source" || t.type === "consumer") return ["N", "E", "S", "W"];
    if (t.type === "line") return t.rot === 0 || t.rot === 180 ? ["E", "W"] : ["N", "S"];
    if (t.type === "corner") {
        if (t.rot === 0) return ["E", "S"];
        if (t.rot === 90) return ["S", "W"];
        if (t.rot === 180) return ["W", "N"];
        return ["N", "E"];
    }
    return [];
}

function updatePoweredAndCheck(canWin) {
    const map = new Map(tiles.map((t) => [`${t.x},${t.y}`, t]));
    const sources = tiles.filter((t) => t.type === "source");
    const consumers = tiles.filter((t) => t.type === "consumer");

    const visited = new Set();
    const q = [...sources];

    while (q.length) {
        const cur = q.shift();
        const key = `${cur.x},${cur.y}`;
        if (visited.has(key)) continue;
        visited.add(key);

        connectors(cur).forEach((d) => {
            const { dx, dy, opp } = DIRS[d];
            const nb = map.get(`${cur.x + dx},${cur.y + dy}`);
            if (nb && connectors(nb).includes(opp)) q.push(nb);
        });
    }

    document.querySelectorAll(".tile").forEach((el) => {
        const t = tiles.find((x) => x.id === el.dataset.id);
        el.classList.toggle("powered", visited.has(`${t.x},${t.y}`));
    });

    if (canWin && consumers.every((c) => visited.has(`${c.x},${c.y}`))) onWin();
}

function onWin() {
    if (gameState === "WON") return;

    const lvl = levels[levelIndex];
    gameState = "WON";
    stopTimer();
    paused = true;
    document.body.classList.add("paused");

    const stats = loadStats();
    stats.plays[lvl.id] = (stats.plays[lvl.id] || 0) + 1;
    if (!stats.best[lvl.id] || elapsedMs < stats.best[lvl.id]) stats.best[lvl.id] = elapsedMs;
    saveStats(stats);

    uiPlays.textContent = String(stats.plays[lvl.id]);
    uiBest.textContent = formatTime(stats.best[lvl.id]);

    const solved = loadSolved();
    if (!solved.includes(lvl.id)) saveSolved([...solved, lvl.id]);

    setStatus("✅ Level completed");
    toast("Solved!");
    btnNextLevel.classList.remove("hidden");
    saveGame();
}

function showHint() {
    const lvl = levels[levelIndex];
    const h = lvl.hints;
    if (Array.isArray(h) && h.length) return toast(String(h[0]));
    if (typeof h === "string" && h.trim()) return toast(h.trim());
    toast("No hint available");
}

function showSolution() {
    if (!confirm("Show solution?")) return;
    const lvl = levels[levelIndex];
    tiles.forEach((tile) => {
        const original = lvl.tiles.find((t) => t.id === tile.id);
        if (original) {
            tile.x = original.x;
            tile.y = original.y;
            tile.rot = normalizeRot(original.rotation || 0);
        }
    });
    render();
    updatePoweredAndCheck(true);
    toast("Solution applied");
    saveGame();
}

function loadRandomLevel() {
    const solved = loadSolved();
    const available = levels.filter((l) => !solved.includes(l.id));
    const pool = available.length ? available : levels;
    if (!available.length) saveSolved([]);
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    levelIndex = levels.findIndex((l) => l.id === chosen.id);
    loadLevel(levelIndex);
}

function checkOrientation() {
    const overlay = document.getElementById("rotateOverlay");
    if (!overlay) return;
    const isPortrait = window.matchMedia("(orientation: portrait)").matches;
    overlay.style.display = isPortrait ? "flex" : "none";
}

function pointerToCell(cx, cy) {
    const rect = gridEl.getBoundingClientRect();
    const x = Math.floor((cx - rect.left) / (rect.width / gridSize));
    const y = Math.floor((cy - rect.top) / (rect.height / gridSize));
    return x >= 0 && x < gridSize && y >= 0 && y < gridSize ? { x, y } : null;
}

function normalizeRot(d) {
    return ((Math.round(d / 90) * 90) % 360 + 360) % 360;
}

function formatTime(ms) {
    const s = Math.floor(ms / 1000);
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function iconFor(t) {
    if (t === "source") return "tile-source";
    if (t === "consumer") return "tile-consumer";
    if (t === "corner") return "tile-corner";
    return "tile-line";
}

function cloneTiles(arr) {
    return arr.map((t) => ({ ...t }));
}

function clamp(v, a, b) {
    return Math.max(a, Math.min(b, v));
}

function setStatus(m) {
    if (uiStatus) uiStatus.textContent = m;
}

function toast(m) {
    toastEl.textContent = m;
    toastEl.classList.remove("hidden");
    setTimeout(() => toastEl.classList.add("hidden"), 2000);
}

function saveGame() {
    const lvl = levels[levelIndex];
    localStorage.setItem(SAVE_GAME_KEY, JSON.stringify({ levelId: lvl?.id, elapsedMs, tiles }));
}

function loadSaveGame() {
    try {
        return JSON.parse(localStorage.getItem(SAVE_GAME_KEY));
    } catch {
        return null;
    }
}

function loadStats() {
    try {
        const s = JSON.parse(localStorage.getItem(STATS_KEY));
        if (!s || typeof s !== "object") return { plays: {}, best: {} };
        if (!s.plays || typeof s.plays !== "object" || Array.isArray(s.plays)) s.plays = {};
        if (!s.best || typeof s.best !== "object" || Array.isArray(s.best)) s.best = {};
        return s;
    } catch {
        return { plays: {}, best: {} };
    }
}

function saveStats(s) {
    localStorage.setItem(STATS_KEY, JSON.stringify(s));
}

function loadSolved() {
    try {
        return JSON.parse(localStorage.getItem(SOLVED_KEY)) || [];
    } catch {
        return [];
    }
}

function saveSolved(a) {
    localStorage.setItem(SOLVED_KEY, JSON.stringify(a));
}
