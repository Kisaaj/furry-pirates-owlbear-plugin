import OBR, { buildCurve, buildLabel, buildShape } from "https://esm.sh/@owlbear-rodeo/sdk@2.4.0";
import { RHUMBS, WIND_FORCES, SHIPS } from "./ships.js?v=12";

const ID = "kisaaj.pirate-compass";
const WIND_DIR_KEY = `${ID}/windFromIndex`;
const WIND_FORCE_KEY = `${ID}/windForceIndex`;
const FEET_PER_CELL_KEY = `${ID}/feetPerCell`;
const COMBAT_STATE_KEY = `${ID}/combatState`;
const BOW_OFFSET_KEY = `${ID}/bowOffset`;
const BOW_ARROW_FOR_KEY = `${ID}/bowArrowFor`;
const SHIP_DATA_KEY = `${ID}/shipData`;
const BROADCAST_CHANNEL = `${ID}/ruler-label`;

const MOVABLE_LAYERS = new Set(["CHARACTER", "MOUNT", "PROP"]);

let isGM = false;
let myPlayerId = "";
let myPlayerColor = "#6ea8fe";
let hideRuler = false;
let moveTokenEnabled = true;

let currentWindFrom = 0;
let currentWindForce = 3;
let selectedShipId = "brigantine";
let sailMode = 0;
let feetPerCell = 100;
let gridDpi = 150;

let selectedTokenIds = [];
let sceneShips = []; // Array of OBR items with SHIP_DATA_KEY
let openShipItemId = null;

let combatState = {
  active: false,
  round: 1,
  entries: [], // { itemId, initiative, rhumbsUsed, feetUsed }
  history: []  // { itemId, prevPos, prevRot, prevRhumbsUsed, prevFeetUsed }
};

const remoteLabels = new Set();
const remoteTimers = new Map();

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getPointOfSail(diffRhumbs) {
  if (diffRhumbs >= 14) return { name: "Фордевинд", col: 0 };
  if (diffRhumbs >= 10) return { name: "Бакштаг", col: 1 };
  if (diffRhumbs >= 7) return { name: "Галфвинд", col: 2 };
  if (diffRhumbs >= 5) return { name: "Бейдевинд", col: 3 };
  if (diffRhumbs === 4) return { name: "Крутой бейдевинд", col: 4 };
  return { name: "Левентик / Дрейф", col: 5 };
}

function getRangeBand(feet) {
  if (feet <= 50) return "В упор";
  if (feet <= 200) return "Ближняя";
  if (feet <= 800) return "Средняя";
  if (feet <= 2000) return "Дальняя";
  if (feet <= 3000) return "Предельная";
  return "Запредельная";
}

function createShipData(typeId, customName) {
  const tpl = SHIPS[typeId];
  return {
    typeId,
    name: (customName && customName.trim()) || tpl.shortName || tpl.name,
    size: tpl.size,
    draft: tpl.draft,
    minCrew: tpl.minCrew,
    crewCap: tpl.crewCap,
    curCrew: Math.min(tpl.crewCap, Math.max(tpl.minCrew * 3, tpl.minCrew + 20)),
    maxSails: tpl.maxSails,
    curSails: tpl.maxSails,
    maxHull: tpl.maxHull,
    curHull: tpl.maxHull,
    pumpReq: tpl.pumpReq,
    pumpsActive: false,
    reefDamage: false,
    gunports: tpl.gunports,
    cannonMax: tpl.cannonMax,
    baseTurnRate: tpl.turnRate,
    maxMasts: tpl.masts,
    curMasts: tpl.masts,
    rudderDamaged: false,
    sailMode: 0, // 0 = Полные, 1 = Боевые
    notes: tpl.notes || ""
  };
}

// Расчёт реальных характеристик корабля с учётом ВСЕХ повреждений (работает и в бою, и вне боя)
function computeShipPerformance(ship, windForce, pointOfSailCol, turnedRhumbsThisRound = 0) {
  const tpl = SHIPS[ship.typeId];
  if (!tpl || !tpl.speeds) {
    return {
      knots: 0, feetPerMin: 0, effectiveTurnRate: ship.baseTurnRate || 0,
      outOfControl: false, deckCrew: ship.curCrew, gunCrew: 0, warnings: []
    };
  }

  const warnings = [];
  const hullRatio = ship.maxHull > 0 ? Math.max(0, Math.min(1, ship.curHull / ship.maxHull)) : 0;
  const sailRatio = ship.maxSails > 0 ? Math.max(0, Math.min(1, ship.curSails / ship.maxSails)) : 0;

  // Экипаж и помпы
  const hullLeaking = ship.curHull > 0 && (ship.reefDamage ? hullRatio < 1 : hullRatio < 0.5);
  const pumpsWorking = Boolean(ship.pumpsActive && ship.curCrew >= ship.pumpReq);
  if (ship.pumpsActive && ship.curCrew < ship.pumpReq) {
    warnings.push(`Не хватает людей для помп (нужно ${ship.pumpReq})`);
  }

  const deckCrew = ship.pumpsActive ? Math.max(0, ship.curCrew - ship.pumpReq) : ship.curCrew;
  const outOfControl = deckCrew < ship.minCrew * 0.25;
  const gunCrew = Math.max(0, deckCrew - ship.minCrew);

  // Скорость поворота
  let turn = ship.baseTurnRate;
  if (sailRatio < 1) {
    turn = Math.max(1, Math.round(turn * sailRatio));
  }
  if (outOfControl) {
    turn = 0;
    warnings.push("Потеря управления (экипаж < 25% минимума)");
  } else if (deckCrew < ship.minCrew) {
    turn = Math.max(1, Math.round(turn * (deckCrew / ship.minCrew)));
    warnings.push(`Нехватка команды на палубе (${deckCrew}/${ship.minCrew})`);
  }

  if (ship.rudderDamaged) {
    if (sailRatio <= 0.5) {
      turn = 0;
      warnings.push("Руль сбит + потеря ≥50% парусов: поворот 0");
    } else {
      turn = Math.floor(turn / 2);
      warnings.push("Сбит руль: скорость поворота вдвое ниже");
    }
  }

  // Базовая скорость по таблице
  let baseKnots = 0;
  let driftKnots = 0;
  if (windForce === 0) {
    baseKnots = tpl.calmSpeed || 0;
    driftKnots = 0;
  } else {
    const rawPair = tpl.speeds[windForce][pointOfSailCol].split("/");
    baseKnots = parseFloat(rawPair[ship.sailMode ? 1 : 0]);
    const driftPair = tpl.speeds[windForce][5].split("/");
    driftKnots = parseFloat(driftPair[ship.sailMode ? 1 : 0]);
  }

  let knots = baseKnots;
  let isDrifting = false;

  if (ship.curHull <= 0) {
    knots = Number((driftKnots * 0.5).toFixed(1));
    isDrifting = true;
    warnings.push("Корпус разрушен: корабль тонет (½ дрейфа)");
  } else if (baseKnots <= 0) {
    knots = baseKnots;
    isDrifting = baseKnots < 0;
  } else {
    // Повреждение парусов
    let sailMult = sailRatio;
    if (ship.curSails <= 0) {
      sailMult = 0;
      warnings.push("Паруса уничтожены (только дрейф)");
    } else if (sailRatio < 1) {
      warnings.push(`Паруса повреждены (${Math.round(sailRatio * 100)}%)`);
    }

    // Повреждение корпуса (если помпы не откачивают воду)
    let hullMult = 1;
    if (hullLeaking && !pumpsWorking) {
      if (ship.reefDamage) {
        hullMult = hullRatio;
        warnings.push(`Пробоина от рифов (помпы выкл): ход ×${Math.round(hullRatio * 100)}%`);
      } else if (hullRatio <= 0.25) {
        hullMult = 0.5;
        warnings.push("Пробоина ≥75% (помпы выкл): скорость −50%");
      } else {
        hullMult = 0.75;
        warnings.push("Пробоина >50% (помпы выкл): скорость −25%");
      }
    }

    if (sailMult === 0 && !tpl.calmSpeed) {
      knots = driftKnots;
      isDrifting = true;
    } else {
      knots = baseKnots * sailMult * hullMult;
      // Округляем вверх до 0.1 узла (по правилам стр. 66)
      knots = Math.ceil(knots * 10 - 1e-9) / 10;
      if (tpl.calmSpeed && knots < driftKnots) {
        knots = driftKnots;
      }
    }
  }

  // Штраф за поворот в боевом раунде: −0.3 узла (−30 фт) за каждый румб
  let turnPenaltyFt = 0;
  if (turnedRhumbsThisRound > 0 && knots > 0 && !isDrifting) {
    turnPenaltyFt = Math.round(turnedRhumbsThisRound * 30);
    knots = Math.max(0, Number((knots - turnedRhumbsThisRound * 0.3).toFixed(1)));
  }

  if (ship.sailMode === 0) {
    warnings.push("Полные паруса: штраф −20 ко всем атакам");
  }
  if (windForce === 6) {
    warnings.push("Шторм: штраф −20 (или −50) ко всем атакам");
  }

  return {
    knots,
    feetPerMin: Math.round(knots * 100),
    effectiveTurnRate: turn,
    outOfControl,
    deckCrew,
    gunCrew,
    hullLeaking,
    pumpsWorking,
    isDrifting,
    turnPenaltyFt,
    warnings
  };
}

