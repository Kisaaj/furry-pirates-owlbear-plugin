import OBR, { buildCurve, buildLabel, buildShape } from "https://esm.sh/@owlbear-rodeo/sdk@2.4.0";

const ID = "kisaaj.pirate-compass";
const WIND_DIR_KEY = `${ID}/windFromIndex`;
const WIND_FORCE_KEY = `${ID}/windForceIndex`;
const FEET_PER_CELL_KEY = `${ID}/feetPerCell`;
const BOW_OFFSET_KEY = `${ID}/bowOffset`;
const BOW_ARROW_FOR_KEY = `${ID}/bowArrowFor`;
const BROADCAST_CHANNEL = `${ID}/ruler-label`;
const remoteLabels = new Set();
const remoteTimers = new Map();

const MOVABLE_LAYERS = new Set(["CHARACTER", "MOUNT", "PROP"]);

const RHUMBS = [
  "С (N)", "СкВ (NbE)", "ССВ (NNE)", "СВкС (NEbN)",
  "СВ (NE)", "СВкВ (NEbE)", "ВСВ (ENE)", "ВкС (EbN)",
  "В (E)", "ВкЮ (EbS)", "ВЮВ (ESE)", "ЮВкВ (SEbE)",
  "ЮВ (SE)", "ЮВкЮ (SEbS)", "ЮЮВ (SSE)", "ЮкВ (SbE)",
  "Ю (S)", "ЮкЗ (SbW)", "ЮЮЗ (SSW)", "ЮЗкЮ (SWbS)",
  "ЮЗ (SW)", "ЮЗкЗ (SWbW)", "ЗЮЗ (WSW)", "ЗкЮ (WbS)",
  "З (W)", "ЗкС (WbN)", "ЗСЗ (WNW)", "СЗкЗ (NWbW)",
  "СЗ (NW)", "СЗкС (NWbN)", "ССЗ (NNW)", "СкЗ (NbW)"
];

const WIND_FORCES = [
  "Полный штиль",
  "Слабый ветерок",
  "Лёгкий ветер",
  "Ровный ветер",
  "Умеренный ветер",
  "Сильный ветер",
  "Шторм"
];

