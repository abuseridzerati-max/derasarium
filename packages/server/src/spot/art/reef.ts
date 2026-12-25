import { cream, gold, ink, mint, type Illustration, type Scene } from "./ink";

function bubbles(a: Illustration, x: number, y: number, count: number) {
  for (let i = 0; i < count; i += 1) {
    a.oval(x + i * 13, y - i * 15, 5 + i, 5 + i, "#acdeda", "#458e99", 2);
  }
}

function fish(a: Illustration, changed: boolean, body: string) {
  a.shape(changed ? "M26 -3 L53 -28 Q51 -8 58 2 Q53 12 53 25 Z" : "M25 1 L52 -19 V22 Z", gold, ink, 2.6);
  a.shape("M-38 2 Q-15 -34 14 -22 Q35 -14 37 0 Q34 19 12 25 Q-14 31 -38 2 Z", body, ink, 3);
  a.oval(-19, -3, 4.5, 5.1, ink);
  a.oval(-20, -4, 1.4, 1.4, cream);
  a.line("M-26 8 q5 6 10 2", ink, 2.1);
  if (changed) a.shape("M3 -18 L15 -11 L3 -3 L15 6 L1 16 L-6 10 L4 5 L-6 -4 L4 -12 L-2 -16 Z", cream, ink, 1.8);
  else a.line("M-2 -13 Q12 -3 2 13", cream, 3.5);
}

