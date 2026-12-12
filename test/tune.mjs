/* Difficulty validation: plays each level with random legal moves (a floor on
 * skill — humans do better) and reports win rate, stars and how many moves
 * were left. Usage: node test/tune.mjs [runs]  (default 5) */
import { install } from './fake-dom.mjs';
install({ width: 360, height: 640, dpr: 2 });
await import('../js/main.js');
const { levelDef, starsForScore, tileValue } = await import('../js/game/levels.js');
const { Board } = await import('../js/game/board.js');

function settle(b, max = 600) {
  for (let i = 0; i < max; i++) { if (b.phase === 'idle' || b.phase === 'done') return; b.update(1 / 60); }
}

const RUNS = Number(process.argv[2] || 5);
const levels = [1, 2, 3, 5, 6, 8, 10, 12, 15, 18, 20, 25, 30, 40, 50, 60];
const agg = new Map();

for (let run = 0; run < RUNS; run++) {
  for (const n of levels) {
    const def = levelDef(n);
    const b = new Board({ ctx: null, def, hooks: {} });
    b.layout(360, 640);
    let used = 0;
    while (b.phase !== 'done') {
      const legal = b.findMoves();
      if (!legal.length) break;
      const [a, c] = legal[(Math.random() * legal.length) | 0];
      const p1 = b.centerOf(a.r, a.c), p2 = b.centerOf(c.r, c.c);
      b.down(p1.x, p1.y); b.up(p2.x, p2.y);
      used++; settle(b);
      if (used > def.moves + 80) break;
    }
    const rec = agg.get(n) || { wins: 0, stars: [0, 0, 0, 0], left: 0, score: 0 };
    const won = b.score >= def.target;
    if (won) { rec.wins++; rec.stars[starsForScore(b.score, def)]++; rec.left += def.moves - used; }
    rec.score += b.score;
    agg.set(n, rec);
  }
}

console.log(`level  target  tileVal  moves  winRate  avgScore  stars(1/2/3)  movesLeftWhenWon`);
for (const n of levels) {
  const d = levelDef(n), r = agg.get(n);
  const wr = Math.round((r.wins / RUNS) * 100);
  const st = `${r.stars[1]}/${r.stars[2]}/${r.stars[3]}`;
  const left = r.wins ? (r.left / r.wins).toFixed(1) : '-';
  console.log(
    `L${String(n).padStart(3)}  ${String(d.target).padStart(6)}  ${String(tileValue(n)).padStart(7)}  ` +
    `${String(d.moves).padStart(5)}  ${String(wr).padStart(6)}%  ${String(Math.round(r.score / RUNS)).padStart(8)}  ${st.padStart(12)}  ${String(left).padStart(15)}`
  );
}
process.exit(0);          // main.js's frame driver keeps timers alive otherwise