function getPresetSpeedText(col) {
  const ship = SHIPS[selectedShipId];
  if (!ship || !ship.speeds) return "";
  if (currentWindForce === 0) {
    const knots = ship.calmSpeed || 0;
    return knots > 0 ? `Скорость: ${knots} узл. (${Math.round(knots * 100)} фт/мин)` : "Штиль (0 узл.)";
  }
  const pair = ship.speeds[currentWindForce][col].split("/");
  const knots = parseFloat(pair[sailMode]);
  const ftMin = Math.round(knots * 100);
  return knots < 0
    ? `Дрейф: ${knots} узл. (${ftMin} фт/мин)`
    : `Скорость: ${knots} узл. (${ftMin} фт/мин)`;
}

function applyRolePermissions() {
  document.getElementById("windSelect").disabled = !isGM;
  document.getElementById("windForceSelect").disabled = !isGM;
  document.getElementById("feetPerCell").disabled = !isGM;
  document.getElementById("randomWindBtn").classList.toggle("hidden", !isGM);
}

function updateRoomUI() {
  document.getElementById("windSelect").value = String(currentWindFrom);
  document.getElementById("windForceSelect").value = String(currentWindForce);
  document.getElementById("feetPerCell").value = String(feetPerCell);

  const deg = (currentWindFrom * 11.25).toFixed(2).replace(/\.00$/, "");
  document.getElementById("windLabel").textContent = `${RHUMBS[currentWindFrom]} • ${deg}°`;
  document.getElementById("windForceLabel").textContent = WIND_FORCES[currentWindForce];
  document.getElementById("windArrow").style.transform = `rotate(${currentWindFrom * 11.25}deg)`;
}

async function saveCombatState() {
  await OBR.room.setMetadata({ [COMBAT_STATE_KEY]: combatState });
}

async function updateShipMetadata(itemId, updater) {
  await OBR.scene.items.updateItems([itemId], (items) => {
    for (const item of items) {
      if (item.metadata?.[SHIP_DATA_KEY]) {
        updater(item.metadata[SHIP_DATA_KEY]);
      }
    }
  });
}

// ---------- UI ВКЛАДКИ "БОЙ" ----------

function updateSelectionUI() {
  const statusEl = document.getElementById("selectionStatus");
  const btn = document.getElementById("bindShipBtn");
  if (!statusEl || !btn) return;

  if (selectedTokenIds.length === 1) {
    const existing = sceneShips.find((i) => i.id === selectedTokenIds[0]);
    if (existing) {
      statusEl.innerHTML = `Выбрана фишка: <b>${esc(existing.metadata[SHIP_DATA_KEY].name)}</b> (перепривязка заменит статблок).`;
    } else {
      statusEl.innerHTML = `Выбрана 1 фишка — можно привязать корабль.`;
    }
    btn.disabled = false;
  } else if (selectedTokenIds.length > 1) {
    statusEl.textContent = `Выбрано фишек: ${selectedTokenIds.length}. Выберите ровно 1 фишку.`;
    btn.disabled = true;
  } else {
    statusEl.textContent = "Выберите фишку на карте, чтобы привязать к ней статблок.";
    btn.disabled = true;
  }
}

function renderBoundShipsList() {
  const container = document.getElementById("boundShipsList");
  const badge = document.getElementById("shipCountBadge");
  if (!container || !badge) return;

  badge.textContent = String(sceneShips.length);

  if (sceneShips.length === 0) {
    container.innerHTML = `<p class="hint">Пока нет привязанных кораблей. Выберите фишку на карте и нажмите «Привязать».</p>`;
    return;
  }

  const inCombatSet = new Set(combatState.entries.map((e) => e.itemId));

  container.innerHTML = sceneShips.map((item) => {
    const s = item.metadata[SHIP_DATA_KEY];
    const perf = computeShipPerformance(s, currentWindForce, 1, 0);
    const inCombat = inCombatSet.has(item.id);
    const addBtn = combatState.active && !inCombat
      ? `<button class="small primary add-combat-btn" data-id="${esc(item.id)}">+ В бой</button>`
      : (inCombat ? `<span class="badge">В бою</span>` : "");

    return `
      <div class="ship-item" data-open-id="${esc(item.id)}">
        <div class="ship-item-top">
          <div class="ship-name">${esc(s.name)}</div>
          <div class="row" style="gap: 4px;">
            ${addBtn}
            <button class="small open-card-btn" data-id="${esc(item.id)}">Карточка</button>
          </div>
        </div>
        <div class="ship-sub">${esc(SHIPS[s.typeId]?.shortName || s.typeId)} • ${s.sailMode ? "Боевые" : "Полные"} паруса • Поворот ${perf.effectiveTurnRate} румб.</div>
        <div class="mini-stats">
          <span>🛡 Корпус: <b>${s.curHull}/${s.maxHull}</b></span>
          <span>⛵ Паруса: <b>${s.curSails}/${s.maxSails}</b></span>
          <span>👥 Команда: <b>${s.curCrew}</b></span>
        </div>
      </div>
    `;
  }).join("");

  container.querySelectorAll(".ship-item").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target.closest(".add-combat-btn")) return;
      openShipCard(el.dataset.openId);
    });
  });

  container.querySelectorAll(".add-combat-btn").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const id = btn.dataset.id;
      if (!combatState.entries.some((x) => x.itemId === id)) {
        const init = Math.floor(Math.random() * 20) + 1;
        combatState.entries.push({ itemId: id, initiative: init, rhumbsUsed: 0, feetUsed: 0 });
        combatState.entries.sort((a, b) => b.initiative - a.initiative);
        await saveCombatState();
      }
    });
  });
}

