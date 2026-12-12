// Ghép cặp một-một tối ưu (shortest augmenting path), theo đúng cách làm và cách xử lý hoà của scipy.

/** cost[i][j] hữu hạn. Trả về [[i, j], ...] với min(nr, nc) cặp. */
export function assign(cost, maximize = false) {
  let nr = cost.length;
  let nc = nr ? cost[0].length : 0;
  if (!nr || !nc) return [];
  const sign = maximize ? -1 : 1;
  const flip = nc < nr;
  const c = flip ? (i, j) => sign * cost[j][i] : (i, j) => sign * cost[i][j];
  if (flip) [nr, nc] = [nc, nr];

  const u = new Float64Array(nr), v = new Float64Array(nc);
  const path = new Int32Array(nc).fill(-1);
  const col4row = new Int32Array(nr).fill(-1), row4col = new Int32Array(nc).fill(-1);
  for (let cur = 0; cur < nr; cur++) {
    const dist = new Float64Array(nc).fill(Infinity);
    const SR = new Uint8Array(nr), SC = new Uint8Array(nc);
    const remaining = Array.from({ length: nc }, (_, k) => nc - k - 1);
    let min = 0, i = cur, sink = -1;
    while (sink === -1) {
      let index = -1, lowest = Infinity;
      SR[i] = 1;
      for (let k = 0; k < remaining.length; k++) {
        const j = remaining[k];
        const r = min + c(i, j) - u[i] - v[j];
        if (r < dist[j]) {
          path[j] = i;
          dist[j] = r;
        }
        if (dist[j] < lowest || (dist[j] === lowest && row4col[j] === -1)) {
          lowest = dist[j];
          index = k;
        }
      }
      min = lowest;
      if (min === Infinity) throw new Error("ma trận chi phí không ghép được");
      const j = remaining[index];
      if (row4col[j] === -1) sink = j;
      else i = row4col[j];
      SC[j] = 1;
      remaining[index] = remaining[remaining.length - 1];
      remaining.pop();
    }
    u[cur] += min;
    for (let r = 0; r < nr; r++) if (SR[r] && r !== cur) u[r] += min - dist[col4row[r]];
    for (let j = 0; j < nc; j++) if (SC[j]) v[j] -= min - dist[j];
    for (let j = sink; ; ) {
      const r = path[j];
      row4col[j] = r;
      const next = col4row[r];
      col4row[r] = j;
      j = next;
      if (r === cur) break;
    }
  }
  const out = [];
  for (let r = 0; r < nr; r++) out.push(flip ? [col4row[r], r] : [r, col4row[r]]);
  return out.sort((a, b) => a[0] - b[0]);
}

/** Như trên nhưng ô NaN là cặp cấm: ghép được nhiều cặp nhất trước, rồi mới tới tổng chi phí nhỏ nhất. */
export function assignSparse(cost) {
  const nr = cost.length, nc = nr ? cost[0].length : 0;
  let lo = Infinity, hi = -Infinity;
  for (const row of cost) for (const x of row) if (Number.isFinite(x)) (lo = Math.min(lo, x)), (hi = Math.max(hi, x));
  if (lo === Infinity) return [];
  const big = hi + 2 * Math.min(nr, nc) * (hi - lo + 1) + 1;
  return assign(cost.map((row) => row.map((x) => (Number.isFinite(x) ? x : big)))).filter(([i, j]) => Number.isFinite(cost[i][j]));
}
