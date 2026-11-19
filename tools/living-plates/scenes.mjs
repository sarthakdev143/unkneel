// Living plate scenes. Coordinates are plate pixels (1376×768). See living.js for what each knob does.
//
// frozen.shapes  the people and their weapons: their pixels never move.
// flow.regions   where painted smoke may drift (gain 0..1); hard edges inside are kept still too.
// fog            far banks and near wisps: [cells per screen height, drift x, drift y (cells/s), warp].
// lights         lamps that throw shafts through the fog.
// motes          embers or dust (kind 'ember') and rain (kind 'rain'): spawn ellipses [cx, cy, rx, ry, weight].

export const ART = 'D:/Sarthak/Coding/My Codes/Vibe-coding/unkneel/unkneel-art/plates';

export const scenes = {
  menu: {
    plate: 'plate-8.png',
    seconds: 10,
    fps: 30,
    out: [1376, 768],
    flow: {
      wind: [1, -0.2],
      disp: 26,
      cycles: 4,
      turn: 1.1,
      edge: [0.03, 0.11],
      regions: [
        { shape: [700, 0, 1376, 600], gain: 1 },
        { shape: [0, 0, 560, 768], gain: 0.9 },
        { shape: [540, 0, 760, 540], gain: 0.55 },
      ],
    },
    frozen: {
      feather: 10,
      dilate: 6,
      shapes: [
        [[755, 262], [800, 248], [828, 192], [870, 194], [910, 203], [935, 235], [962, 260], [1003, 266], [1026, 320], [1030, 420], [1012, 452], [1002, 540], [1008, 708], [902, 708], [904, 600], [878, 560], [848, 480], [858, 400], [818, 330], [756, 298]],
        [[1014, 292], [1038, 238], [1082, 230], [1118, 254], [1162, 298], [1188, 380], [1182, 470], [1198, 652], [1128, 652], [1100, 604], [1096, 668], [1056, 668], [1056, 560], [1064, 450], [1038, 380], [1020, 330]],
        [[1158, 280], [1184, 250], [1224, 256], [1258, 298], [1276, 332], [1292, 420], [1284, 560], [1268, 642], [1202, 642], [1198, 580], [1178, 470], [1168, 380]],
        [[1250, 300], [1268, 280], [1308, 288], [1338, 330], [1354, 420], [1348, 604], [1298, 612], [1278, 540], [1268, 420]],
        [926, 112, 952, 262],
        [890, 112, 980, 150],
      ],
    },
    cam: [2.5, 0.012, 1.02],
    fog: {
      tint: [0.5, 0.56, 0.64],
      far: [2.2, 0.04, -0.008, 1.4],
      near: [4.6, 0.16, -0.035, 1.1],
      amt: 0.1,
      nearAmt: 0.05,
      band: [0.15, 0.9, 0.85, 1],
      overPeople: 0.5,
    },
    lights: [{ at: [936, 128], radius: 330, strength: 0.5, color: [1, 0.96, 0.88] }],
    rays: 0.55,
    lightsThreshold: 0.74,
    flick: 0.03,
    bloom: 0.05,
    fire: { gain: 2.2 },
    fireFlick: 0.14,
    haze: 1.3,
    grain: 0.016,
    motes: [
      {
        kind: 'ember',
        count: 150,
        spawn: [[1180, 360, 220, 190, 0.45], [650, 480, 170, 110, 0.3], [1160, 640, 230, 80, 0.25]],
        vel: [40, -48],
        spread: 0.35,
        cycles: [2, 4],
        size: [0.8, 2],
        near: 2.1,
        wobble: 14,
        shutter: 0.03,
        fade: [0.12, 0.6],
        hot: [1, 0.86, 0.55],
        cool: [1, 0.36, 0.07],
        alpha: 1.5,
      },
    ],
  },

  lobby: {
    plate: 'plate-7.png',
    seconds: 10,
    fps: 30,
    out: [1376, 768],
    flow: {
      wind: [1, -0.04],
      disp: 24,
      cycles: 4,
      turn: 0.6,
      edge: [0.03, 0.1],
      regions: [
        { shape: [0, 470, 930, 660], gain: 1 },
        { shape: [380, 140, 800, 470], gain: 0.7 },
        { shape: [0, 0, 400, 470], gain: 0.35 },
      ],
    },
    frozen: {
      feather: 10,
      dilate: 6,
      shapes: [
        [750, 255, 892, 668], [868, 280, 982, 652], [925, 222, 1066, 690], [1055, 250, 1196, 670], [1163, 214, 1338, 700],
        [1040, 0, 1376, 768], [905, 20, 930, 145], [880, 18, 955, 50],
      ],
    },
    cam: [2, 0.01, 1.02],
    fog: {
      tint: [0.46, 0.5, 0.56],
      far: [2, 0.05, 0, 1.3],
      near: [5, 0.14, -0.01, 1],
      amt: 0.09,
      nearAmt: 0.06,
      band: [0.45, 0.85, 0.35, 1],
      overPeople: 0.35,
    },
    lights: [
      { at: [916, 34], radius: 170, strength: 0.55, color: [1, 0.95, 0.85] },
      { at: [818, 217], radius: 90, strength: 0.35, color: [1, 0.93, 0.8] },
      { at: [729, 290], radius: 80, strength: 0.3, color: [1, 0.93, 0.8] },
    ],
    rays: 0.6,
    lightsThreshold: 0.7,
    flick: 0.035,
    bloom: 0.05,
    fire: { gain: 1.5 },
    fireFlick: 0.1,
    haze: 0,
    grain: 0.016,
    motes: [
      {
        kind: 'rain',
        count: 320,
        vel: [0.12, 1],
        cycles: [9, 16],
        size: [0.45, 0.9],
        near: 1.8,
        shutter: 0.04,
        hot: [0.78, 0.83, 0.9],
        alpha: 0.45,
      },
      {
        kind: 'ember',
        count: 26,
        spawn: [[420, 620, 360, 50, 1]],
        vel: [26, -14],
        spread: 0.4,
        cycles: [1, 2],
        size: [0.8, 1.6],
        near: 2,
        wobble: 10,
        shutter: 0.03,
        fade: [0.15, 0.6],
        hot: [1, 0.78, 0.45],
        cool: [1, 0.35, 0.07],
        alpha: 1.1,
      },
    ],
  },

  victory: {
    plate: 'plate-3.png',
    seconds: 10,
    fps: 30,
    out: [1376, 768],
    flow: {
      wind: [1, -0.35],
      disp: 26,
      cycles: 4,
      turn: 1.2,
      edge: [0.03, 0.11],
      regions: [
        { shape: [0, 0, 720, 590], gain: 1 },
        { shape: [700, 0, 1376, 340], gain: 0.45 },
        { shape: [500, 470, 1376, 640], gain: 0.7 },
      ],
    },
    frozen: {
      feather: 10,
      dilate: 6,
      shapes: [
        [[740, 245], [800, 245], [815, 290], [838, 330], [842, 390], [825, 420], [810, 480], [805, 600], [795, 634], [725, 634], [722, 560], [712, 470], [676, 452], [688, 420], [700, 330], [718, 295]],
        [[888, 210], [960, 213], [962, 270], [1000, 295], [1018, 350], [1005, 390], [985, 430], [975, 520], [960, 667], [880, 667], [875, 560], [870, 440], [818, 452], [840, 410], [845, 330], [860, 290], [898, 268]],
        [[1058, 262], [1112, 262], [1118, 300], [1148, 330], [1156, 400], [1140, 450], [1130, 560], [1124, 634], [1050, 634], [1045, 560], [1040, 480], [1016, 472], [1025, 350], [1050, 315]],
        [[1195, 242], [1270, 245], [1268, 290], [1310, 320], [1326, 385], [1300, 440], [1290, 520], [1270, 612], [1215, 612], [1195, 520], [1180, 460], [1133, 470], [1160, 430], [1172, 340], [1200, 300]],
        [1116, 255, 1138, 330], [872, 252, 890, 300], [716, 280, 732, 302],
      ],
    },
    cam: [2.5, 0.012, 1.02],
    fog: {
      tint: [0.56, 0.58, 0.62],
      far: [2.2, 0.045, -0.012, 1.4],
      near: [4.8, 0.15, -0.04, 1.1],
      amt: 0.08,
      nearAmt: 0.045,
      band: [0.3, 0.85, 0.5, 1],
      overPeople: 0.4,
    },
    lights: [{ at: [1030, 322], radius: 420, strength: 0.4, color: [1, 0.82, 0.58] }],
    rays: 0.55,
    lightsThreshold: 0.8,
    flick: 0,
    bloom: 0.04,
    fire: { gain: 2.4 },
    fireFlick: 0.18,
    haze: 1.4,
    grain: 0.016,
    motes: [
      {
        kind: 'ember',
        count: 170,
        spawn: [[620, 450, 70, 30, 0.3], [260, 420, 240, 240, 0.45], [1300, 490, 60, 30, 0.25]],
        vel: [32, -44],
        spread: 0.35,
        cycles: [2, 4],
        size: [0.8, 2.1],
        near: 2.2,
        wobble: 14,
        shutter: 0.03,
        fade: [0.12, 0.6],
        hot: [1, 0.86, 0.55],
        cool: [1, 0.36, 0.07],
        alpha: 1.5,
      },
    ],
  },

  defeat: {
    plate: 'plate-2.png',
    seconds: 10,
    fps: 30,
    out: [1376, 768],
    flow: {
      wind: [0.8, -0.3],
      disp: 24,
      cycles: 4,
      turn: 1.1,
      edge: [0.03, 0.11],
      regions: [
        { shape: [220, 240, 860, 580], gain: 1 },
        { shape: [600, 0, 1376, 280], gain: 0.5 },
        { shape: [1180, 150, 1376, 470], gain: 0.7 },
      ],
    },
    frozen: {
      feather: 10,
      dilate: 7,
      shapes: [
        [[850, 140], [880, 106], [940, 103], [975, 133], [990, 153], [1090, 148], [1160, 168], [1237, 250], [1240, 312], [1200, 347], [1195, 420], [1210, 520], [1268, 528], [1284, 610], [1262, 652], [1060, 652], [1050, 600], [985, 612], [985, 657], [853, 662], [853, 620], [868, 560], [858, 470], [878, 400], [903, 345], [868, 287], [803, 272], [803, 228], [840, 213]],
        [813, 450, 902, 668],
      ],
    },
    cam: [2, 0.01, 1.02],
    fog: {
      tint: [0.42, 0.46, 0.52],
      far: [2.2, 0.04, -0.01, 1.4],
      near: [4.6, 0.12, -0.03, 1],
      amt: 0.08,
      nearAmt: 0.05,
      band: [0.25, 0.8, 0.6, 1],
      overPeople: 0.35,
    },
    lights: [],
    rays: 0,
    lightsThreshold: 0.8,
    flick: 0,
    bloom: 0.03,
    fire: { gain: 2.4 },
    fireFlick: 0.2,
    haze: 1.5,
    grain: 0.016,
    motes: [
      {
        kind: 'rain',
        count: 760,
        vel: [0.16, 1],
        cycles: [9, 17],
        size: [0.5, 1.05],
        near: 1.9,
        shutter: 0.045,
        hot: [0.76, 0.81, 0.88],
        alpha: 0.55,
      },
      {
        kind: 'ember',
        count: 110,
        spawn: [[770, 470, 70, 35, 0.4], [1305, 460, 70, 40, 0.35], [1260, 250, 110, 120, 0.25]],
        vel: [26, -50],
        spread: 0.35,
        cycles: [2, 4],
        size: [0.8, 1.9],
        near: 2.1,
        wobble: 12,
        shutter: 0.03,
        fade: [0.12, 0.55],
        hot: [1, 0.86, 0.55],
        cool: [1, 0.36, 0.07],
        alpha: 1.4,
      },
    ],
  },
};