function renderCombatTracker() {
  const startBox = document.getElementById("combatStartBox");
  const activeBox = document.getElementById("combatActiveBox");
  const roundEl = document.getElementById("combatRoundNum");
  const listEl = document.getElementById("initiativeList");
  const undoBtn = document.getElementById("undoMoveBtn");

  if (!startBox || !activeBox) return;

  startBox.classList.toggle("hidden", combatState.active);
  activeBox.classList.toggle("hidden", !combatState.active);

  if (!combatState.active) return;

  roundEl.textContent = String(combatState.round || 1);
  undoBtn.disabled = !combatState.history || combatState.history.length === 0;

  const shipMap = new Map(sceneShips.map((i) => [i.id, i.metadata[SHIP_DATA_KEY]]));

  if (combatState.entries.length === 0) {
    listEl.innerHTML = `<p class="hint">Добавьте корабли кнопкой «+ В бой» из списка ниже.</p>`;
    return;
  }

  listEl.innerHTML = combatState.entries.map((entry) => {
    const s = shipMap.get(entry.itemId);
    if (!s) {
      return `
        <div class="init-row">
          <div class="grow hint">Фишка удалена со сцены</div>
          <button class="small danger remove-combat-btn" data-id="${esc(entry.itemId)}">×</button>
        </div>
      `;
    }
    const perf = computeShipPerformance(s, currentWindForce, 1, 0);
    const fullSailWarn = s.sailMode === 0 ? `<span class="badge warn" title="Штраф −20 к атакам">Полн. −20</span>` : "";
    const oocWarn = perf.outOfControl ? `<span class="badge danger">Нет упр.</span>` : "";

    return `
      <div class="init-row">
        <input class="init-input" type="number" value="${entry.initiative}" data-id="${esc(entry.itemId)}" title="Инициатива (d20)" />
        <button class="small roll-one-btn" data-id="${esc(entry.itemId)}" title="Бросить d20">🎲</button>
        <div class="grow" style="cursor: pointer;" data-open-id="${esc(entry.itemId)}">
          <div class="ship-name" style="font-size: 12px;">${esc(s.name)} ${fullSailWarn} ${oocWarn}</div>
          <div class="hint">
            Поворот: <b>${entry.rhumbsUsed || 0}/${perf.effectiveTurnRate}</b> румб. •
            Ход: <b>${entry.feetUsed || 0}</b> фт
          </div>
        </div>
        <button class="small danger remove-combat-btn" data-id="${esc(entry.itemId)}" title="Убрать из боя">×</button>
      </div>
    `;
  }).join("");

  listEl.querySelectorAll(".init-input").forEach((inp) => {
    inp.addEventListener("change", async () => {
      const id = inp.dataset.id;
      const entry = combatState.entries.find((e) => e.itemId === id);
      if (entry) {
        entry.initiative = Number(inp.value) || 0;
        combatState.entries.sort((a, b) => b.initiative - a.initiative);
        await saveCombatState();
      }
    });
  });

  listEl.querySelectorAll(".roll-one-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.id;
      const entry = combatState.entries.find((e) => e.itemId === id);
      if (entry) {
        entry.initiative = Math.floor(Math.random() * 20) + 1;
        combatState.entries.sort((a, b) => b.initiative - a.initiative);
        await saveCombatState();
      }
    });
  });

  listEl.querySelectorAll("[data-open-id]").forEach((el) => {
    el.addEventListener("click", () => openShipCard(el.dataset.openId));
  });

  listEl.querySelectorAll(".remove-combat-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.id;
      combatState.entries = combatState.entries.filter((e) => e.itemId !== id);
      await saveCombatState();
    });
  });
}

function getBarColor(pct) {
  if (pct <= 25) return "var(--danger)";
  if (pct <= 50) return "var(--warn)";
  return "var(--ok)";
}

function openShipCard(itemId) {
  openShipItemId = itemId;
  document.getElementById("combatMainView").classList.add("hidden");
  document.getElementById("shipCardView").classList.remove("hidden");
  renderShipCard();
}

function closeShipCard() {
  openShipItemId = null;
  document.getElementById("shipCardView").classList.add("hidden");
  document.getElementById("combatMainView").classList.remove("hidden");
}

function applyCalcExpression(current, maxLimit, rawText, mode) {
  const str = String(rawText || "").trim().replace(",", ".");
  if (!str) return current;
  const num = parseInt(str, 10);
  if (Number.isNaN(num)) return current;

  let next = current;
  if (mode === "set") {
    next = num;
  } else if (mode === "sub") {
    next = current - Math.abs(num);
  } else if (mode === "add") {
    next = current + Math.abs(num);
  } else if (mode === "enter") {
    if (str.startsWith("+")) next = current + Math.abs(num);
    else if (str.startsWith("-")) next = current - Math.abs(num);
    else next = current - Math.abs(num); // По Enter простое число списывается как урон
  }

  return Math.max(0, maxLimit != null ? Math.min(maxLimit, next) : next);
}

