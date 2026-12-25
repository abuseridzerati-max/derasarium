import { blue, citrus, cloud, cream, flower, gold, green, ink, paper, plant, rust, sideHatch, teal, type Scene } from "./ink";

export const kitchen: Scene = {
  name: "Sunny Kitchen",
  background(a) {
    a.box(0, 0, 800, 600, "#ffdca2");
    a.box(0, 207, 800, 185, "#f8eed3");
    for (let x = -60; x < 900; x += 105) {
      a.line(`M${x} 207 v58 m52 0 v58 m-52 0 v55`, "#d8c7a8", 2);
    }
    a.line("M0 207 H800 M0 265 H800 M0 323 H800", "#d8c7a8", 2);
    a.box(38, 23, 336, 178, "#f7ac69", 22, ink, 4);
    a.box(50, 35, 312, 154, "#8ad6db", 14, ink, 3);
    a.shape("M53 160 C88 122 149 139 180 161 C226 105 302 131 358 153 V182 H53 Z", "#62a880");
    a.shape("M53 176 C125 147 175 167 236 177 C282 153 325 151 358 165 V185 H53 Z", green);
    a.line("M204 37 V187 M50 110 H361", paper, 7);
    a.box(20, 185, 367, 16, "#cf744d", 6, ink, 3);
    a.box(418, 148, 366, 16, "#cf744d", 6, ink, 3);
    a.shape("M447 164 V185 H463 L478 164 M724 164 L738 185 H753 V164", "#af5e3d", ink);
    a.box(0, 544, 800, 56, "#e79a63");
    a.line("M0 575 H800 M130 545 L105 600 M370 545 L360 600 M613 545 L634 600", "#b9704e", 2);
    a.box(-10, 379, 821, 171, "#599c83", 0, ink, 4);
    a.box(12, 405, 379, 129, "#78baa0", 9, ink, 3);
    a.box(409, 405, 379, 129, "#78baa0", 9, ink, 3);
    a.line("M191 406 V534 M606 406 V534", ink);
    a.box(-12, 356, 825, 27, "#d98658", 4, ink, 4);
    a.box(-8, 354, 816, 9, "#ffd299", 3);
    a.box(239, 432, 124, 72, "#285a50", 8, ink, 3);
    a.box(246, 442, 110, 54, "#4e857c", 6);
    a.box(435, 436, 142, 60, "#d9bb83", 10, ink, 3);
    a.line("M451 479 H563", "#a87852", 3);
    a.oval(76, 525, 49, 5, "#315c4f");
    a.oval(702, 544, 75, 7, "#3b685a");
    a.line("M697 555 H755 M32 559 H93", "#ffcb93", 2);
  },
  features: [
    [117, 83, (a, changed) => {
      if (changed) {
        a.oval(-3, -6, 21, 21, gold, "#df8b42", 2.5);
        a.line("M-4 -34 v-6 M-33 -8 h-7 M26 -8 h8 M15 -29 l5 -5 M-22 -28 l-5 -5", "#df8b42");
      } else cloud(a, 0.66);
    }],
    [279, 77, (a, changed) => {
      a.line("M0 -24 V10", "#397b77", 2);
      const count = changed ? 3 : 2;
      for (let i = 0; i < count; i += 1) {
        const x = 23 * (i - (count - 1) / 2);
        a.line(`M${x - 10} ${4 + i * 7} q5 -7 10 0 q5 -7 10 0`, teal, 3.2);
      }
    }],
    [514, 112, (a, changed) => {
      a.box(-39, -15, 29, 50, "#e78953", 7, ink);
      a.box(-41, -21, 33, 9, "#2d796e", 3, ink);
      a.box(1, -31, 41, 66, changed ? "#6fba9a" : "#efb74f", 8, ink);
      a.box(-1, -35, 45, 10, "#2d796e", 3, ink);
      a.box(9, -5, 25, 24, cream, 6, "#a87957", 2);
      if (changed) a.line("M15 8 Q22 -2 29 8 M15 12 Q22 2 29 12", green, 2.8);
      else a.oval(22, 7, 6.5, 6.5, rust);
      a.line("M-32 -4 V24 M8 -20 V-14", cream, 2);
    }],
    [695, 102, (a, changed) => plant(a, changed, teal)],
    [96, 291, (a, changed) => {
      a.line("M-44 -38 H43", ink, 5);
      a.oval(-43, -38, 5, 5, "#9b6a51");
      a.oval(43, -38, 5, 5, "#9b6a51");
      a.line("M-26 -35 v14 M25 -35 v14", ink, 3);
      a.shape("M-39 -21 H-13 L-17 34 Q-26 41 -35 34 Z", rust, ink);
      a.line("M-35 6 H-17 M-35 15 H-17 M-34 24 H-18", paper, 2.5);
      if (changed) a.shape("M19 -18 H29 L32 26 Q24 34 16 26 Z", "#cf8c59", ink);
      else {
        a.line("M24 -20 V12", ink, 5);
        a.oval(24, 23, 12, 15, gold, ink);
        a.line("M18 21 L29 17 M18 28 L30 24", "#946f45", 2.5);
      }
    }],
    [281, 302, (a, changed) => {
      a.oval(0, 43, 49, 6, "#65503924");
      a.shape("M33 -10 H44 Q62 -10 58 9 Q55 18 39 19", "", ink, 6);
      a.shape("M-44 0 L-50 -19 Q-29 -17 -24 -7 H29 Q42 5 39 29 Q36 42 0 42 Q-34 42 -38 28 Z", changed ? "#7dd0a5" : "#75b4cc", ink, 3);
      a.shape("M-22 -8 Q-17 -24 8 -25 Q23 -24 29 -8 Z", changed ? green : teal, ink);
      a.oval(5, -25, 7, 5, gold, ink);
      a.line("M-30 14 Q-23 9 -22 26", cream, 3);
      if (changed) a.line("M-7 5 l12 8 l-12 9 l12 7 M7 5 l12 8 l-12 9 l12 7", cream, 2.8);
      else flower(a, 8, 15, cream, 7);
    }],
    [497, 310, (a, changed) => {
      a.oval(0, 36, 57, 6, "#65503924");
      citrus(a, -21, 4, gold);
      citrus(a, 19, 1, rust);
      if (changed) {
        a.shape("M-12 -1 Q-12 -31 3 -35 Q18 -20 17 -3 Z", "#75ac65", ink);
        a.line("M0 -33 q-3 -6 1 -11", ink, 2);
      } else citrus(a, -1, -13, "#ef9a4e");
      a.shape("M-56 7 Q0 19 56 7 Q44 36 0 36 Q-44 36 -56 7 Z", "#ffe3a1", ink, 3);
      a.line("M-37 23 Q0 36 36 23", rust, 3);
    }],
    [693, 296, (a, changed) => {
      a.box(-39, -27, 78, 76, "#ae6e48", 9, ink);
      a.box(-44, -31, 88, 55, "#ffd29a", 6, ink);
      a.box(-31, -19, 62, 8, "#a76545", 4);
      a.line("M48 -6 V20 M48 5 H58", ink, 3);
      a.box(-24, 38, 9, 12, ink, 2);
      a.box(17, 38, 9, 12, ink, 2);
      if (changed) a.shape("M-20 -21 V-46 Q0 -58 20 -46 V-21 Z", "#f7d28a", ink);
      else a.line("M-12 -42 Q-20 -50 -13 -56 M5 -37 Q-3 -46 6 -53 M21 -40 Q16 -45 23 -50", "#b97154", 2.5);
    }],
    [100, 477, (a, changed) => {
      a.box(-43, -36, 86, 14, "#3e6f5f", 5, ink);
      a.shape(changed ? "M-31 -29 H29 L36 34 L11 29 L-9 37 L-36 32 Z" : "M-31 -29 H29 L35 33 H-36 Z", changed ? "#f3a354" : "#f3dfaa", ink);
      a.line("M-25 14 H26 M-24 21 H27", changed ? cream : rust, 3);
      sideHatch(a, -19, -19, 5, "#bb865d");
    }],
    [300, 465, (a, changed) => {
      const count = changed ? 3 : 2;
      for (let i = 0; i < count; i += 1) {
        const y = 17 - i * 15;
        a.oval(0, y, 41 - i * 2, 8, i === 2 ? rust : cream, ink);
        a.line(`M-26 ${y} Q0 ${y + 5} 25 ${y}`, i === 2 ? paper : blue, 2);
      }
    }],
    [500, 464, (a, changed) => {
      a.oval(0, 4, 53, 19, "#af8056", ink, 2.3);
      a.oval(0, -1, 49, 16, "#f1c389", ink, 2.2);
      for (const x of [-26, 0, 26]) {
        a.oval(x, -2, 8, 6, "#aa6a44");
        if (changed && x === 0) flower(a, x, -2, cream, 6);
      }
    }],
    [698, 475, (a, changed) => {
      a.shape("M-40 40 Q-62 23 -53 8 Q-47 -4 -42 7 Q-38 19 -23 24", "#d99160", ink);
      a.shape("M-39 45 Q-42 12 -19 3 Q-29 -9 -23 -23 L-26 -45 L-5 -34 H13 L32 -47 L31 -20 Q43 -4 29 11 Q47 25 42 45 Z", changed ? "#b1c6a8" : "#e4a169", ink, 3);
      a.oval(-8, -16, 3.7, 4.2, ink);
      a.oval(17, -16, 3.7, 4.2, ink);
      a.shape("M-1 -8 H9 L4 -3 Z", rust, ink, 1.4);
      a.line("M4 -2 v5 M-7 7 Q-1 9 4 3 Q8 9 15 7 M-11 38 H-1 M20 38 H30", ink, 2);
      if (changed) a.shape("M-9 14 L4 22 L19 14 V29 L4 24 L-9 29 Z", teal, ink, 2);
      else a.line("M-17 25 Q2 33 25 25", cream, 3);
    }],
  ],
};


