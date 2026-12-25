import { bird, cloud, cream, gold, green, ink, mint, paper, rust, sideHatch, teal, type Scene } from "./ink";

export const beach: Scene = {
  name: "Seaside Afternoon",
  background(a) {
    a.box(0, 0, 800, 600, "#ffdf99");
    a.box(0, 0, 800, 220, "#9be0e1");
    a.oval(680, 106, 64, 64, "#ffcc59");
    a.shape("M525 208 Q560 156 613 184 Q650 139 716 189 Q739 169 771 190 L800 198 V230 H525 Z", "#4c9b8a");
    a.shape("M0 205 H800 V345 C674 363 590 321 478 325 C301 332 186 407 0 379 Z", "#4ab8bc");
    a.shape("M0 269 C177 279 278 243 413 256 C594 284 685 251 800 248 V273 C602 297 542 292 411 275 C264 261 179 306 0 290 Z", "#67cad0");
    a.shape("M0 357 C193 392 312 309 479 308 C608 307 670 345 800 329 V358 C678 380 606 332 478 337 C305 343 178 424 0 389 Z", "#91d4cd");
    a.line("M0 387 C170 416 326 342 476 337 C598 331 704 382 800 359", cream, 6);
    a.line("M14 331 Q71 340 131 331 M257 322 q47 -16 93 -23 M382 225 h63 m37 13 h49 M578 304 q68 10 96 18 M718 254 h63", "#d2f3e2", 3);
    a.shape("M37 385 Q43 205 218 205 Q391 205 401 363 Q363 348 328 371 Q286 356 241 383 Q192 367 149 390 Q102 365 37 385 Z", "#ff9c66", ink, 4);
    a.shape("M149 390 Q151 255 218 205 Q285 242 328 371 Q283 358 241 383 Q194 369 149 390 Z", "#ffe5a3", ink, 3);
    a.line("M218 207 L225 368 M225 384 L230 532", "#825b43", 7);
    a.line("M212 199 Q215 190 222 200", ink, 3);
    a.oval(226, 534, 30, 7, "#dfa662");
    a.shape("M0 565 Q105 549 142 567 Q208 583 307 560 Q399 534 491 552 Q615 575 800 525 V600 H0 Z", "#f8c576");
    a.line("M20 559 q24 -10 62 -6 M128 583 q63 12 110 -2 M330 560 q47 -12 81 -8 M544 574 q48 5 85 -2 M667 552 q60 -7 105 -25", "#e4a65f", 2.5);
    sideHatch(a, 56, 530, 4, "#b47b4d");
    sideHatch(a, 474, 538, 4, "#b47b4d");
    sideHatch(a, 722, 565, 4, "#b47b4d");
  },
  features: [
    [106, 91, (a, changed) => {
      if (changed) {
        cloud(a, 0.88);
        a.line("M-43 23 h61 M29 22 h15", "#519b9b", 2.5);
      } else {
        a.at(-13, -2, () => cloud(a, 0.53));
        a.at(21, 12, () => cloud(a, 0.41));
      }
    }],
    [296, 144, (a, changed) => {
      if (changed) {
        a.line("M-36 -12 Q-22 -19 -10 -7 Q1 -19 15 -13 M-1 14 Q14 4 26 17 Q39 4 52 12", ink, 3.7);
        return;
      }
      a.line("M-43 -2 Q-26 -10 -14 5 Q0 -10 20 -4", ink, 4);
      a.line("M19 18 Q27 12 35 21 Q42 12 50 17", teal, 3);
    }],
    [492, 188, (a, changed) => {
      a.shape("M-45 25 H47 L29 40 H-27 Z", "#f4a44f", ink);
      a.line("M0 -50 V28", ink, 3);
      a.shape(changed ? "M-5 -43 L-5 17 H-39 Z" : "M5 -43 L41 17 H5 Z", cream, ink);
      a.shape(changed ? "M6 -9 L36 19 H6 Z" : "M-6 -11 V18 H-31 Z", rust, ink);
      a.line("M-36 49 H31", cream, 3);
    }],
    [689, 126, (a, changed) => {
      a.line("M-39 24 Q-17 19 -11 -4 M-5 28 Q15 25 22 8", "#db8e39", 2.4);
      if (changed) a.line("M-42 -24 Q-24 -31 -14 -16 Q-2 -30 12 -28 M10 6 Q23 0 32 10 Q42 -1 53 4", ink, 3.8);
      else a.line("M-32 -18 Q-10 -27 4 -6 Q20 -24 40 -16", ink, 3.8);
    }],
    [118, 307, (a, changed) => {
      if (changed) {
        a.shape("M-32 11 L-12 -20 L0 1 L23 -22 L41 11 Z", cream, "#ae643e", 2.6);
        a.line("M-32 22 H41", "#ae643e", 3);
      } else {
        a.oval(3, 4, 32, 22, "#ffcc80", "#b96841", 2.7);
        a.line("M-12 4 q15 -15 30 0 q-15 15 -30 0", "#b96841", 3);
      }
    }],
    [311, 324, (a, changed) => {
      if (changed) a.shape("M0 -23 L9 -5 L29 -2 L14 11 L17 31 L0 21 L-17 31 L-14 11 L-29 -2 L-9 -5 Z", "#f18d55", "#a76a46", 2.5);
      else {
        a.oval(0, 6, 25, 25, cream, "#a76a46", 2.5);
        a.line("M-13 8 Q0 -15 14 7 Q3 22 -10 11", "#e59e5d", 3);
      }
    }],
    [517, 338, (a, changed) => {
      a.line("M-48 21 h37 M18 26 h37", cream, 3);
      if (changed) {
        a.shape("M-41 14 Q-14 -24 9 7 L32 3 L22 20 H-27 Z", teal, ink);
        a.line("M-31 14 q17 -13 28 -10", mint, 3);
      } else {
        a.shape("M-25 19 Q-30 -4 -46 -11 Q-21 -12 -8 2 Q9 -17 27 -13 Q12 -1 12 15 Z", teal, ink);
        a.line("M-16 26 H21", cream, 3);
      }
    }],
    [702, 288, (a, changed) => {
      a.oval(-22, 7, 15, 6, "#208c93");
      a.oval(21, 12, 19, 7, "#208c93");
      if (changed) a.shape("M-41 3 Q-24 -19 -5 3 Z M1 9 Q23 -19 47 9 Z", "#ffc86c", ink);
      else a.shape("M-33 1 Q-15 -11 -4 0 Z M9 6 Q25 -4 39 8 Z", "#ff9c66", ink);
    }],
    [104, 480, (a, changed) => {
      a.oval(0, 37, 59, 8, "#d6a15e");
      a.oval(0, 1, 39, 37, cream, ink, 3);
      a.shape(changed ? "M-36 -12 Q3 -19 35 11 Q28 40 -4 37 Q-27 13 -36 -12 Z" : "M-29 -23 Q0 -42 20 -29 Q0 1 -25 26 Q-48 7 -29 -23 Z", changed ? teal : rust, ink, 2.5);
      a.shape("M9 -30 Q33 -23 38 -4 Q22 -7 10 -14 Z", gold, ink, 2);
      a.oval(13, -16, 6, 5, "#ffe7a9", ink, 2);
    }],
    [299, 481, (a, changed) => {
      a.oval(1, 38, 51, 7, "#d6a15e");
      a.shape("M-36 -10 Q-42 -50 0 -48 Q42 -46 36 -10", "", ink, 4);
      a.shape("M-42 -13 L-32 29 Q0 43 32 29 L43 -13 Z", changed ? green : teal, ink, 3);
      a.oval(0, -13, 43, 11, "#9ed8a5", ink, 3);
      a.shape("M-29 -12 Q-7 -31 14 -21 Q27 -16 33 -11 Z", "#f3bc67");
      if (changed) a.line("M-21 8 H20 M-18 16 H18 M-14 24 H15", paper, 3);
      else a.oval(0, 13, 13, 10, gold, ink, 2.2);
    }],
    [485, 495, (a, changed) => {
      a.shape("M-58 22 Q-30 9 -7 22 Q19 34 53 20 L54 37 Q31 55 -5 44 Q-35 35 -59 44 Z", "#e6a65f");
      if (changed) bird(a, true, cream);
      else {
        a.shape("M-33 10 Q-12 -40 26 -16 L39 5 Q15 29 -30 19 Z", "#ef9556", ink, 3);
        a.line("M-15 17 l2 -25 M-2 17 l9 -29 M11 15 l14 -18", paper, 3);
      }
    }],
    [681, 475, (a, changed) => {
      a.shape("M-48 35 L-39 -25 L34 -37 L51 29 Z", changed ? "#f79866" : "#94c6ca", ink, 3);
      a.line("M-35 -13 L32 -25 M-42 22 L44 17", cream, 3);
      if (changed) a.line("M-22 -11 L-14 17 M-2 -15 L6 17 M18 -19 L27 16", cream, 4);
      else {
        a.oval(-3, 3, 16, 12, "#ffd785", ink, 2);
        a.line("M-3 -14 v-4 M-3 17 v4 M-24 3 h-6 M18 3 h6", ink, 2.5);
      }
      a.line("M-44 39 L-46 44 M-31 39 L-32 45 M-18 38 L-19 44 M-5 37 L-6 44 M8 36 L8 42 M21 36 L22 42 M35 35 L36 41 M48 33 L50 38", "#9d784f", 2);
    }],
  ],
};