function renderShipCard() {
  if (!openShipItemId) return;
  const item = sceneShips.find((i) => i.id === openShipItemId);
  if (!item) {
    closeShipCard();
    return;
  }

  const s = item.metadata[SHIP_DATA_KEY];
  const tpl = SHIPS[s.typeId] || {};
  const perf = computeShipPerformance(s, currentWindForce, 1, 0);

  const hullPct = s.maxHull > 0 ? Math.round((s.curHull / s.maxHull) * 100) : 0;
  const sailPct = s.maxSails > 0 ? Math.round((s.curSails / s.maxSails) * 100) : 0;
  const crewPct = s.crewCap > 0 ? Math.min(100, Math.round((s.curCrew / s.crewCap) * 100)) : 0;

  const warningsHtml = perf.warnings.length > 0
    ? `<div class="${s.curHull <= 0 || perf.outOfControl ? "danger-box" : "warn-box"}">${perf.warnings.map((w) => `• ${esc(w)}`).join("<br>")}</div>`
    : "";

  const body = document.getElementById("shipCardBody");
  body.innerHTML = `
    <div class="card">
      <label for="cardShipName">Название корабля (${esc(tpl.shortName || s.typeId)}):</label>
      <input id="cardShipName" type="text" value="${esc(s.name)}" />

      <div class="toggle" style="margin-top: 8px;">
        <label><input type="radio" name="cardSailMode" value="0" ${s.sailMode === 0 ? "checked" : ""} /><span>Полные паруса</span></label>
        <label><input type="radio" name="cardSailMode" value="1" ${s.sailMode === 1 ? "checked" : ""} /><span>Боевые паруса</span></label>
      </div>
    </div>

    ${warningsHtml}

    <!-- Калькуляторы Корпус / Паруса / Экипаж -->
    <div class="stat-block">
      <div class="stat-header">
        <b>🛡 Очки корпуса</b>
        <span><b>${s.curHull}</b> / ${s.maxHull} (${hullPct}%)</span>
      </div>
      <div class="bar-track"><div class="bar-fill" style="width:${hullPct}%; background:${getBarColor(hullPct)};"></div></div>
      <div class="calc-row">
        <input id="calcHull" type="text" placeholder="урон / ремонт (Enter = −)" />
        <button class="calc-btn danger" data-field="hull" data-op="sub" title="Нанести урон">−</button>
        <button class="calc-btn" data-field="hull" data-op="add" title="Починить">+</button>
        <button class="calc-btn" data-field="hull" data-op="set" title="Задать точно">=</button>
      </div>
      <label class="check-row" style="margin-top:6px;">
        <input type="checkbox" id="cardPumps" ${s.pumpsActive ? "checked" : ""} />
        <span>Помпы работают (занято ${s.pumpReq} матросов)</span>
      </label>
      <label class="check-row" style="margin-top:4px;">
        <input type="checkbox" id="cardReef" ${s.reefDamage ? "checked" : ""} />
        <span>Пробоина от рифов / скал</span>
      </label>
    </div>

    <div class="stat-block">
      <div class="stat-header">
        <b>⛵ Очки парусов</b>
        <span><b>${s.curSails}</b> / ${s.maxSails} (${sailPct}%)</span>
      </div>
      <div class="bar-track"><div class="bar-fill" style="width:${sailPct}%; background:${getBarColor(sailPct)};"></div></div>
      <div class="calc-row">
        <input id="calcSails" type="text" placeholder="урон / починка (Enter = −)" />
        <button class="calc-btn danger" data-field="sails" data-op="sub">−</button>
        <button class="calc-btn" data-field="sails" data-op="add">+</button>
        <button class="calc-btn" data-field="sails" data-op="set">=</button>
      </div>
      <div class="row" style="margin-top: 8px; justify-content: space-between;">
        <span style="font-size: 12px;">Мачты: <b>${s.curMasts} / ${s.maxMasts}</b></span>
        <div class="row" style="gap: 4px;">
          <button id="hitMastBtn" class="small danger" ${s.curMasts <= 0 ? "disabled" : ""}>− Сбить мачту</button>
          <button id="fixMastBtn" class="small" ${s.curMasts >= s.maxMasts ? "disabled" : ""}>+</button>
        </div>
      </div>
      <label class="check-row" style="margin-top:6px;">
        <input type="checkbox" id="cardRudder" ${s.rudderDamaged ? "checked" : ""} />
        <span>Руль сбит (поворот ×½, или 0 при ≤50% парусов)</span>
      </label>
    </div>

    <div class="stat-block">
      <div class="stat-header">
        <b>👥 Текущий экипаж</b>
        <span><b>${s.curCrew}</b> / ${s.crewCap}</span>
      </div>
      <div class="bar-track"><div class="bar-fill" style="width:${crewPct}%; background:var(--accent);"></div></div>
      <div class="calc-row">
        <input id="calcCrew" type="text" placeholder="потери / найм (Enter = −)" />
        <button class="calc-btn danger" data-field="crew" data-op="sub">−</button>
        <button class="calc-btn" data-field="crew" data-op="add">+</button>
        <button class="calc-btn" data-field="crew" data-op="set">=</button>
      </div>
      <div class="hint" style="margin-top:6px;">
        На палубе: <b>${perf.deckCrew}</b> (мин. ${s.minCrew}) • Свободно на пушки: <b>${perf.gunCrew}</b>
      </div>
    </div>

    <!-- Паспортные данные корабля -->
    <div class="card">
      <div class="spec-grid">
        <div class="spec-cell"><span class="k">Размер</span><span class="v">${esc(s.size)}</span></div>
        <div class="spec-cell"><span class="k">Осадка</span><span class="v">${esc(s.draft)}</span></div>
        <div class="spec-cell"><span class="k">Мин. экипаж</span><span class="v">${s.minCrew}</span></div>
        <div class="spec-cell"><span class="k">Вместимость</span><span class="v">${s.crewCap}</span></div>
        <div class="spec-cell"><span class="k">Расчёт на помпы</span><span class="v">${s.pumpReq}</span></div>
        <div class="spec-cell"><span class="k">Поворот (тек. / база)</span><span class="v">${perf.effectiveTurnRate} / ${s.baseTurnRate} румб.</span></div>
      </div>
      <div class="spec-cell" style="margin-bottom:6px;">
        <span class="k">Пушечные порты</span>
        <span class="v">${esc(s.gunports)}</span>
      </div>
      <div class="spec-cell" style="margin-bottom:6px;">
        <span class="k">Максимум артиллерии</span>
        <span class="v">${esc(s.cannonMax)}</span>
      </div>
      <label for="cardNotes">Примечания:</label>
      <textarea id="cardNotes">${esc(s.notes)}</textarea>
    </div>
  `;

  // Обработчики карточки
  document.getElementById("cardShipName").addEventListener("change", async (e) => {
    const val = e.target.value.trim() || tpl.shortName;
    await updateShipMetadata(item.id, (ship) => { ship.name = val; });
  });

  body.querySelectorAll('input[name="cardSailMode"]').forEach((r) => {
    r.addEventListener("change", async (e) => {
      const mode = Number(e.target.value);
      await updateShipMetadata(item.id, (ship) => { ship.sailMode = mode; });
    });
  });

  document.getElementById("cardPumps").addEventListener("change", async (e) => {
    await updateShipMetadata(item.id, (ship) => { ship.pumpsActive = e.target.checked; });
  });
  document.getElementById("cardReef").addEventListener("change", async (e) => {
    await updateShipMetadata(item.id, (ship) => { ship.reefDamage = e.target.checked; });
  });
  document.getElementById("cardRudder").addEventListener("change", async (e) => {
    await updateShipMetadata(item.id, (ship) => { ship.rudderDamaged = e.target.checked; });
  });
  document.getElementById("cardNotes").addEventListener("change", async (e) => {
    await updateShipMetadata(item.id, (ship) => { ship.notes = e.target.value; });
  });

  // Мачты (по правилам стр. 66: потеря мачты снимает все, 1/2 или 1/3 текущих Очков парусов)
  document.getElementById("hitMastBtn").addEventListener("click", async () => {
    await updateShipMetadata(item.id, (ship) => {
      if (ship.curMasts <= 0) return;
      ship.curMasts -= 1;
      if (ship.curMasts === 0 || ship.maxMasts <= 1) {
        ship.curSails = 0;
      } else if (ship.maxMasts === 2) {
        ship.curSails = Math.floor(ship.curSails / 2);
      } else {
        ship.curSails = Math.floor(ship.curSails * (2 / 3));
      }
    });
  });

  document.getElementById("fixMastBtn").addEventListener("click", async () => {
    await updateShipMetadata(item.id, (ship) => {
      ship.curMasts = Math.min(ship.maxMasts, ship.curMasts + 1);
    });
  });

  // Калькуляторы
  const fieldMap = {
    hull: { inputId: "calcHull", curKey: "curHull", maxKey: "maxHull" },
    sails: { inputId: "calcSails", curKey: "curSails", maxKey: "maxSails" },
    crew: { inputId: "calcCrew", curKey: "curCrew", maxKey: null }
  };

  async function runCalc(field, op) {
    const cfg = fieldMap[field];
    const inp = document.getElementById(cfg.inputId);
    const val = inp.value;
    if (!val.trim()) return;
    inp.value = "";
    await updateShipMetadata(item.id, (ship) => {
      const maxLim = cfg.maxKey ? ship[cfg.maxKey] : ship.crewCap * 2;
      ship[cfg.curKey] = applyCalcExpression(ship[cfg.curKey], maxLim, val, op);
    });
  }

  body.querySelectorAll(".calc-btn").forEach((btn) => {
    btn.addEventListener("click", () => runCalc(btn.dataset.field, btn.dataset.op));
  });

  Object.entries(fieldMap).forEach(([field, cfg]) => {
    document.getElementById(cfg.inputId).addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runCalc(field, "enter");
      }
    });
  });
}