/**
 * The menu-strength pass (owner, 2026-11-19: "the bgs look same as before"). Behind the shell's
 * shade and type the first loops read as a still, so every scene moves more: smoke drifts further,
 * fog banks and wisps are denser and quicker, shafts and lamps pulse harder, embers double, rain
 * thickens, and the camera breathes wider.
 */
function lively(s) {
  s.flow.disp *= 1.7;
  s.cam = [s.cam[0] * 2, s.cam[1] * 2.4, s.cam[2] + 0.015];
  s.fog.amt *= 1.7;
  s.fog.nearAmt *= 2.1;
  s.fog.far = [s.fog.far[0], s.fog.far[1] * 1.5, s.fog.far[2] * 1.5, s.fog.far[3]];
  s.fog.near = [s.fog.near[0], s.fog.near[1] * 1.5, s.fog.near[2] * 1.5, s.fog.near[3]];
  s.rays = (s.rays || 0) * 1.5;
  s.flick = (s.flick || 0) * 2;
  s.bloom = (s.bloom || 0) * 1.5;
  s.fireFlick = (s.fireFlick || 0) * 1.4;
  for (const m of s.motes || []) {
    if (m.kind === 'rain') {
      m.count = Math.round(m.count * 1.5);
      m.alpha *= 1.5;
    } else {
      m.count = Math.round(m.count * 2.1);
      m.alpha *= 1.45;
      m.size = [m.size[0] * 1.2, m.size[1] * 1.3];
    }
  }
  return s;
}
for (const key of Object.keys(scenes)) lively(scenes[key]);
