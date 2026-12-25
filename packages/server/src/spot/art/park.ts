import { bird, cloud, cream, flower, gold, green, ink, mint, paper, rust, sideHatch, teal, type Scene } from "./ink";

export const park: Scene = {
  name: "Lakeside Park",
  background(a) {
    a.box(0, 0, 800, 600, "#c3e6bb");
    a.box(0, 0, 800, 247, "#a6dbd9");
    a.shape("M0 219 Q115 143 255 205 Q349 157 453 211 Q577 145 692 199 Q748 176 800 192 V326 H0 Z", "#71b88c");
    a.shape("M0 294 Q196 214 331 266 Q552 329 800 230 V600 H0 Z", "#98c988");
    a.shape("M163 345 C242 304 384 311 455 330 C560 357 721 327 800 301 V450 C663 481 609 456 504 443 C371 432 240 491 148 428 C105 399 116 372 163 345 Z", "#52adb0", "#3c9387", 3);
    a.shape("M151 413 C243 466 334 407 437 416 C579 426 682 470 800 414 V451 C656 487 561 446 437 440 C326 438 237 480 151 438 Z", "#7bc7bd");
    a.line("M157 390 h50 M252 360 h69 M377 376 h42 M430 425 h64 M608 370 h41 M691 426 h58 M744 333 h38", "#9ad8c4", 3.5);
    a.shape("M0 445 Q171 412 335 500 Q506 609 800 486 L800 555 Q547 664 296 558 Q170 493 0 518 Z", "#eacd88");
    a.line("M0 507 Q173 480 306 546 M383 576 Q525 613 672 570", "#cdab70", 3);
    a.shape("M0 14 Q63 -19 118 26 Q173 14 211 68 Q239 132 189 170 Q164 215 101 205 Q75 246 0 217 Z", "#3a916e", "#215b50", 4);
    a.shape("M0 39 Q72 9 102 57 Q171 39 185 97 Q199 162 111 166 Q72 211 0 185 Z", "#5cac72");
    a.shape("M34 310 L52 168 L28 113 L39 112 L71 149 L106 107 L118 108 L74 175 L68 300 L83 313 H17 Z", "#a96f4d", ink, 3);
    a.line("M54 190 L46 284", "#ce9461", 4);
    a.shape("M524 191 L641 114 L760 191 V204 H524 Z", "#dc6d4d", ink, 3.5);
    a.shape("M552 191 L641 131 L733 191 Z", "#f39b63");
    a.line("M571 185 L641 142 L712 185", "#ffc88a", 3);
    for (const x of [542, 588, 686, 731]) a.box(x, 203, 12, 66, "#f6dc99", 2, ink, 2.8);
    a.box(520, 265, 246, 14, "#f3d08b", 4, ink, 3);
    a.box(508, 278, 266, 11, "#b17e51", 3, ink, 2.8);
    for (const [x, y] of [[150, 241], [288, 231], [461, 261], [69, 408], [354, 477], [583, 543], [746, 515]]) {
      a.line(`M${x} ${y} l-7 -10 m7 10 l3 -15 m4 15 l8 -7`, "#588c69", 2.7);
    }
    sideHatch(a, 162, 540, 5, "#5a9369");
    sideHatch(a, 571, 487, 4, "#5a9369");
  },
  features: [
    [112, 97, (a, changed) => {
      a.line("M-41 16 Q-18 31 34 20", "#216b53", 4);
      if (changed) {
        a.shape("M-22 15 Q-22 -20 0 -18 Q22 -13 26 20 Q2 38 -22 15 Z", gold, ink);
        a.line("M-15 12 l32 1 M-10 22 l26 1 M-2 -18 v-11", ink, 2.4);
      } else {
        a.shape("M-26 17 Q-26 -8 -8 -7 L-6 -25 L5 -13 H14 L25 -24 L25 -8 Q42 7 30 20 Z", "#e3aa68", ink);
        a.oval(13, 1, 3, 3, ink);
        a.oval(26, 1, 3, 3, ink);
      }
    }],
    [296, 86, (a, changed) => {
      if (changed) {
        a.at(-21, 2, () => cloud(a, 0.55));
        a.at(20, 15, () => cloud(a, 0.4));
      } else cloud(a, 0.95);
    }],
    [486, 108, (a, changed) => {
      a.line("M1 21 Q27 31 8 50", ink, 2);
      if (changed) {
        a.shape("M-12 -35 Q20 -40 27 -17 Q28 6 1 20 Q-26 3 -29 -15 Q-30 -29 -12 -35 Z", gold, ink);
        a.line("M-18 -18 Q-16 -27 -7 -28", cream, 3);
      } else {
        a.shape("M-33 -7 L0 -40 L34 -9 L1 21 Z", rust, ink);
        a.shape("M-33 -7 L0 -40 L1 21 Z", paper, ink, 2);
        a.line("M-33 -7 L34 -9", ink, 2);
      }
    }],
    [688, 98, (a, changed) => {
      a.line("M-48 63 L-48 -43", ink, 3.5);
      a.shape(changed ? "M-46 -39 Q-8 -52 24 -35 L10 -25 L25 -13 Q-10 -32 -46 -20 Z" : "M-46 -39 L24 -19 L-46 -15 Z", changed ? teal : gold, ink);
      a.oval(-48, -45, 4, 4, "#c0844d", ink, 1.5);
    }],
    [114, 294, (a, changed) => {
      a.line("M-44 -12 H44 M-51 14 H51", ink, 6);
      a.line("M-35 17 L-41 45 M35 17 L41 45", ink, 6);
      a.box(-49, -24, 98, 13, "#d8925b", 4, ink);
      a.box(-53, 7, 106, 12, "#cd8551", 3, ink);
      if (changed) a.box(-48, -12, 96, 16, "#f4bf75", 2, ink, 2);
      else a.line("M-24 -6 H24", "#67a982", 2.5);
    }],
    [301, 291, (a, changed) => {
      a.shape("M-34 28 L-27 -18 Q-26 -35 0 -39 Q27 -36 28 -18 L34 28 Z", changed ? teal : rust, ink);
      a.box(-38, 23, 76, 11, "#c28c54", 3, ink);
      a.line("M0 32 V48", ink, 6);
      if (changed) a.box(-9, -22, 18, 26, paper, 3, ink, 2);
      else a.oval(0, -10, 13, 13, paper, ink, 2);
      a.line("M-19 -28 Q-17 -33 -6 -34", cream, 2.5);
    }],
    [488, 362, (a, changed) => {
      a.oval(0, 22, 53, 8, "#39949d");
      a.at(0, -9, () => bird(a, changed, changed ? "#ffbd51" : cream));
    }],
    [691, 359, (a, changed) => {
      a.shape("M-49 14 Q-42 -19 -4 -14 Q41 -22 53 12 Q47 31 2 31 Q-37 32 -49 14 Z", green, ink);
      a.line("M-38 18 L-11 4", mint, 2.4);
      if (changed) flower(a, 5, -8, cream, 13);
      else a.shape("M-9 9 Q9 -6 26 -3 Q25 16 -3 20 Z", mint, ink, 2);
    }],
    [110, 477, (a, changed) => {
      a.shape("M-54 15 L-43 -24 L37 -35 L52 17 L-1 33 Z", changed ? teal : rust, ink);
      a.line("M-42 -12 L39 -23 M-48 2 L44 -10 M-51 16 L48 5 M-28 -26 L-35 20 M-8 -29 L-11 27 M13 -32 L13 25 M33 -33 L37 20", cream, 2.4);
      if (changed) {
        a.oval(4, -4, 20, 14, "#fbe49e", ink, 2);
        a.oval(4, -5, 11, 8, "#e68f51", ink, 2);
      }
    }],
    [303, 470, (a, changed) => {
      a.oval(0, 31, 46, 7, "#b7aa69");
      a.shape("M-31 -3 Q-33 -39 0 -38 Q36 -38 34 -3", "", ink, 4.5);
      a.shape("M-43 -7 H43 L31 28 Q0 39 -31 28 Z", changed ? "#f1bb64" : "#cc8c50", ink);
      a.line("M-34 5 H34 M-32 14 H32 M-25 22 H25 M-18 0 L-15 30 M0 0 V33 M18 0 L15 30", "#916345", 2);
      a.box(-47, -12, 94, 13, "#f9cc7a", 4, ink);
      if (changed) a.shape("M5 -12 L17 -29 L37 -21 L27 5 Z", cream, ink, 2);
    }],
    [501, 516, (a, changed) => {
      a.oval(-27, 10, 14, 7, "#b6a970");
      a.oval(12, -3, 12, 6, "#b6a970");
      if (changed) {
        a.shape("M-37 8 Q-22 -9 -14 9 Z M1 -4 Q11 -21 27 -4 Z M23 20 Q38 1 49 20 Z", "#819886", ink, 2.4);
      } else {
        a.shape("M-39 8 Q-31 -4 -14 8 Z M0 -4 Q11 -17 24 -4 Z", "#9baa92", ink, 2.4);
      }
    }],
    [694, 509, (a, changed) => {
      a.line("M-21 33 L-28 -8 M-1 33 L4 -18 M24 33 L32 -9", green, 4);
      a.shape("M-23 20 Q-46 7 -44 -9 Q-25 -2 -23 20 M-1 23 Q9 0 23 -1 Q20 17 -1 23 M24 25 Q31 8 49 10 Q39 22 24 25", green);
      flower(a, -28, -9, changed ? cream : gold, 9);
      flower(a, 4, -19, changed ? gold : cream, 12);
      if (changed) flower(a, 32, -10, rust, 9);
      else a.oval(32, -10, 9, 11, mint, ink);
    }],
  ],
};