async function undoLastCombatMove() {
  if (!combatState.active || !combatState.history || combatState.history.length === 0) return;
  const last = combatState.history.pop();

  const entry = combatState.entries.find((e) => e.itemId === last.itemId);
  if (entry) {
    entry.rhumbsUsed = last.prevRhumbsUsed;
    entry.feetUsed = last.prevFeetUsed;
  }

  await OBR.scene.items.updateItems([last.itemId], (items) => {
    for (const item of items) {
      item.position = last.prevPos;
      item.rotation = last.prevRot;
    }
  });

  await saveCombatState();
  await OBR.notification.show("Последний ход отменён", "INFO");
}

function initUI() {
  // Вкладки
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-content").forEach((c) => c.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
    });
  });

  // Списки ветра
  const windSelect = document.getElementById("windSelect");
  RHUMBS.forEach((name, idx) => {
    const opt = document.createElement("option");
    opt.value = String(idx);
    const deg = (idx * 11.25).toFixed(2).replace(/\.00$/, "");
    opt.textContent = `${idx}. ${name} — ${deg}°`;
    windSelect.appendChild(opt);
  });

  const forceSelect = document.getElementById("windForceSelect");
  WIND_FORCES.forEach((name, idx) => {
    const opt = document.createElement("option");
    opt.value = String(idx);
    opt.textContent = name;
    forceSelect.appendChild(opt);
  });

  // Списки кораблей (Навигация + Привязка)
  const shipSelect = document.getElementById("shipSelect");
  const bindShipType = document.getElementById("bindShipType");
  Object.entries(SHIPS).forEach(([key, ship]) => {
    const opt = document.createElement("option");
    opt.value = key;
    opt.textContent = ship.name;
    shipSelect.appendChild(opt);

    if (key !== "none") {
      const opt2 = document.createElement("option");
      opt2.value = key;
      opt2.textContent = ship.name;
      bindShipType.appendChild(opt2);
    }
  });
  shipSelect.value = selectedShipId;
  bindShipType.value = "brigantine";
  document.getElementById("turnRateLabel").textContent = SHIPS[selectedShipId].turn;

  // События вкладки Навигация
  windSelect.addEventListener("change", async (e) => {
    if (!isGM) return;
    currentWindFrom = Number(e.target.value);
    updateRoomUI();
    await OBR.room.setMetadata({ [WIND_DIR_KEY]: currentWindFrom });
  });

  forceSelect.addEventListener("change", async (e) => {
    if (!isGM) return;
    currentWindForce = Number(e.target.value);
    updateRoomUI();
    await OBR.room.setMetadata({ [WIND_FORCE_KEY]: currentWindForce });
  });

  document.getElementById("feetPerCell").addEventListener("change", async (e) => {
    if (!isGM) return;
    feetPerCell = Math.max(1, Number(e.target.value) || 100);
    updateRoomUI();
    await OBR.room.setMetadata({ [FEET_PER_CELL_KEY]: feetPerCell });
  });

  shipSelect.addEventListener("change", (e) => {
    selectedShipId = e.target.value;
    document.getElementById("turnRateLabel").textContent = SHIPS[selectedShipId].turn;
  });

  document.querySelectorAll('input[name="sailMode"]').forEach((el) => {
    el.addEventListener("change", (e) => { sailMode = Number(e.target.value); });
  });

  document.getElementById("hideRuler").addEventListener("change", (e) => {
    hideRuler = e.target.checked;
  });

  document.getElementById("moveToken").addEventListener("change", (e) => {
    moveTokenEnabled = e.target.checked;
  });

  document.getElementById("randomWindBtn").addEventListener("click", async () => {
    if (!isGM) return;
    const d100 = Math.floor(Math.random() * 100) + 1;
    let force = 3;
    if (d100 <= 2) force = 0;
    else if (d100 <= 17) force = 1;
    else if (d100 <= 32) force = 2;
    else if (d100 <= 67) force = 3;
    else if (d100 <= 83) force = 4;
    else if (d100 <= 98) force = 5;
    else force = 6;

    const dir = Math.floor(Math.random() * 32);
    currentWindFrom = dir;
    currentWindForce = force;
    updateRoomUI();
    await OBR.room.setMetadata({ [WIND_DIR_KEY]: dir, [WIND_FORCE_KEY]: force });
  });

  // События вкладки Бой
  document.getElementById("bindShipBtn").addEventListener("click", async () => {
    if (selectedTokenIds.length !== 1) return;
    const targetId = selectedTokenIds[0];
    const typeId = bindShipType.value;
    const nameInput = document.getElementById("bindShipName");
    const shipData = createShipData(typeId, nameInput.value);

    await OBR.scene.items.updateItems([targetId], (items) => {
      for (const item of items) {
        item.metadata[SHIP_DATA_KEY] = shipData;
      }
    });

    nameInput.value = "";
    await OBR.notification.show(`Привязан корабль: ${shipData.name}`, "SUCCESS");
  });

  document.getElementById("backToListBtn").addEventListener("click", closeShipCard);

  document.getElementById("focusShipBtn").addEventListener("click", async () => {
    if (!openShipItemId) return;
    const bounds = await OBR.scene.items.getItemBounds([openShipItemId]);
    await OBR.viewport.animateToBounds({
      min: { x: bounds.min.x - 250, y: bounds.min.y - 250 },
      max: { x: bounds.max.x + 250, y: bounds.max.y + 250 }
    });
  });

  document.getElementById("unbindShipBtn").addEventListener("click", async () => {
    if (!openShipItemId) return;
    const idToRemove = openShipItemId;
    await OBR.scene.items.updateItems([idToRemove], (items) => {
      for (const item of items) {
        delete item.metadata[SHIP_DATA_KEY];
      }
    });
    if (combatState.entries.some((e) => e.itemId === idToRemove)) {
      combatState.entries = combatState.entries.filter((e) => e.itemId !== idToRemove);
      await saveCombatState();
    }
    closeShipCard();
    await OBR.notification.show("Корабль отвязан от фишки", "INFO");
  });

  document.getElementById("startCombatBtn").addEventListener("click", async () => {
    combatState = {
      active: true,
      round: 1,
      entries: sceneShips.map((item) => ({
        itemId: item.id,
        initiative: Math.floor(Math.random() * 20) + 1,
        rhumbsUsed: 0,
        feetUsed: 0
      })).sort((a, b) => b.initiative - a.initiative),
      history: []
    };
    await saveCombatState();
  });

  document.getElementById("endCombatBtn").addEventListener("click", async () => {
    combatState = { active: false, round: 1, entries: [], history: [] };
    await saveCombatState();
  });

  document.getElementById("nextRoundBtn").addEventListener("click", async () => {
    combatState.round = (combatState.round || 1) + 1;
    for (const e of combatState.entries) {
      e.rhumbsUsed = 0;
      e.feetUsed = 0;
    }
    combatState.history = [];
    await saveCombatState();
  });

  document.getElementById("rollAllInitBtn").addEventListener("click", async () => {
    for (const e of combatState.entries) {
      e.initiative = Math.floor(Math.random() * 20) + 1;
    }
    combatState.entries.sort((a, b) => b.initiative - a.initiative);
    await saveCombatState();
  });

  document.getElementById("undoMoveBtn").addEventListener("click", undoLastCombatMove);

  // Ctrl+Z внутри окна плагина для отмены последнего боевого хода
  window.addEventListener("keydown", (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if ((e.ctrlKey || e.metaKey) && e.code === "KeyZ" && combatState.active) {
      e.preventDefault();
      undoLastCombatMove();
    }
  });
}

// ---------- КОНТЕКСТНОЕ МЕНЮ (НОС КОРАБЛЯ) ----------