export const reef: Scene = {
  name: "Coral Cove",
  background(a) {
    a.box(0, 0, 800, 600, "#56aab5");
    a.shape("M0 0 H800 V101 Q614 70 428 94 Q229 129 0 85 Z", "#93d9d5");
    a.shape("M17 0 H126 L436 600 H280 Z M220 0 H279 L469 600 H421 Z M495 0 H590 L680 600 H599 Z", "#73c3c8");
    a.shape("M0 77 Q202 111 364 82 Q575 50 800 73 V91 Q576 73 370 96 Q205 126 0 94 Z", "#b1e4da");
    a.shape("M0 479 Q136 405 260 467 Q360 511 462 475 Q567 431 668 457 Q727 481 800 450 V600 H0 Z", "#dac69a", "#568d86", 4);
    a.shape("M0 544 Q147 483 299 530 Q426 576 578 532 Q705 500 800 525 V600 H0 Z", "#efd5a4");
    a.line("M0 565 Q110 528 195 538 M262 563 Q380 595 467 570 M538 557 Q624 523 702 535 M738 544 h50", "#c5a681", 3);
    a.shape("M0 362 Q34 374 38 416 Q56 382 71 397 Q91 408 60 451 Q32 489 39 525 H0 Z", "#367d74", ink, 3);
    a.shape("M760 531 Q767 498 744 464 Q715 422 725 397 Q740 385 754 418 L773 452 Q781 419 772 375 Q769 347 789 338 Q800 337 800 367 V535 Z", "#3f8d7c", ink, 3);
    a.shape("M170 524 Q197 482 237 488 Q265 493 274 534 Q220 552 170 536 Z", "#778e87", ink, 3);
    a.shape("M195 517 Q203 497 225 495 Q243 494 250 503 Q225 501 210 521 Z", "#a3b5a0");
    a.shape("M529 541 Q545 496 577 487 Q623 482 646 538 Q585 559 529 541 Z", "#7d9d8d", ink, 3);
    a.shape("M549 527 Q561 496 582 493 Q604 492 619 507 Q587 504 565 532 Z", "#a9bb9b");
    a.line("M45 154 h31 M186 221 h46 M342 173 h39 M390 257 h53 M236 373 h48 M403 404 h37 M621 376 h41 M622 204 h50 M707 62 h61", "#a0d4cd", 3.4);
  },
  features: [
    [104, 123, (a, changed) => {
      bubbles(a, -28, 24, changed ? 4 : 2);
      if (!changed) a.oval(7, -15, 15, 15, "#a6dbd6", "#478d9b", 2.8);
    }],
    [289, 126, (a, changed) => fish(a, changed, changed ? mint : "#f09154")],
    [496, 127, (a, changed) => {
      a.shape("M-40 4 Q-39 -32 0 -38 Q32 -35 43 3 Q26 18 14 6 Q0 21 -14 8 Q-26 19 -40 4 Z", changed ? "#ffc880" : "#f4e8b4", ink, 2.8);
      a.line("M-27 -8 Q-22 -24 -2 -26", cream, 3);
      a.line(changed ? "M-25 11 q-12 15 2 34 M-2 10 q14 16 3 39 M25 10 q-12 20 2 31" : "M-15 12 q-11 15 -2 34 M15 11 q12 17 1 32", ink, 2.6);
    }],
    [691, 120, (a, changed) => {
      a.shape("M-37 24 Q-34 -12 -8 -16 Q10 -31 30 -15 Q47 -7 45 21 Q18 32 -23 31 Z", "#3f877f", ink);
      if (changed) a.line("M-27 19 Q-20 -6 -3 -5 M-4 21 Q2 -8 19 -12 M19 23 Q31 6 37 9", mint, 3);
      else {
        a.oval(-12, 13, 7, 8, "#84c6ad", ink, 2);
        a.oval(15, 6, 10, 12, "#84c6ad", ink, 2);
      }
    }],
    [114, 295, (a, changed) => {
      a.shape("M-38 -2 Q-56 -23 -39 -30 Q-12 -32 -6 -11 M-9 23 Q-15 42 -37 44 Q-55 35 -35 16 M24 -2 Q31 -36 52 -20 Q63 -9 40 11", "#8fb990", ink, 2.8);
      a.shape("M-41 5 Q-32 -22 -9 -21 Q17 -25 28 -3 Q36 21 13 32 Q-19 43 -41 5 Z", changed ? "#57977d" : "#cfaa63", ink, 3);
      a.oval(38, 11, 15, 12, mint, ink);
      a.oval(44, 8, 2.9, 3.1, ink);
      if (changed) a.shape("M-18 -9 L5 -12 L17 7 L7 22 L-16 24 L-30 7 Z", "#93caa5", ink, 2.4);
      else a.line("M-28 -4 Q-9 20 15 15 M-24 21 Q-9 -8 12 -12", "#866c47", 3);
    }],
    [293, 300, (a, changed) => {
      const count = changed ? 3 : 2;
      for (let i = 0; i < count; i += 1) {
        const x = (i - 1) * 26;
        const y = i === 0 ? -18 : i === 1 ? 14 : -12;
        a.at(x, y, () => {
          a.shape("M-23 1 Q-5 -15 10 1 L23 -7 V10 L10 4 Q-5 19 -23 1 Z", i === 1 ? gold : cream, ink, 2);
          a.oval(-11, 1, 2.2, 2.2, ink);
        });
      }
    }],
    [501, 301, (a, changed) => fish(a, changed, changed ? cream : "#f6c45c")],
    [694, 302, (a, changed) => {
      a.shape("M-59 31 Q-51 14 -38 22 Q-47 6 -42 -5 Q-34 -10 -27 10 M-27 29 Q-29 0 -20 -11 Q-9 -17 -5 -3 Q0 13 -8 30 M26 29 Q12 9 15 -6 Q22 -18 31 -4 Q35 6 35 18 Q43 1 53 6 Q60 15 50 32 Z", "#3c887b", ink, 2.7);
      if (changed) flowerStar(a);
      else {
        a.oval(4, 7, 20, 15, "#f9bb67", ink, 2.7);
        a.line("M-6 7 Q5 -5 16 7 Q9 17 0 10", "#b9744f", 2.5);
      }
    }],
    [111, 482, (a, changed) => {
      a.oval(0, 41, 57, 9, "#b8a480");
      a.shape("M-55 18 Q-36 3 -25 15 Q-18 4 -15 -14 Q-9 -49 17 -48 Q42 -45 42 -11 Q42 9 55 17 Q59 32 43 33 Q32 37 22 24 Q10 42 -8 30 Q-19 39 -32 29 Q-49 39 -55 18 Z", changed ? "#f3ac59" : "#e88355", ink, 3);
      a.oval(1, -10, 4.5, 5.5, ink);
      a.oval(26, -10, 4.5, 5.5, ink);
      a.line("M8 -1 Q13 5 19 -1", ink, 2.5);
      if (changed) a.line("M-8 -27 Q5 -34 18 -30 M-7 -21 Q4 -27 13 -25", cream, 3.2);
      else {
        a.oval(-8, 0, 4.5, 3.3, cream);
        a.oval(33, 0, 4.5, 3.3, cream);
      }
      a.line("M-26 16 Q-20 19 -20 24 M26 15 Q30 19 32 24", "#a95b45", 2.5);
    }],
    [295, 483, (a, changed) => {
      a.shape("M-52 29 Q-42 10 -22 7 Q-14 -20 -2 -26 Q17 -35 30 -16 L49 20 L37 37 Q-10 53 -49 37 Z", "#bca48a", ink, 3);
      a.line("M-34 29 Q-13 20 0 26 M29 1 L35 13", "#8a8072", 3);
      if (changed) flowerStar(a);
      else {
        a.shape("M-22 17 Q-31 -2 -8 -18 Q20 -21 30 3 L19 22 Z", "#f8ce86", ink, 2.8);
        a.line("M-13 8 L-8 -8 M-4 11 L6 -10 M5 13 L16 -7 M12 15 L23 1", "#bc875d", 2.5);
      }
    }],
    [497, 492, (a, changed) => {
      a.shape("M-42 31 Q-49 2 -22 -3 Q-19 -31 -8 -38 Q9 -40 9 -22 Q8 -12 11 -1 Q19 -18 34 -13 Q50 -7 36 14 Q48 14 50 27 Q23 52 -42 31 Z", changed ? "#e6b162" : "#e79855", ink, 3);
      if (changed) a.line("M-19 21 Q-14 13 -11 3 M1 25 Q4 10 10 5 M20 30 Q27 15 33 15", cream, 3);
      else a.line("M-23 22 Q-21 9 -16 5 M-6 25 Q-1 4 -7 -20 M17 26 Q31 14 31 -5", "#ab684b", 3);
    }],
    [684, 492, (a, changed) => {
      a.oval(1, 37, 52, 7, "#bb9c73");
      a.shape("M-45 3 L-28 -15 H26 L44 3 L36 34 Q0 44 -36 34 Z", "#a47955", ink, 3);
      a.shape(changed ? "M-47 2 L-30 -19 Q1 -38 29 -19 L48 2 Z" : "M-47 2 L-30 -13 H29 L48 2 Z", "#eac283", ink, 3);
      a.line("M-31 15 Q1 22 32 15 M-26 27 Q1 34 27 27", "#704d3d", 2.4);
      a.box(-8, -1, 16, 22, gold, 3, ink, 2);
      if (changed) a.line("M-15 -13 H15", cream, 3);
    }],
  ],
};

function flowerStar(a: Illustration) {
  a.shape("M2 -23 L9 -5 L31 -8 L14 7 L21 27 L2 17 L-18 28 L-13 8 L-30 -7 L-8 -5 Z", "#ed9d5c", ink, 2.7);
  a.oval(2, 7, 5, 5, cream);
}


