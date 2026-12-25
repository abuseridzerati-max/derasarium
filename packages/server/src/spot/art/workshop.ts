import { blue, cream, gold, green, ink, mint, paper, plant, rust, sideHatch, teal, type Scene } from "./ink";

function pin(a: Parameters<Scene["background"]>[0], x: number, y: number) {
  a.oval(x, y, 5, 5, "#997456", ink, 1.8);
  a.oval(x - 1, y - 1, 2, 2, cream);
}

export const workshop: Scene = {
  name: "Woodcraft Studio",
  background(a) {
    a.box(0, 0, 800, 600, "#f3d6a2");
    a.box(0, 419, 800, 181, "#c68354");
    a.line("M0 532 H800 M0 569 H800 M115 531 L83 600 M314 531 L297 600 M532 531 L555 600 M715 531 L752 600", "#a56345", 3);
    a.box(32, 27, 736, 259, "#b17a52", 17, ink, 4);
    a.box(46, 40, 708, 232, "#e5b67d", 10, ink, 2.7);
    for (let x = 64; x < 745; x += 22) {
      for (let y = 58; y < 265; y += 21) a.oval(x, y, 1.7, 1.7, "#a46f47");
    }
    a.line("M32 261 H768", "#835139", 3);
    a.box(0, 400, 800, 48, "#a16340", 0, ink, 4);
    a.shape("M0 388 H800 V411 H0 Z", "#efb375", ink, 3);
    a.box(37, 443, 99, 85, "#77998a", 8, ink, 4);
    a.box(665, 442, 96, 86, "#77998a", 8, ink, 4);
    a.box(50, 456, 73, 55, "#93b49a", 5, ink, 2);
    a.box(677, 456, 72, 55, "#93b49a", 5, ink, 2);
    a.box(181, 492, 440, 35, "#a46845", 5, ink, 4);
    a.box(179, 484, 444, 13, "#e8a86b", 3, ink, 3);
    a.box(14, 445, 18, 100, "#a96e49", 3, ink, 3);
    a.box(770, 445, 18, 100, "#a96e49", 3, ink, 3);
    a.line("M42 434 H146 M230 425 H376 M472 436 H621 M639 421 H761", "#d9925e", 3);
    a.line("M28 362 H92 M132 344 H199 M557 331 H611 M694 374 H768", "#d7aa79", 2);
    sideHatch(a, 237, 459, 6, "#b18159");
    sideHatch(a, 520, 457, 5, "#b18159");
    sideHatch(a, 545, 545, 4, "#9e5e3f");
  },
  features: [
    [100, 104, (a, changed) => {
      pin(a, 1, -50);
      a.line("M0 -45 V-31", ink, 3);
      a.shape("M-7 -27 H10 L13 43 Q3 52 -7 43 Z", "#bd7b4f", ink);
      a.line("M5 -12 V35", "#efa768", 2.6);
      a.shape(changed ? "M-36 -31 L-22 -43 H31 L40 -25 L30 -13 H-22 Z" : "M-38 -29 H-19 L-13 -40 H24 L39 -27 L29 -15 H-38 Z", changed ? "#484f50" : "#7a918b", ink, 3);
      a.line("M-20 -30 H22", "#d9ded3", 3);
    }],
    [298, 108, (a, changed) => {
      pin(a, 0, -52);
      a.line("M0 -48 V-27", ink, 3);
      a.shape("M-29 -31 H28 L39 -5 L26 29 H-28 L-40 -5 Z", changed ? "#ec9f5a" : teal, ink, 3);
      a.box(-22, -21, 44, 26, changed ? "#fff1ba" : "#b5ddd0", 6, ink);
      if (changed) a.line("M-11 -8 H12 M-11 -2 H12", rust, 3);
      else a.oval(0, -8, 9, 8, gold, ink, 2);
      a.shape("M24 20 H50 V28 H24 Z", gold, ink, 2);
      if (changed) a.shape("M24 20 H61 V28 H24 Z", gold, ink, 2);
    }],
    [494, 105, (a, changed) => {
      pin(a, 0, -48);
      a.line("M0 -45 V-28", ink, 3);
      a.shape(changed ? "M-40 -27 H41 L35 38 H-37 Z" : "M-38 -24 L-2 -37 L42 -16 L4 37 L-34 31 Z", paper, ink);
      if (changed) {
        a.shape("M-18 13 V-3 L1 -18 L20 -3 V13 Z", "", teal, 2.8);
        a.box(-4, 1, 8, 12, gold, 1, teal, 1.8);
      } else {
        a.oval(1, 0, 16, 14, "", teal, 2.8);
        a.line("M-20 14 L23 -13 M-17 -11 L19 12", teal, 2.3);
      }
    }],
    [690, 115, (a, changed) => {
      pin(a, 1, -49);
      a.line("M1 -44 V-30", ink, 3);
      a.shape(changed ? "M-40 -25 H-9 V17 L39 17 V36 H-42 Z" : "M-41 -23 H42 V1 H-17 V36 H-41 Z", "#f9c45d", ink, 3);
      if (changed) a.line("M-25 -17 v7 m0 7 v7 m0 7 v7 m9 8 h8 m7 0 h8 m7 0 h8", "#996446", 2.5);
      else a.line("M-24 -14 v7 m10 -7 v5 m10 -5 v7 m10 -7 v5 m10 -5 v7 m10 -7 v5 M-32 9 h7 m-7 10 h7 m-7 9 h7", "#996446", 2.5);
    }],
    [107, 325, (a, changed) => {
      a.box(-36, -13, 72, 72, changed ? "#6cba94" : "#79a9bf", 7, ink);
      a.oval(0, -13, 36, 9, "#a3c6c4", ink);
      a.line("M-20 -10 L-28 -44 M13 -10 L18 -44", ink, 5);
      a.box(-34, -54, 13, 24, rust, 3, ink);
      if (changed) a.shape("M9 -28 L11 -49 Q23 -56 30 -46 L24 -28 Z", gold, ink);
      else a.box(12, -53, 13, 24, gold, 3, ink);
      if (changed) a.oval(0, 24, 14, 14, paper, ink);
      else a.box(-16, 13, 32, 24, paper, 3, ink);
      a.line("M-29 5 V46", cream, 2.3);
    }],
    [294, 319, (a, changed) => {
      a.oval(0, 57, 65, 6, "#b77d4f");
      a.box(-62, 12, 124, 43, "#d39b62", 6, ink, 3);
      a.box(-57, 8, 114, 12, "#f0c07a", 4, ink);
      a.line("M-53 43 Q-17 36 20 43 H50", "#995f42", 2);
      if (changed) {
        a.shape("M-42 7 L-30 -22 L-14 7 M-6 7 L10 -22 L24 7 M32 7 L44 -12 L55 7", mint, ink);
      } else {
        a.box(-46, -12, 49, 22, teal, 4, ink);
        a.box(8, -20, 42, 30, blue, 4, ink);
      }
    }],
    [494, 323, (a, changed) => {
      a.box(-61, 40, 122, 16, "#c3885a", 4, ink, 2.8);
      a.shape("M-53 1 L-12 -37 L26 -5 V42 H-53 Z", "#ffd190", ink, 3);
      a.shape("M-59 -1 L-13 -44 L33 -6 L30 6 L-13 -29 L-54 8 Z", changed ? green : rust, ink, 3);
      if (changed) a.shape("M-30 40 V16 Q-12 -3 5 16 V40 Z", "#845d48", ink);
      else a.oval(-15, 16, 12, 12, "#845d48", ink);
      a.line("M8 30 H21 M-46 20 H-38", "#bf8759", 2.5);
    }],
    [692, 327, (a, changed) => plant(a, changed, "#e1a35d")],
    [88, 481, (a, changed) => {
      if (changed) {
        a.oval(0, 0, 21, 15, "#406e68", ink);
        a.oval(0, 0, 8, 7, gold, ink, 2);
      } else {
        a.box(-26, -8, 52, 16, "#406e68", 5, ink);
        a.line("M-14 0 H14", cream, 2.8);
      }
    }],
    [293, 527, (a, changed) => {
      a.shape("M-55 37 Q-55 12 -34 2 L-24 -9 H35 Q47 12 56 37 Z", "#d49b5c", ink, 3);
      a.oval(-33, 25, 12, 10, "#f7c882", ink, 2);
      a.oval(32, 25, 12, 10, "#f7c882", ink, 2);
      if (changed) a.shape("M-16 8 L-10 -22 H28 L34 8 Z", mint, ink, 2.8);
      else a.line("M-11 7 Q6 -30 24 7", ink, 4);
    }],
    [508, 523, (a, changed) => {
      a.oval(0, 44, 50, 6, "#a66b4b");
      a.box(-44, 3, 88, 40, changed ? "#5c9a91" : "#d39963", 6, ink, 3);
      a.box(-48, -6, 96, 15, changed ? mint : "#f6c484", 4, ink);
      if (changed) a.line("M-29 21 H25 M-29 29 H25", cream, 3);
      else a.shape("M-16 18 H16 L12 33 H-12 Z", "#a26945", ink, 2);
    }],
    [716, 484, (a, changed) => {
      if (changed) {
        a.box(-22, -7, 44, 14, "#406e68", 3, ink);
        a.line("M-12 0 H12", cream, 2.8);
      } else {
        a.oval(0, 0, 17, 13, "#406e68", ink);
        a.oval(0, 0, 6, 6, gold, ink, 2);
      }
    }],
  ],
};