async function setupContextMenu() {
  const iconUrl = new URL("./icon.svg", window.location.href).href;

  await OBR.contextMenu.create({
    id: `${ID}/set-bow`,
    icons: [
      {
        icon: iconUrl,
        label: "Задать нос (смотрит на Север)",
        filter: {
          every: [
            { key: "layer", value: "CHARACTER", coordinator: "||" },
            { key: "layer", value: "MOUNT", coordinator: "||" },
            { key: "layer", value: "PROP" }
          ]
        }
      }
    ],
    async onClick(context) {
      try {
        const targetIds = new Set(context.items.map((i) => i.id));
        const existingArrows = await OBR.scene.items.getItems(
          (item) => targetIds.has(item.metadata?.[BOW_ARROW_FOR_KEY])
        );
        if (existingArrows.length > 0) {
          await OBR.scene.items.deleteItems(existingArrows.map((a) => a.id));
        }

        await OBR.scene.items.updateItems(context.items, (items) => {
          for (const item of items) {
            item.metadata[BOW_OFFSET_KEY] = item.rotation || 0;
          }
        });

        const newArrows = [];
        for (const item of context.items) {
          const bounds = await OBR.scene.items.getItemBounds([item.id]);
          const arrowSize = Math.max(24, Math.min(60, Math.round(bounds.width * 0.2)));

          const arrow = buildShape()
            .shapeType("TRIANGLE")
            .width(arrowSize)
            .height(arrowSize)
            .position({
              x: bounds.center.x,
              y: bounds.min.y - arrowSize * 0.65
            })
            .fillColor("#ff5252")
            .fillOpacity(0.95)
            .strokeColor("#ffffff")
            .strokeWidth(2)
            .layer("ATTACHMENT")
            .attachedTo(item.id)
            .locked(true)
            .disableHit(true)
            .metadata({ [BOW_ARROW_FOR_KEY]: item.id })
            .build();

          newArrows.push(arrow);
        }

        if (newArrows.length > 0) {
          await OBR.scene.items.addItems(newArrows);
        }

        await OBR.notification.show("Нос корабля задан (стрелка прикреплена)", "SUCCESS");
      } catch (err) {
        await OBR.notification.show(`Ошибка: ${err.message}`, "ERROR");
      }
    }
  });

  await OBR.contextMenu.create({
    id: `${ID}/remove-bow`,
    icons: [
      {
        icon: iconUrl,
        label: "Удалить нос",
        filter: {
          every: [
            { key: ["metadata", BOW_OFFSET_KEY], value: undefined, operator: "!=" }
          ]
        }
      }
    ],
    async onClick(context) {
      const targetIds = new Set(context.items.map((i) => i.id));
      const existingArrows = await OBR.scene.items.getItems(
        (item) => targetIds.has(item.metadata?.[BOW_ARROW_FOR_KEY])
      );
      if (existingArrows.length > 0) {
        await OBR.scene.items.deleteItems(existingArrows.map((a) => a.id));
      }

      await OBR.scene.items.updateItems(context.items, (items) => {
        for (const item of items) {
          delete item.metadata[BOW_OFFSET_KEY];
        }
      });

      await OBR.notification.show("Нос корабля удалён", "INFO");
    }
  });
}

// ---------- ПОДПИСИ И СИНХРОНИЗАЦИЯ ЛИНЕЙКИ ----------

function buildLabelItem(labelId, endPos, text) {
  return buildLabel()
    .id(labelId)
    .position({ x: endPos.x, y: endPos.y - 32 })
    .plainText(text)
    .backgroundColor("#181c28")
    .backgroundOpacity(0.9)
    .disableHit(true)
    .build();
}

async function clearRemoteLabel(playerId) {
  if (remoteTimers.has(playerId)) {
    clearTimeout(remoteTimers.get(playerId));
    remoteTimers.delete(playerId);
  }
  if (remoteLabels.has(playerId)) {
    remoteLabels.delete(playerId);
    await OBR.scene.local.deleteItems([`${ID}/label/${playerId}`]);
  }
}

function setupBroadcastListener() {
  OBR.broadcast.onMessage(BROADCAST_CHANNEL, async (event) => {
    const data = event.data;
    if (!data || !data.playerId || data.playerId === myPlayerId) return;

    const labelId = `${ID}/label/${data.playerId}`;

    if (data.type === "end") {
      await clearRemoteLabel(data.playerId);
      return;
    }

    if (data.type === "update") {
      if (remoteTimers.has(data.playerId)) clearTimeout(remoteTimers.get(data.playerId));
      remoteTimers.set(data.playerId, setTimeout(() => clearRemoteLabel(data.playerId), 5000));

      if (!remoteLabels.has(data.playerId)) {
        remoteLabels.add(data.playerId);
        const label = buildLabelItem(labelId, data.endPos, data.text);
        await OBR.scene.local.addItems([label]);
      } else {
        await OBR.scene.local.updateItems([labelId], (items) => {
          for (const item of items) {
            item.position = { x: data.endPos.x, y: data.endPos.y - 32 };
            item.text.plainText = data.text;
          }
        });
      }
    }
  });
}

// ---------- ИНСТРУМЕНТ КОМПАСА ----------