const SHIPS = {
  none: { name: "— Только компас —", turn: "—" },
  east_indian: {
    name: "Ост-индский корабль (прямые)", turn: "1 румб/мин",
    speeds: {
      1: ["1.6/0.7", "2.1/0.9", "1.6/0.7", "1.1/0.4", "-0.1/-0.1", "-0.1/-0.1"],
      2: ["3.3/1.3", "4.0/1.6", "2.9/1.1", "1.4/0.5", "-0.3/-0.3", "-0.3/-0.3"],
      3: ["4.5/1.8", "5.5/2.2", "4.0/1.6", "2.5/1.0", "-0.4/-0.5", "-0.5/-0.5"],
      4: ["5.5/2.2", "10.0/4.0", "7.0/2.8", "3.5/1.4", "-0.6/-0.6", "-0.6/-0.6"],
      5: ["9.1/3.6", "12.2/4.9", "9.5/3.8", "5.0/2.0", "-0.8/-0.8", "-0.8/-0.8"],
      6: ["4.8/1.9", "6.0/2.4", "2.7/1.8", "3.0/1.2", "-0.5/-0.5", "-0.5/-0.5"]
    }
  },
  warship_1: {
    name: "Военный 1-го ранга (прямые)", turn: "1 румб/мин",
    speeds: {
      1: ["1.5/0.6", "2.0/0.8", "1.5/0.6", "1.0/0.4", "-0.1/-0.1", "-0.1/-0.1"],
      2: ["3.3/1.3", "4.0/1.6", "3.0/1.2", "1.5/0.6", "-0.3/-0.3", "-0.3/-0.3"],
      3: ["4.5/1.8", "5.5/2.2", "4.0/1.6", "2.5/1.0", "-0.4/-0.4", "-0.4/-0.4"],
      4: ["5.5/2.2", "9.8/3.9", "7.0/2.8", "3.5/1.4", "-0.5/-0.5", "-0.5/-0.5"],
      5: ["8.0/3.2", "11.8/4.7", "9.5/3.8", "5.0/2.0", "-0.7/-0.7", "-0.7/-0.7"],
      6: ["4.8/1.9", "6.0/2.4", "2.7/1.8", "3.0/1.2", "-0.5/-0.5", "-0.5/-0.5"]
    }
  },
  warship_2: {
    name: "Военный 2-го ранга (прямые)", turn: "1 румб/мин",
    speeds: {
      1: ["1.6/0.7", "2.1/0.9", "1.6/0.7", "1.1/0.4", "-0.2/-0.2", "-0.2/-0.2"],
      2: ["3.4/1.4", "4.1/1.7", "3.1/1.2", "1.5/0.6", "-0.3/-0.3", "-0.3/-0.3"],
      3: ["4.6/1.9", "5.6/2.3", "4.1/1.6", "2.5/1.0", "-0.4/-0.4", "-0.4/-0.4"],
      4: ["5.6/2.3", "10.0/4.0", "7.3/2.9", "3.5/1.4", "-0.5/-0.5", "-0.5/-0.5"],
      5: ["9.1/3.6", "12.0/4.8", "9.5/3.8", "5.0/2.0", "-0.8/-0.8", "-0.8/-0.8"],
      6: ["4.8/1.9", "6.0/2.4", "2.7/1.8", "3.0/1.2", "-0.5/-0.5", "-0.5/-0.5"]
    }
  },
  warship_3: {
    name: "Военный 3-го ранга (прямые)", turn: "2 румба/мин",
    speeds: {
      1: ["1.8/0.7", "2.3/0.9", "2.0/0.8", "1.0/0.4", "-0.2/-0.2", "-0.2/-0.2"],
      2: ["3.5/1.4", "4.5/1.8", "3.8/1.3", "2.3/0.9", "-0.4/-0.4", "-0.4/-0.4"],
      3: ["4.8/1.9", "6.0/2.4", "5.0/1.8", "3.0/1.2", "-0.5/-0.5", "-0.5/-0.5"],
      4: ["6.0/2.4", "10.5/4.2", "7.5/3.0", "3.8/1.5", "-0.6/-0.6", "-0.6/-0.6"],
      5: ["10.2/4.1", "12.8/5.1", "9.3/3.7", "5.3/2.1", "-1.0/-1.0", "-1.0/-1.0"],
      6: ["4.8/1.9", "6.0/2.4", "4.5/1.8", "3.0/1.2", "-0.5/-0.5", "-0.5/-0.5"]
    }
  },
  warship_4: {
    name: "Военный 4-го ранга (прямые)", turn: "2 румба/мин",
    speeds: {
      1: ["2.0/0.8", "2.5/1.0", "2.0/0.8", "1.3/0.5", "-0.2/-0.2", "-0.2/-0.2"],
      2: ["4.0/1.6", "5.0/2.0", "3.8/1.5", "2.5/1.0", "-0.4/-0.4", "-0.4/-0.4"],
      3: ["5.0/2.0", "6.5/2.6", "5.0/2.0", "3.3/1.3", "-0.5/-0.5", "-0.5/-0.5"],
      4: ["6.3/2.5", "8.0/3.2", "6.0/2.4", "4.0/1.6", "-0.6/-0.6", "-0.6/-0.6"],
      5: ["8.8/3.5", "11.0/4.4", "8.3/3.3", "5.5/2.2", "-0.9/-0.9", "-0.9/-0.9"],
      6: ["4.5/1.8", "5.5/2.2", "4.3/1.7", "3.3/1.3", "-0.4/-0.4", "-0.4/-0.4"]
    }
  },
  brig: {
    name: "Бриг (прямые)", turn: "2 румба/мин",
    speeds: {
      1: ["1.8/0.7", "2.3/0.9", "1.8/0.7", "1.3/0.5", "-0.4/-0.4", "-0.4/-0.4"],
      2: ["2.5/1.0", "3.0/1.2", "2.3/0.9", "1.5/0.6", "-0.5/-0.5", "-0.5/-0.5"],
      3: ["4.0/1.6", "5.0/2.0", "3.8/1.5", "2.5/1.0", "-0.4/-0.4", "-0.4/-0.4"],
      4: ["5.5/2.2", "8.0/3.2", "6.0/2.4", "3.5/1.4", "-1.0/-1.0", "-1.0/-1.0"],
      5: ["10.0/4.0", "10.5/4.2", "8.0/3.2", "5.0/2.0", "-1.2/-1.2", "-1.2/-1.2"],
      6: ["1.5/0.6", "2.0/0.8", "1.5/0.6", "1.0/0.4", "-0.5/-0.5", "-0.5/-0.5"]
    }
  },
  brigantine: {
    name: "Бригантина (смешанные)", turn: "3 румба/мин",
    speeds: {
      1: ["3.2/1.3", "4.2/1.6", "3.5/1.4", "2.3/0.9", "1.5/0.6", "-0.4/-0.4"],
      2: ["4.3/1.6", "5.6/2.2", "4.5/1.8", "3.0/1.2", "2.0/0.8", "-0.5/-0.5"],
      3: ["6.2/3.0", "9.5/3.8", "7.4/3.0", "5.0/2.0", "3.0/1.2", "-0.8/-0.8"],
      4: ["8.0/3.6", "12.3/5.0", "9.5/3.8", "5.6/2.2", "3.3/1.3", "-1.1/-1.1"],
      5: ["9.5/3.8", "11.5/4.6", "8.9/3.5", "6.8/2.7", "3.8/1.5", "-1.0/-1.0"],
      6: ["4.3/1.5", "5.3/2.0", "4.0/1.6", "2.8/1.1", "2.0/0.8", "-0.5/-0.4"]
    }
  },
  corvette: {
    name: "Корвет (прямые)", turn: "2 румба/мин",
    speeds: {
      1: ["4.0/1.6", "5.0/2.0", "3.8/1.5", "2.5/1.0", "-0.4/-0.4", "-0.4/-0.4"],
      2: ["4.8/1.9", "6.0/2.4", "4.5/1.8", "3.0/1.1", "-0.5/-0.5", "-0.5/-0.5"],
      3: ["6.8/2.7", "8.5/3.4", "6.5/2.6", "4.3/1.7", "-0.7/-0.7", "-0.7/-0.7"],
      4: ["8.5/3.4", "10.8/4.3", "8.0/3.2", "5.5/2.2", "-0.9/-0.9", "-0.9/-0.9"],
      5: ["10.0/4.0", "12.5/5.0", "9.0/3.6", "6.5/2.6", "-1.1/-1.1", "-1.1/-1.1"],
      6: ["4.8/1.9", "6.0/2.4", "4.5/1.8", "3.0/1.2", "-0.5/-0.5", "-0.5/-0.5"]
    }
  },
  dhow: {
    name: "Доу (латинские)", turn: "4 румба/мин",
    speeds: {
      1: ["4.3/1.7", "5.3/2.1", "4.0/1.6", "2.8/1.1", "2.0/0.8", "-0.4/-0.4"],
      2: ["5.8/2.3", "7.3/2.9", "5.5/2.2", "4.0/1.6", "2.8/1.1", "-0.5/-0.5"],
      3: ["6.8/2.7", "8.5/3.4", "6.5/2.6", "4.3/1.7", "3.3/1.3", "-0.7/-0.7"],
      4: ["7.8/3.1", "10.3/4.1", "7.5/3.0", "5.0/2.0", "3.5/1.4", "-0.8/-0.8"],
      5: ["9.3/3.7", "11.8/4.7", "9.0/3.6", "7.0/2.8", "4.3/1.7", "-1.0/-1.0"],
      6: ["3.5/1.4", "4.5/1.8", "3.5/1.4", "2.3/0.9", "1.8/0.7", "-0.4/-0.4"]
    }
  },
  flute: {
    name: "Флейт (прямые)", turn: "2 румба/мин",
    speeds: {
      1: ["2.9/1.2", "3.7/1.5", "1.8/0.7", "1.3/0.5", "-0.4/-0.4", "-0.4/-0.4"],
      2: ["3.7/1.5", "4.5/1.8", "2.9/1.1", "2.0/0.8", "-0.5/-0.5", "-0.5/-0.5"],
      3: ["5.1/2.0", "7.2/2.9", "5.0/2.0", "2.5/1.0", "-0.8/-0.8", "-0.8/-0.8"],
      4: ["6.6/2.6", "9.0/3.6", "5.3/2.1", "3.5/1.4", "-1.2/-1.2", "-1.2/-1.2"],
      5: ["9.0/3.6", "10.0/4.0", "7.5/3.0", "4.8/1.9", "-1.5/-1.5", "-1.5/-1.5"],
      6: ["1.5/0.6", "2.0/0.8", "1.5/0.6", "1.0/0.4", "-0.2/-0.2", "-0.2/-0.2"]
    }
  },
  frigate: {
    name: "Фрегат (прямые)", turn: "2 румба/мин",
    speeds: {
      1: ["3.8/1.5", "4.8/1.9", "3.4/1.5", "2.5/1.0", "-0.4/-0.4", "-0.4/-0.4"],
      2: ["4.6/1.9", "5.8/2.3", "4.4/1.8", "2.8/1.1", "-0.5/-0.5", "-0.5/-0.5"],
      3: ["6.8/2.7", "8.5/3.4", "6.5/2.6", "4.3/1.7", "-0.8/-0.7", "-0.8/-0.7"],
      4: ["8.5/3.4", "10.8/4.3", "8.0/3.2", "5.5/2.2", "-0.9/-0.9", "-0.9/-0.9"],
      5: ["10.2/4.1", "12.6/5.0", "9.1/3.6", "6.5/2.6", "-1.1/-1.1", "-1.1/-1.1"],
      6: ["4.8/1.9", "6.0/2.4", "4.5/1.8", "3.0/1.2", "-0.5/-0.5", "-0.5/-0.5"]
    }
  },
  galley: {
    name: "Галера (латинские + вёсла)", turn: "4 румба/мин", calmSpeed: 2.0,
    speeds: {
      1: ["2.0/2.0", "2.3/2.0", "2.0/2.0", "2.0/2.0", "2.0/2.0", "2.0/2.0"],
      2: ["2.5/2.0", "3.0/2.0", "2.3/2.0", "2.0/2.0", "2.0/2.0", "2.0/2.0"],
      3: ["4.0/2.0", "5.0/2.0", "3.8/2.0", "2.5/2.0", "2.0/2.0", "1.8/1.8"],
      4: ["5.5/2.2", "7.5/3.0", "5.8/2.3", "3.5/2.0", "2.5/2.0", "1.7/1.7"],
      5: ["8.0/3.2", "10.5/4.2", "8.0/3.2", "5.0/2.0", "2.8/2.0", "1.0/1.0"],
      6: ["3.0/2.2", "2.3/2.0", "2.0/2.0", "2.0/2.0", "2.0/2.0", "0.5/0.5"]
    }
  },
  junk: {
    name: "Джонка (джонковые)", turn: "4 румба/мин",
    speeds: {
      1: ["4.2/1.7", "5.3/2.1", "4.0/1.6", "2.8/1.1", "2.0/0.8", "-0.4/-0.4"],
      2: ["5.8/2.3", "7.3/2.9", "5.4/2.2", "3.8/1.5", "2.8/1.1", "-0.5/-0.5"],
      3: ["6.8/2.7", "8.5/3.4", "6.5/2.6", "4.3/1.7", "3.3/1.3", "-0.7/-0.7"],
      4: ["7.8/3.1", "10.0/4.0", "7.5/3.0", "5.0/2.0", "3.5/1.4", "-0.8/-0.8"],
      5: ["9.3/3.7", "11.8/4.7", "9.0/3.6", "7.0/2.8", "4.3/1.7", "-1.0/-1.0"],
      6: ["3.5/1.4", "4.5/1.8", "3.5/1.4", "2.3/0.9", "1.8/0.7", "-0.4/-0.4"]
    }
  },
  prao: {
    name: "Прао (латинские + вёсла)", turn: "4 румба/мин", calmSpeed: 2.0,
    speeds: {
      1: ["4.4/2.0", "5.5/2.2", "4.2/2.0", "3.0/2.0", "2.5/2.0", "2.0/2.0"],
      2: ["6.0/2.4", "7.3/2.9", "5.5/2.2", "4.0/2.0", "3.0/2.0", "2.0/2.0"],
      3: ["6.8/2.7", "8.5/3.4", "6.5/2.6", "4.3/2.0", "3.3/2.0", "1.8/1.8"],
      4: ["7.8/3.1", "10.0/4.0", "7.5/3.0", "5.2/2.1", "3.4/2.0", "1.7/1.7"],
      5: ["9.3/3.7", "11.8/4.7", "9.0/3.6", "7.0/2.8", "4.5/2.0", "1.5/1.5"],
      6: ["3.5/2.0", "4.5/2.0", "3.5/2.0", "2.3/2.0", "2.0/2.0", "0.5/0.5"]
    }
  },
  schooner: {
    name: "Шхуна (косые)", turn: "4 румба/мин",
    speeds: {
      1: ["4.5/1.8", "5.4/2.2", "4.0/1.6", "2.9/1.2", "2.0/0.8", "-0.4/-0.4"],
      2: ["5.8/2.3", "7.3/2.9", "5.6/2.2", "4.0/1.6", "2.8/1.1", "-0.5/-0.5"],
      3: ["6.8/2.7", "8.5/3.4", "6.5/2.6", "4.3/1.7", "3.3/1.3", "-0.7/-0.7"],
      4: ["7.8/3.1", "10.0/4.0", "7.5/3.0", "5.0/2.0", "3.5/1.4", "-0.8/-0.8"],
      5: ["9.3/3.7", "11.8/4.7", "9.0/3.6", "7.0/2.8", "4.3/1.7", "-1.0/-1.0"],
      6: ["3.5/1.4", "4.5/1.8", "3.5/1.4", "2.3/0.9", "1.8/0.7", "-0.6/-0.6"]
    }
  },
  sloop: {
    name: "Шлюп (косые)", turn: "4 румба/мин",
    speeds: {
      1: ["4.3/1.7", "5.3/2.1", "4.0/1.6", "2.8/1.1", "2.3/0.9", "-0.4/-0.4"],
      2: ["5.8/2.3", "7.3/2.9", "5.5/2.2", "3.8/1.5", "2.8/1.1", "-0.5/-0.5"],
      3: ["6.8/2.7", "8.5/3.4", "6.5/2.6", "4.3/1.7", "3.3/1.3", "-0.7/-0.7"],
      4: ["7.8/3.1", "10.0/4.0", "7.5/3.0", "5.0/2.0", "3.6/1.4", "-0.8/-0.8"],
      5: ["9.3/3.7", "11.8/4.7", "9.0/3.6", "7.0/2.8", "4.3/1.7", "-1.0/-1.0"],
      6: ["3.5/1.4", "4.5/1.8", "3.5/1.4", "2.3/0.9", "1.8/0.7", "-0.4/-0.4"]
    }
  },
  xebec: {
    name: "Шебека (смешанные)", turn: "3 румба/мин",
    speeds: {
      1: ["3.5/1.4", "4.5/1.8", "3.5/1.4", "2.3/0.9", "1.5/0.6", "-0.4/-0.4"],
      2: ["4.8/1.9", "6.0/2.4", "4.5/1.8", "3.0/1.2", "2.0/0.8", "-0.5/-0.5"],
      3: ["6.8/3.1", "10.0/4.0", "7.5/3.0", "5.0/2.0", "3.0/1.2", "-0.8/-0.8"],
      4: ["8.1/3.2", "12.2/4.9", "9.5/3.8", "5.6/2.2", "3.3/1.3", "-1.1/-1.1"],
      5: ["9.5/3.8", "11.5/4.6", "9.0/3.6", "6.8/2.7", "3.8/1.5", "-1.0/-1.0"],
      6: ["4.3/1.7", "5.3/2.1", "4.0/1.6", "2.8/1.1", "2.0/0.8", "-0.4/-0.4"]
    }
  },
  lugger: {
    name: "Люггер (люгерные)", turn: "4 румба/мин",
    speeds: {
      1: ["4.1/1.6", "5.2/2.0", "3.9/1.6", "2.6/1.0", "2.0/0.8", "-0.4/-0.4"],
      2: ["5.6/2.2", "7.0/2.8", "5.3/2.1", "3.6/1.4", "2.6/1.0", "-0.5/-0.5"],
      3: ["6.8/2.7", "8.5/3.4", "6.5/2.6", "4.3/1.7", "3.3/1.3", "-0.6/-0.6"],
      4: ["7.5/3.0", "9.5/3.8", "7.3/2.9", "4.7/1.9", "3.0/1.2", "-0.8/-0.8"],
      5: ["8.8/3.5", "11.0/4.4", "8.5/3.4", "6.5/2.6", "3.9/1.6", "-0.9/-0.9"],
      6: ["3.5/1.4", "4.5/1.8", "3.5/1.4", "2.3/0.9", "1.8/0.7", "-0.4/-0.4"]
    }
  },
  yawl: {
    name: "Йол (косые)", turn: "4 румба/мин",
    speeds: {
      1: ["4.5/1.8", "5.4/2.2", "4.2/1.7", "3.0/1.2", "2.3/0.9", "-0.4/-0.4"],
      2: ["6.0/2.4", "7.9/3.0", "5.6/2.2", "4.0/1.6", "3.0/1.2", "-0.5/-0.5"],
      3: ["6.8/2.7", "8.5/3.4", "6.5/2.6", "4.3/1.7", "3.3/1.3", "-0.6/-0.6"],
      4: ["7.6/3.0", "9.7/3.9", "7.2/2.9", "4.8/1.9", "3.2/1.3", "-0.7/-0.7"],
      5: ["9.0/3.6", "11.5/4.6", "8.8/3.5", "6.8/2.7", "4.0/1.6", "-0.8/-0.8"],
      6: ["3.5/1.4", "4.5/1.8", "3.5/1.4", "2.3/0.9", "1.8/0.7", "-0.4/-0.4"]
    }
  }
};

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

