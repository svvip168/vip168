export const THUNDER_SIZES = [100, 200, 500, 1000, 2000, 3000, 5000] as const;

const COLUMNS = 5;
const ROWS = 6;
const PAY = [[4,12,32],[5,15,40],[6,18,50],[8,20,60],[10,25,80],[15,40,120],[20,50,200],[25,75,250],[30,100,300],[50,200,1000]];
const BONUS: Record<number, [number, number]> = {
  1: [0.25, 1], 4: [5, 10], 9: [20, 200], 16: [50, 500], 25: [200, 1000], 30: [1000, 5000],
};
const MULTIPLIERS = [2, 5, 10, 25, 50, 100, 500];
const MULTIPLIER_WEIGHTS = [45, 27, 15, 8, 3.5, 1.2, 0.3];
const MAX_FREE_SPINS = 500;

function seededRandom(seed: number) {
  let value = seed >>> 0 || 1;
  return () => {
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    return (value >>> 0) / 4294967296;
  };
}

export function simulateThunderSlot(sizeIndex: number, multiplier: number, seed: number) {
  if (!Number.isInteger(sizeIndex) || sizeIndex < 0 || sizeIndex >= THUNDER_SIZES.length) throw new RangeError('invalid size index');
  if (!Number.isInteger(multiplier) || multiplier < 1 || multiplier > 10) throw new RangeError('invalid multiplier');
  if (!Number.isInteger(seed) || seed < 1 || seed > 0xffffffff) throw new RangeError('invalid seed');

  const random = seededRandom(seed);
  const size = THUNDER_SIZES[sizeIndex];
  const stakeRaw = 20 * size * multiplier;
  const capRaw = 5000 * stakeRaw;
  const cells: Array<{ symbol: number } | null> = Array(COLUMNS * ROWS).fill(null);
  const tiles = Array(COLUMNS * ROWS).fill(0);
  let total = 0;
  let pool = 0;

  const chooseSymbol = () => {
    if (random() < 0.025) {
      let roll = random() * 100, index = 0;
      while (index < MULTIPLIER_WEIGHTS.length - 1 && (roll -= MULTIPLIER_WEIGHTS[index]) > 0) index++;
      return 11 + index;
    }
    const roll = random();
    return roll < 0.025 ? 10 : roll < 0.7 ? Math.floor((roll - 0.025) / 0.135) : 5 + Math.floor((roll - 0.7) / 0.06);
  };

  const fill = () => {
    for (let column = 0; column < COLUMNS; column++) {
      const keep: Array<{ symbol: number }> = [];
      for (let row = ROWS - 1; row >= 0; row--) {
        const cell = cells[row * COLUMNS + column];
        if (cell) keep.push(cell);
      }
      for (let row = ROWS - 1, index = 0; row >= 0; row--, index++) {
        cells[row * COLUMNS + column] = keep[index] || { symbol: chooseSymbol() };
      }
    }
  };
  const drop = () => {
    cells.fill(null);
    fill();
  };
  const getBlocks = () => {
    const used = Array(COLUMNS * ROWS).fill(false);
    const blocks: Array<{ size: number }> = [];
    for (const [width, height] of [[5,6],[5,5],[4,4],[3,3],[2,2],[1,1]]) {
      for (let row = 0; row + height <= ROWS; row++) for (let column = 0; column + width <= COLUMNS; column++) {
        const ids: number[] = [];
        for (let y = row; y < row + height; y++) for (let x = column; x < column + width; x++) ids.push(y * COLUMNS + x);
        if (ids.every((id) => tiles[id] === 2 && !used[id])) {
          ids.forEach((id) => { used[id] = true; });
          blocks.push({ size: width * height });
        }
      }
    }
    return blocks;
  };
  const cascade = (isFree: boolean) => {
    const start = total;
    while (total < capRaw) {
      const counts = Array(11).fill(0);
      cells.forEach((cell) => { if (cell) counts[cell.symbol]++; });
      const hits = Array.from({ length: 10 }, (_, symbol) => symbol).filter((symbol) => counts[symbol] >= 8);
      if (!hits.length) break;

      const hitIds = cells.map((cell, index) => cell && hits.includes(cell.symbol) ? index : -1).filter((index) => index >= 0);
      let award = 0;
      for (const symbol of hits) {
        const count = counts[symbol];
        award += PAY[symbol][count >= 12 ? 2 : count >= 10 ? 1 : 0] * size * multiplier;
      }
      total = Math.min(total + award, capRaw);
      hitIds.forEach((id) => { cells[id] = null; tiles[id] = Math.min(2, tiles[id] + 1); });
      fill();
    }
    const gained = total - start;
    const multiplierSymbols = cells.filter((cell): cell is { symbol: number } => Boolean(cell && cell.symbol > 10));
    if (gained && multiplierSymbols.length) {
      let sum = 0;
      for (const cell of multiplierSymbols) {
        sum += MULTIPLIERS[cell.symbol - 11];
        if (isFree) pool += MULTIPLIERS[cell.symbol - 11];
      }
      if (isFree) sum = pool;
      total = Math.min(total + gained * (sum - 1), capRaw);
    }
  };
  const awardBonus = () => {
    for (const block of getBlocks()) {
      const range = BONUS[block.size];
      if (!range) continue;
      const award = Number((range[0] + (range[1] - range[0]) * random() ** 4).toFixed(2));
      total = Math.min(total + award * stakeRaw, capRaw);
      if (total >= capRaw) break;
    }
  };

  drop();
  cascade(false);
  const initialScatters = cells.filter((cell) => cell?.symbol === 10).length;
  if (initialScatters >= 3 && total < capRaw) {
    let freeSpins = 10 + (initialScatters - 3) * 2;
    tiles.fill(1);
    pool = 0;
    let played = 0;
    while (freeSpins > 0 && total < capRaw && played < MAX_FREE_SPINS) {
      freeSpins--;
      played++;
      drop();
      cascade(true);
      const scatters = cells.filter((cell) => cell?.symbol === 10).length;
      if (scatters >= 3) freeSpins += 10 + (scatters - 3) * 2;
    }
  }
  awardBonus();

  return {
    seed,
    sizeIndex,
    multiplier,
    stake: Number((stakeRaw / 1000).toFixed(2)),
    payout: Number((total / 1000).toFixed(2)),
  };
}
