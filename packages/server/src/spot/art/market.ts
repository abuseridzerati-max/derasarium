import { bird, citrus, cloud, cream, flower, gold, green, ink, mint, paper, plant, rust, sideHatch, teal, type Illustration, type Scene } from "./ink";

function basket(a: Illustration, color: string) {
  a.shape("M-58 8 H58 L46 42 Q0 56 -46 42 Z", color, ink, 3);
  a.line("M-49 21 H49 M-45 33 H45 M-30 12 L-25 46 M-11 12 L-10 48 M11 12 L10 48 M30 12 L25 46", "#966b48", 2);
  a.box(-61, 5, 122, 9, "#f6cf84", 4, ink, 2);
}

export const market: Scene = {
  name: "Morning Market",
  background(a) {
    a.box(0, 0, 800, 600, "#f4d49d");
    a.box(0, 0, 800, 150, "#abe0d6");
    a.shape("M0 120 L83 64 L164 123 V320 H0 Z", "#d98758", "#9b654a", 3);
    a.shape("M0 117 L83 64 L163 117 V132 L83 83 L0 136 Z", "#b75e46", "#9b654a", 3);
    a.box(12, 127, 39, 82, "#ffbd83", 5, "#9b654a", 3);
    a.box(710, 103, 90, 259, "#ecb67b");
    a.shape("M684 103 L729 58 L800 63 V107 Z", "#bf6f4d", "#9b654a", 3);
    a.box(753, 120, 33, 63, "#c98556", 5, "#9b654a", 2.5);
    a.line("M768 121 V183", "#9b654a", 2);
    a.shape("M0 407 Q174 374 362 415 Q560 451 800 398 V600 H0 Z", "#e8bc7b");
    a.line("M0 551 Q180 530 320 565 Q545 608 800 535 M0 575 Q162 557 296 586 M498 581 Q636 582 800 548", "#ce9b62", 3);
    a.box(63, 164, 680, 272, "#ad835f", 12, ink, 3.2);
    a.box(82, 195, 642, 153, "#496e5d", 5, ink);
    a.line("M104 233 H695 M110 248 H692", "#729582", 3);
    a.box(68, 150, 16, 289, "#ac724c", 4, ink, 3);
    a.box(718, 150, 16, 286, "#ac724c", 4, ink, 3);
    a.shape("M33 184 L118 109 H688 L770 184 V216 H33 Z", "#ffd183", ink, 4);
    for (let j = 0; j < 4; j += 1) {
      const x = 53 + j * 186;
      a.shape(`M${x} 184 l65 -74 h55 l-43 74 v21 q-40 22 -77 0 Z`, j % 2 ? "#e67a53" : "#e58855", "#bf6548", 2.4);
    }
    a.line("M34 184 H768", ink, 4);
    a.box(48, 365, 704, 23, "#d08a5b", 5, ink, 3);
    a.box(75, 389, 650, 27, "#e9a872", 3, ink, 3);
    a.line("M103 401 H251 M286 400 H513 M559 400 H696", "#ad6f4b", 3);
    a.box(69, 412, 17, 89, "#b27955", 2, ink, 3);
    a.box(711, 413, 17, 88, "#b27955", 2, ink, 3);
    sideHatch(a, 165, 546, 5, "#c38d58");
    sideHatch(a, 584, 530, 5, "#c38d58");
  },
  features: [
    [105, 116, (a, changed) => {
      if (changed) {
        a.box(-33, -34, 54, 44, "#ffb866", 5, ink);
        a.line("M-7 -32 V7 M-31 -13 H21", "#a76649", 2.5);
        a.box(-38, 7, 64, 9, "#7e9b70", 3, ink, 2);
      } else {
        a.shape("M-32 11 V-14 Q-29 -38 -8 -38 Q16 -37 20 -14 V11 Z", "#ffcf8b", ink);
        a.line("M-8 -34 V9", "#a76649", 2.5);
      }
    }],
    [298, 113, (a, changed) => {
      a.line("M-50 -39 Q-4 -18 49 -35", ink, 2.8);
      const colors = [teal, cream, rust, gold];
      const count = changed ? 4 : 3;
      for (let i = 0; i < count; i += 1) {
        const x = -38 + i * 25;
        a.shape(`M${x} -30 l20 4 l-11 20 Z`, colors[i], ink, 1.8);
      }
    }],
    [504, 111, (a, changed) => {
      if (changed) {
        a.at(-13, -19, () => cloud(a, 0.7));
        a.line("M-20 4 H27", teal, 2.3);
      } else a.at(0, -23, () => bird(a, false, cream));
    }],
    [683, 128, (a, changed) => {
      a.line("M0 -11 V-50", ink, 3);
      a.shape(changed ? "M-2 -47 H40 L26 -34 L40 -22 H-2 Z" : "M-2 -47 L42 -30 L-2 -20 Z", changed ? gold : mint, ink, 2.5);
    }],
    [109, 305, (a, changed) => {
      citrus(a, -33, 3, "#f5a250");
      citrus(a, -14, -14, gold);
      citrus(a, 10, 5, rust);
      citrus(a, 36, 2, gold);
      if (changed) {
        a.shape("M-2 5 Q-13 -21 13 -33 Q31 -12 23 8 Z", mint, ink, 2.5);
        a.line("M14 -29 q0 -9 7 -10", ink, 2.6);
      } else citrus(a, 11, -16, "#f1a550");
      basket(a, "#c78f5d");
    }],
    [294, 293, (a, changed) => {
      a.shape("M-43 38 L-36 -8 Q-29 -44 -21 -42 Q-11 -39 -11 -26 L-9 40 M-7 39 V-9 Q0 -46 12 -46 Q23 -41 22 -24 L21 40 M25 40 L29 -7 Q38 -35 44 -34 Q53 -33 52 -18 V40", "#efb05f", ink, 2.7);
      a.line("M-28 -15 l9 -6 M-26 -5 l9 -6 M4 -15 l12 -7 M4 -3 l11 -6", cream, 3);
      if (changed) a.shape("M23 -18 L24 -38 Q34 -50 48 -43 Q56 -35 55 -17 L51 26 H22 Z", "#fbd389", ink, 2.6);
      a.shape("M-57 27 H58 L48 59 H-47 Z", "#ae7950", ink, 3);
      a.line("M-43 42 H44 M-38 51 H41", "#efbd7b", 2.8);
    }],
    [493, 303, (a, changed) => {
      a.shape("M-53 14 Q-57 -9 -40 -20 Q-31 -32 -19 -22 Q-3 -27 4 -12 L9 14 Z", green, ink);
      a.shape("M-8 16 Q-16 -2 1 -17 Q13 -38 33 -25 Q53 -29 55 -7 L54 16 Z", mint, ink);
      a.line("M-30 11 Q-38 -3 -31 -16 M18 12 Q9 -1 20 -14 M26 11 Q34 -2 45 -8", cream, 2.7);
      if (changed) {
        a.shape("M-20 9 Q-28 -10 -14 -27 Q-4 -32 5 -20 Q21 -13 11 10 Z", gold, ink);
        a.shape("M6 0 Q15 -22 31 -13 Q46 -12 45 9 Z", rust, ink);
      }
      basket(a, "#d59a60");
    }],
    [689, 308, (a, changed) => {
      a.line("M-24 17 L-29 -28 M0 17 L4 -32 M26 17 L31 -24", green, 4);
      flower(a, -28, -25, rust, 11);
      flower(a, 2, -33, cream, 13);
      if (changed) flower(a, 31, -28, gold, 11);
      else a.shape("M31 -22 Q11 -30 26 -41 Q44 -43 31 -22 Z", mint, ink);
      a.shape("M-46 8 L-37 40 Q0 49 38 40 L47 8 Z", changed ? "#f6c365" : "#7cbabc", ink, 3);
      a.oval(0, 8, 48, 10, "#add3ba", ink, 2.7);
      a.line("M-31 23 Q0 32 31 23", cream, 2.8);
    }],
    [104, 500, (a, changed) => plant(a, changed, "#a7ad70")],
    [301, 486, (a, changed) => {
      a.oval(0, 45, 50, 7, "#c79056");
      a.shape("M-31 -7 Q-34 -43 0 -42 Q35 -42 32 -8", "", ink, 5);
      a.shape("M-43 -10 H43 L36 40 Q0 52 -36 40 Z", changed ? green : teal, ink, 3);
      if (changed) a.line("M-25 3 V36 M-12 3 V39 M0 3 V41 M13 3 V39 M26 3 V36", paper, 3);
      else {
        a.oval(0, 16, 16, 14, gold, ink, 2);
        a.shape("M-5 20 Q-9 4 8 7 Q13 18 -5 20 Z", green, ink, 1.6);
      }
    }],
    [508, 501, (a, changed) => {
      a.oval(1, 35, 55, 7, "#c79056");
      a.box(-48, 0, 96, 32, "#c48a57", 5, ink, 3);
      a.line("M-39 11 H39 M-39 22 H39", "#f2bf77", 2.8);
      if (changed) {
        a.shape("M-31 1 L-21 -22 L-1 -27 L9 -8 L5 1 Z M17 1 L27 -18 L38 -4 V1 Z", "#dfd89a", ink, 2.5);
        a.line("M-19 -15 l6 9 M-11 -17 l6 9", "#ad8153", 2.5);
      } else {
        citrus(a, -16, -4, gold);
        citrus(a, 14, -5, "#ea974e");
      }
    }],
    [688, 502, (a, changed) => {
      a.oval(0, 29, 48, 5, "#ca985e");
      a.at(0, -5, () => bird(a, changed, changed ? "#b3c1a8" : cream));
    }],
  ],
};