async function setupTool() {
  const iconUrl = new URL("./icon.svg", window.location.href).href;

  await OBR.tool.create({
    id: `${ID}/tool`,
    icons: [{ icon: iconUrl, label: "Компас (32 румба)" }],
    defaultMode: `${ID}/mode`
  });

  let startPos = null;
  let draggedItemId = null;
  let draggedBowOffset = 0;
  let draggedInitialRot = 0;
  let draggedInitialHeadingDeg = 0;
  let draggedShipData = null;
  let draggedCombatEntry = null;

  let lastFinalPos = null;
  let lastAppliedDeg = 0;
  let lastTurnCostRhumbs = 0;
  let lastMovedFeet = 0;
  let lastShiftKey = false;

  let interaction = null;
  let isPrivateDrag = false;
  let lastLocalUpdate = 0;
  let lastBroadcast = 0;
  let didBroadcast = false;

  const lineId = `${ID}/line/local`;
  const labelId = `${ID}/label/local`;

  await OBR.tool.createMode({
    id: `${ID}/mode`,
    icons: [
      {
        icon: iconUrl,
        label: "Измерить курс и переместить",
        filter: {
          activeTools: [`${ID}/tool`, "rodeo.owlbear.tool/measure"]
        }
      }
    ],

    async onToolDragStart(_, event) {
      const target = event.target;
      const interactionItems = [];
      isPrivateDrag = hideRuler;

      if (moveTokenEnabled && target && !target.locked && MOVABLE_LAYERS.has(target.layer)) {
        draggedItemId = target.id;
        draggedBowOffset =
          typeof target.metadata?.[BOW_OFFSET_KEY] === "number"
            ? target.metadata[BOW_OFFSET_KEY]
            : 0;
        draggedInitialRot = target.rotation || 0;
        draggedInitialHeadingDeg = ((draggedInitialRot - draggedBowOffset) % 360 + 360) % 360;
        draggedShipData = target.metadata?.[SHIP_DATA_KEY] || null;
        draggedCombatEntry = (combatState.active && draggedShipData)
          ? (combatState.entries.find((e) => e.itemId === target.id) || null)
          : null;
        startPos = { ...target.position };
        interactionItems.push(target);
      } else {
        draggedItemId = null;
        draggedBowOffset = 0;
        draggedInitialRot = 0;
        draggedInitialHeadingDeg = 0;
        draggedShipData = null;
        draggedCombatEntry = null;
        startPos = event.pointerPosition;
      }

      lastFinalPos = null;
      lastAppliedDeg = draggedInitialHeadingDeg;
      lastTurnCostRhumbs = 0;
      lastMovedFeet = 0;
      lastShiftKey = Boolean(event.shiftKey);
      lastLocalUpdate = 0;
      lastBroadcast = 0;
      didBroadcast = false;
      gridDpi = await OBR.scene.grid.getDpi();

      const line = buildCurve()
        .id(lineId)
        .points([startPos, startPos])
        .strokeColor(myPlayerColor || "#6ea8fe")
        .strokeWidth(4)
        .strokeDash([10, 6])
        .fillOpacity(0)
        .disableHit(true)
        .build();

      const label = buildLabelItem(labelId, startPos, "");

      if (isPrivateDrag) {
        await OBR.scene.local.addItems([line, label]);
      } else {
        interactionItems.push(line);
        await OBR.scene.local.addItems([label]);
      }

      if (interactionItems.length > 0) {
        interaction = await OBR.interaction.startItemInteraction(interactionItems);
      } else {
        interaction = null;
      }
    },

    onToolDragMove(_, event) {
      if (!startPos) return;
      const pointerPos = event.pointerPosition;
      const dx = pointerPos.x - startPos.x;
      const dy = pointerPos.y - startPos.y;
      const rawPxDist = Math.hypot(dx, dy);

      const rawDeg = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
      const rotateOnly = Boolean(event.shiftKey);

      let appliedDeg = rawDeg;
      let finalPos = pointerPos;
      let turnCostRhumbs = 0;
      let movedFeet = Math.round((rawPxDist / gridDpi) * feetPerCell);
      let speedLine = "";
      let extraLine = "";

      if (draggedShipData && draggedCombatEntry) {
        // БОЕВОЙ РЕЖИМ: ограничиваем угол поворота и дальность хода за раунд
        const basePerf = computeShipPerformance(draggedShipData, currentWindForce, 0, 0);
        const usedTurn = draggedCombatEntry.rhumbsUsed || 0;
        const usedFeet = draggedCombatEntry.feetUsed || 0;
        const remTurn = Math.max(0, basePerf.effectiveTurnRate - usedTurn);
        const maxTurnDeg = remTurn * 11.25;

        const degDiff = ((rawDeg - draggedInitialHeadingDeg + 540) % 360) - 180;
        const clampedDegDiff = Math.max(-maxTurnDeg, Math.min(maxTurnDeg, degDiff));
        const turnLimited = Math.abs(degDiff) > maxTurnDeg + 0.5;

        appliedDeg = (draggedInitialHeadingDeg + clampedDegDiff + 360) % 360;
        const appliedRhumb = Math.round(appliedDeg / 11.25) % 32;
        turnCostRhumbs = Math.min(remTurn, Math.round(Math.abs(clampedDegDiff) / 11.25));

        let windDiff = Math.abs(appliedRhumb - currentWindFrom);
        if (windDiff > 16) windDiff = 32 - windDiff;
        const pos = getPointOfSail(windDiff);

        const totalTurnThisRound = usedTurn + turnCostRhumbs;
        const perf = computeShipPerformance(draggedShipData, currentWindForce, pos.col, totalTurnThisRound);

        const maxFeetThisRound = perf.feetPerMin < 0 ? Math.abs(perf.feetPerMin) : Math.max(0, perf.feetPerMin);
        const remFeet = Math.max(0, maxFeetThisRound - usedFeet);
        const maxPx = (remFeet / feetPerCell) * gridDpi;

        if (rotateOnly) {
          finalPos = startPos;
          movedFeet = 0;
        } else {
          const clampedPx = Math.min(rawPxDist, maxPx);
          const rad = (appliedDeg * Math.PI) / 180;
          finalPos = {
            x: startPos.x + Math.sin(rad) * clampedPx,
            y: startPos.y - Math.cos(rad) * clampedPx
          };
          movedFeet = Math.round((clampedPx / gridDpi) * feetPerCell);
        }

        const penaltyNote = perf.turnPenaltyFt > 0 ? `, −${perf.turnPenaltyFt} поворот` : "";
        speedLine = perf.isDrifting
          ? `Дрейф: ${perf.knots} узл. (${Math.abs(perf.feetPerMin)} фт/мин)`
          : `Скорость: ${perf.knots} узл. (${perf.feetPerMin} фт/мин${penaltyNote})`;

        const turnTag = `Поворот: ${totalTurnThisRound}/${basePerf.effectiveTurnRate} румб.${turnLimited ? " (макс)" : ""}`;
        extraLine = rotateOnly
          ? `${turnTag} • На месте (Shift)`
          : `${turnTag}\nХод: ${usedFeet + movedFeet} / ${maxFeetThisRound} фт`;

      } else if (draggedShipData) {
        // ВНЕ БОЯ, но фишка с привязанным кораблём — применяем ВСЕ штрафы судна!
        const rhumbIdx = Math.round(appliedDeg / 11.25) % 32;
        let windDiff = Math.abs(rhumbIdx - currentWindFrom);
        if (windDiff > 16) windDiff = 32 - windDiff;
        const pos = getPointOfSail(windDiff);
        const perf = computeShipPerformance(draggedShipData, currentWindForce, pos.col, 0);

        speedLine = perf.isDrifting
          ? `Дрейф: ${perf.knots} узл. (${perf.feetPerMin} фт/мин) • Пов. ${perf.effectiveTurnRate}`
          : `Скорость: ${perf.knots} узл. (${perf.feetPerMin} фт/мин) • Пов. ${perf.effectiveTurnRate}`;

        if (rotateOnly) {
          finalPos = startPos;
          movedFeet = 0;
        }
        extraLine = rotateOnly ? "Поворот на месте (Shift)" : `${movedFeet} фт • ${getRangeBand(movedFeet)}`;
      } else {
        // Свободное измерение без привязанного корабля
        const rhumbIdx = Math.round(appliedDeg / 11.25) % 32;
        let windDiff = Math.abs(rhumbIdx - currentWindFrom);
        if (windDiff > 16) windDiff = 32 - windDiff;
        const pos = getPointOfSail(windDiff);
        speedLine = getPresetSpeedText(pos.col);

        if (rotateOnly) {
          finalPos = startPos;
          movedFeet = 0;
        }
        extraLine = rotateOnly ? "Поворот на месте (Shift)" : `${movedFeet} фт • ${getRangeBand(movedFeet)}`;
      }

      const finalRhumb = Math.round(appliedDeg / 11.25) % 32;
      let finalWindDiff = Math.abs(finalRhumb - currentWindFrom);
      if (finalWindDiff > 16) finalWindDiff = 32 - finalWindDiff;
      const finalPosOfSail = getPointOfSail(finalWindDiff);

      lastFinalPos = finalPos;
      lastAppliedDeg = appliedDeg;
      lastTurnCostRhumbs = turnCostRhumbs;
      lastMovedFeet = movedFeet;
      lastShiftKey = rotateOnly;

      const lines = [
        `${RHUMBS[finalRhumb]} (${appliedDeg.toFixed(1)}°)`,
        `${finalWindDiff} румб. от ветра • ${finalPosOfSail.name}`
      ];
      if (speedLine) lines.push(speedLine);
      if (extraLine) lines.push(extraLine);
      const text = lines.join("\n");

      const nextRot = (appliedDeg + draggedBowOffset + 360) % 360;
      const labelAnchor = rotateOnly ? pointerPos : finalPos;

      if (interaction) {
        const [update] = interaction;
        update((drafts) => {
          for (const item of drafts) {
            if (item.id === lineId) {
              item.points = [startPos, rotateOnly ? pointerPos : finalPos];
            } else if (draggedItemId && item.id === draggedItemId && rawPxDist > 5) {
              item.position = rotateOnly ? startPos : finalPos;
              item.rotation = nextRot;
            }
          }
        });
      }

      const now = Date.now();
      if (now - lastLocalUpdate > 35) {
        lastLocalUpdate = now;
        const idsToUpdate = isPrivateDrag ? [lineId, labelId] : [labelId];
        OBR.scene.local.updateItems(idsToUpdate, (items) => {
          for (const item of items) {
            if (item.id === lineId) {
              item.points = [startPos, rotateOnly ? pointerPos : finalPos];
            } else if (item.id === labelId) {
              item.position = { x: labelAnchor.x, y: labelAnchor.y - 32 };
              item.text.plainText = text;
            }
          }
        });
      }

      if (!isPrivateDrag && now - lastBroadcast > 60) {
        lastBroadcast = now;
        didBroadcast = true;
        OBR.broadcast.sendMessage(
          BROADCAST_CHANNEL,
          { type: "update", playerId: myPlayerId, endPos: labelAnchor, text },
          { destination: "REMOTE" }
        );
      }
    },

    async onToolDragEnd(_, event) {
      const itemIdToMove = draggedItemId;
      const targetPos = lastFinalPos;
      const targetDeg = lastAppliedDeg;
      const originPos = startPos;
      const originRot = draggedInitialRot;
      const bowOffset = draggedBowOffset;
      const turnSpent = lastTurnCostRhumbs;
      const feetSpent = lastMovedFeet;
      const rotateOnly = Boolean(event?.shiftKey ?? lastShiftKey);
      const combatEntry = draggedCombatEntry;
      const activeInteraction = interaction;
      const wasPrivate = isPrivateDrag;

      startPos = null;
      lastFinalPos = null;
      draggedItemId = null;
      draggedShipData = null;
      draggedCombatEntry = null;
      interaction = null;
      isPrivateDrag = false;

      if (activeInteraction) {
        const [, stop] = activeInteraction;
        stop();
      }

      const idsToDelete = wasPrivate ? [lineId, labelId] : [labelId];
      await OBR.scene.local.deleteItems(idsToDelete);

      if (didBroadcast) {
        didBroadcast = false;
        OBR.broadcast.sendMessage(
          BROADCAST_CHANNEL,
          { type: "end", playerId: myPlayerId },
          { destination: "REMOTE" }
        );
      }

      if (itemIdToMove && targetPos && originPos) {
        const movedPx = Math.hypot(targetPos.x - originPos.x, targetPos.y - originPos.y);
        const nextRot = (targetDeg + bowOffset + 360) % 360;
        const rotChanged = Math.abs(((nextRot - originRot + 540) % 360) - 180) > 0.5;

        if (movedPx > 2 || rotChanged) {
          await OBR.scene.items.updateItems([itemIdToMove], (items) => {
            for (const item of items) {
              if (!rotateOnly) {
                item.position = targetPos;
              }
              item.rotation = nextRot;
            }
          });

          // Списываем румбы и футы в бою + сохраняем снимок для Отмены
          if (combatState.active && combatEntry) {
            const liveEntry = combatState.entries.find((e) => e.itemId === itemIdToMove);
            if (liveEntry) {
              combatState.history = combatState.history || [];
              combatState.history.push({
                itemId: itemIdToMove,
                prevPos: originPos,
                prevRot: originRot,
                prevRhumbsUsed: liveEntry.rhumbsUsed || 0,
                prevFeetUsed: liveEntry.feetUsed || 0
              });
              if (combatState.history.length > 20) combatState.history.shift();

              liveEntry.rhumbsUsed = (liveEntry.rhumbsUsed || 0) + turnSpent;
              if (!rotateOnly) {
                liveEntry.feetUsed = (liveEntry.feetUsed || 0) + feetSpent;
              }
              await saveCombatState();
            }
          }
        }
      }
    },

    async onToolDragCancel() {
      const wasPrivate = isPrivateDrag;

      startPos = null;
      lastFinalPos = null;
      draggedItemId = null;
      draggedShipData = null;
      draggedCombatEntry = null;
      isPrivateDrag = false;

      if (interaction) {
        const [, stop] = interaction;
        stop();
        interaction = null;
      }

      const idsToDelete = wasPrivate ? [lineId, labelId] : [labelId];
      await OBR.scene.local.deleteItems(idsToDelete);

      if (didBroadcast) {
        didBroadcast = false;
        OBR.broadcast.sendMessage(
          BROADCAST_CHANNEL,
          { type: "end", playerId: myPlayerId },
          { destination: "REMOTE" }
        );
      }
    }
  });
}