function getSpeedText(col) {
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

function initUI() {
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

  const shipSelect = document.getElementById("shipSelect");
  Object.entries(SHIPS).forEach(([key, ship]) => {
    const opt = document.createElement("option");
    opt.value = key;
    opt.textContent = ship.name;
    shipSelect.appendChild(opt);
  });
  shipSelect.value = selectedShipId;
  document.getElementById("turnRateLabel").textContent = SHIPS[selectedShipId].turn;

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
}

function buildRulerItems(lineId, labelId, startPos, endPos, text, color) {
  const line = buildCurve()
    .id(lineId)
    .points([startPos, endPos])
    .strokeColor(color || "#6ea8fe")
    .strokeWidth(4)
    .strokeDash([10, 6])
    .fillOpacity(0)
    .disableHit(true)
    .build();

  const label = buildLabel()
    .id(labelId)
    .position({ x: endPos.x, y: endPos.y - 32 })
    .plainText(text)
    .backgroundColor("#181c28")
    .backgroundOpacity(0.9)
    .disableHit(true)
    .build();

  return [line, label];
}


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

async function setupTool() {
  const iconUrl = new URL("./icon.svg", window.location.href).href;

  await OBR.tool.create({
    id: `${ID}/tool`,
    icons: [{ icon: iconUrl, label: "Компас (32 румба)" }],
    defaultMode: `${ID}/mode`
  });

  let startPos = null;
  let lastEndPos = null;
  let lastDeg = 0;
  let lastShiftKey = false;
  let draggedItemId = null;
  let draggedBowOffset = 0;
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
        startPos = { ...target.position };
        interactionItems.push(target);
      } else {
        draggedItemId = null;
        draggedBowOffset = 0;
        startPos = event.pointerPosition;
      }

      lastEndPos = null;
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
      const endPos = event.pointerPosition;
      const dx = endPos.x - startPos.x;
      const dy = endPos.y - startPos.y;
      const pxDist = Math.hypot(dx, dy);

      const deg = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
      const rhumbIndex = Math.round(deg / 11.25) % 32;
      const rotateOnly = Boolean(event.shiftKey);

      lastEndPos = endPos;
      lastDeg = deg;
      lastShiftKey = rotateOnly;

      let diff = Math.abs(rhumbIndex - currentWindFrom);
      if (diff > 16) diff = 32 - diff;

      const pos = getPointOfSail(diff);
      const speedLine = getSpeedText(pos.col);

      const feet = Math.round((pxDist / gridDpi) * feetPerCell);
      const rangeBand = getRangeBand(feet);

      const lines = [
        `${RHUMBS[rhumbIndex]} (${deg.toFixed(1)}°)`,
        `${diff} румб. от ветра • ${pos.name}`
      ];
      if (speedLine) lines.push(speedLine);
      lines.push(rotateOnly ? "Поворот на месте (Shift)" : `${feet} фт • ${rangeBand}`);
      const text = lines.join("\n");

      const nextRot = (deg + draggedBowOffset + 360) % 360;

      if (interaction) {
        const [update] = interaction;
        update((drafts) => {
          for (const item of drafts) {
            if (item.id === lineId) {
              item.points = [startPos, endPos];
            } else if (draggedItemId && item.id === draggedItemId && pxDist > 5) {
              item.position = rotateOnly ? startPos : endPos;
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
              item.points = [startPos, endPos];
            } else if (item.id === labelId) {
              item.position = { x: endPos.x, y: endPos.y - 32 };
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
          { type: "update", playerId: myPlayerId, endPos, text },
          { destination: "REMOTE" }
        );
      }
    },

    async onToolDragEnd(_, event) {
      const itemIdToMove = draggedItemId;
      const targetPos = lastEndPos;
      const targetDeg = lastDeg;
      const originPos = startPos;
      const bowOffset = draggedBowOffset;
      const rotateOnly = Boolean(event?.shiftKey ?? lastShiftKey);
      const activeInteraction = interaction;
      const wasPrivate = isPrivateDrag;

      startPos = null;
      lastEndPos = null;
      draggedItemId = null;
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
        if (movedPx > 5) {
          await OBR.scene.items.updateItems([itemIdToMove], (items) => {
            for (const item of items) {
              if (!rotateOnly) {
                item.position = targetPos;
              }
              item.rotation = (targetDeg + bowOffset + 360) % 360;
            }
          });
        }
      }
    },

    async onToolDragCancel() {
      const wasPrivate = isPrivateDrag;

      startPos = null;
      lastEndPos = null;
      draggedItemId = null;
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

function syncFromMetadata(meta) {
  if (typeof meta[WIND_DIR_KEY] === "number") currentWindFrom = meta[WIND_DIR_KEY];
  if (typeof meta[WIND_FORCE_KEY] === "number") currentWindForce = meta[WIND_FORCE_KEY];
  if (typeof meta[FEET_PER_CELL_KEY] === "number") feetPerCell = meta[FEET_PER_CELL_KEY];
  updateRoomUI();
}

OBR.onReady(async () => {
  initUI();

  myPlayerId = OBR.player.id;
  isGM = (await OBR.player.getRole()) === "GM";
  myPlayerColor = (await OBR.player.getColor()) || "#6ea8fe";
  applyRolePermissions();

  OBR.player.onChange((player) => {
    isGM = player.role === "GM";
    myPlayerColor = player.color || "#6ea8fe";
    applyRolePermissions();
  });

  syncFromMetadata(await OBR.room.getMetadata());
  OBR.room.onMetadataChange(syncFromMetadata);

  setupBroadcastListener();
  await setupContextMenu();
  await setupTool();
});