// ---------- СИНХРОНИЗАЦИЯ СЦЕНЫ И КОМНАТЫ ----------

function syncFromMetadata(meta) {
  if (typeof meta[WIND_DIR_KEY] === "number") currentWindFrom = meta[WIND_DIR_KEY];
  if (typeof meta[WIND_FORCE_KEY] === "number") currentWindForce = meta[WIND_FORCE_KEY];
  if (typeof meta[FEET_PER_CELL_KEY] === "number") feetPerCell = meta[FEET_PER_CELL_KEY];
  if (meta[COMBAT_STATE_KEY] && typeof meta[COMBAT_STATE_KEY] === "object") {
    combatState = {
      active: Boolean(meta[COMBAT_STATE_KEY].active),
      round: meta[COMBAT_STATE_KEY].round || 1,
      entries: Array.isArray(meta[COMBAT_STATE_KEY].entries) ? meta[COMBAT_STATE_KEY].entries : [],
      history: Array.isArray(meta[COMBAT_STATE_KEY].history) ? meta[COMBAT_STATE_KEY].history : []
    };
  }
  updateRoomUI();
  renderCombatTracker();
  renderBoundShipsList();
  renderShipCard();
}

function handleSceneItems(items) {
  sceneShips = items.filter((i) => i.metadata && i.metadata[SHIP_DATA_KEY]);
  updateSelectionUI();
  renderBoundShipsList();
  renderCombatTracker();
  renderShipCard();
}

async function refreshSceneShips() {
  if (!(await OBR.scene.isReady())) {
    sceneShips = [];
    renderBoundShipsList();
    renderCombatTracker();
    return;
  }
  const items = await OBR.scene.items.getItems();
  handleSceneItems(items);
}

OBR.onReady(async () => {
  initUI();

  myPlayerId = OBR.player.id;
  isGM = (await OBR.player.getRole()) === "GM";
  myPlayerColor = (await OBR.player.getColor()) || "#6ea8fe";
  selectedTokenIds = (await OBR.player.getSelection()) || [];
  applyRolePermissions();
  updateSelectionUI();

  OBR.player.onChange((player) => {
    isGM = player.role === "GM";
    myPlayerColor = player.color || "#6ea8fe";
    selectedTokenIds = player.selection || [];
    applyRolePermissions();
    updateSelectionUI();
  });

  syncFromMetadata(await OBR.room.getMetadata());
  OBR.room.onMetadataChange(syncFromMetadata);

  await refreshSceneShips();
  OBR.scene.onReadyChange((ready) => {
    if (ready) refreshSceneShips();
    else {
      sceneShips = [];
      closeShipCard();
      renderBoundShipsList();
      renderCombatTracker();
    }
  });
  OBR.scene.items.onChange(handleSceneItems);

  setupBroadcastListener();
  await setupContextMenu();
  await setupTool();
});