/**
 * Lightweight 2D Grid A* pathfinder with obstacle avoidance for wedding guests.
 * Ensures guests route around round tables, stage, and walls (with wider clearance for wheelchairs).
 */

export class HallNavigator {
  constructor(hall, tables) {
    this.hall = hall;
    this.tables = tables;
    this.step = 0.5;
    this.halfW = hall.width / 2;
    this.halfD = hall.depth / 2;
    this.cols = Math.ceil(hall.width / this.step) + 1;
    this.rows = Math.ceil(hall.depth / this.step) + 1;
  }

  _toGrid(x, z) {
    const c = Math.max(0, Math.min(this.cols - 1, Math.round((x + this.halfW) / this.step)));
    const r = Math.max(0, Math.min(this.rows - 1, Math.round((z + this.halfD) / this.step)));
    return [c, r];
  }

  _toWorld(c, r) {
    return {
      x: -this.halfW + c * this.step,
      z: -this.halfD + r * this.step,
    };
  }

  isBlocked(x, z, wheelchair = false) {
    const scaleX = this.hall.width >= 18 ? this.hall.width / 22 : 1;
    const scaleZ = this.hall.depth >= 18 ? this.hall.depth / 36 : 1;
    // Allow entrance porch approach zone
    const inPorch = Math.abs(x) <= 2.2 * scaleX && z >= this.halfD - 4.0 * scaleZ && z <= this.halfD + 0.5;
    if (!inPorch) {
      if (Math.abs(x) > this.halfW - 0.6 || z < -this.halfD + 0.6 || z > this.halfD - 0.6) {
        return true;
      }
    }
    // Mandap stage obstacle in large venue
    if (this.hall.width >= 18 && Math.abs(x) < 5.0 * scaleX && z < -10.8 * scaleZ) {
      return true;
    }
    const glbRatio = this.hall.width >= 18 ? (this.hall.width / 22) / 1.75 : 1;
    for (const t of this.tables) {
      const baseR = t.builtInGlb ? 1.82 * glbRatio : 1.15;
      const tableRadius = wheelchair ? baseR + 0.08 : baseR;
      if (Math.hypot(x - t.x, z - t.z) < tableRadius) return true;
    }
    return false;
  }

  clampPlayerPosition(x, z) {
    const scaleX = this.hall.width >= 18 ? this.hall.width / 22 : 1;
    const scaleZ = this.hall.depth >= 18 ? this.hall.depth / 36 : 1;
    let nx = Math.max(-this.halfW + 0.9, Math.min(this.halfW - 0.9, x));
    let nz = Math.max(-this.halfD + 1.1, Math.min(this.halfD - 1.1, z));
    if (this.hall.width >= 18 && Math.abs(nx) < 5.2 * scaleX && nz < -10.6 * scaleZ) {
      nz = -10.6 * scaleZ;
    }
    const glbRatio = this.hall.width >= 18 ? (this.hall.width / 22) / 1.75 : 1;
    for (const t of this.tables) {
      const dx = nx - t.x;
      const dz = nz - t.z;
      const dist = Math.hypot(dx, dz);
      const minR = t.builtInGlb ? 2.25 * glbRatio : 1.65;
      if (dist > 0.001 && dist < minR) {
        nx = t.x + (dx / dist) * minR;
        nz = t.z + (dz / dist) * minR;
      }
    }
    return { x: nx, z: nz };
  }

  _lineFree(p1, p2, wheelchair) {
    const dist = Math.hypot(p2.x - p1.x, p2.z - p1.z);
    const samples = Math.max(2, Math.ceil(dist / 0.35));
    for (let i = 1; i < samples; i++) {
      const u = i / samples;
      const sx = p1.x + (p2.x - p1.x) * u;
      const sz = p1.z + (p2.z - p1.z) * u;
      if (this.isBlocked(sx, sz, wheelchair)) return false;
    }
    return true;
  }

  findPath(from, to, wheelchair = false) {
    if (Math.hypot(to.x - from.x, to.z - from.z) < 0.8) {
      return [
        { x: from.x, z: from.z },
        { x: to.x, z: to.z },
      ];
    }

    if (this._lineFree(from, to, wheelchair)) {
      return [
        { x: from.x, z: from.z },
        { x: to.x, z: to.z },
      ];
    }

    const [sc, sr] = this._toGrid(from.x, from.z);
    const [gc, gr] = this._toGrid(to.x, to.z);
    const key = (c, r) => r * this.cols + c;
    const startK = key(sc, sr);
    const goalK = key(gc, gr);

    const gScore = new Float32Array(this.cols * this.rows).fill(Infinity);
    const fScore = new Float32Array(this.cols * this.rows).fill(Infinity);
    const cameFrom = new Int32Array(this.cols * this.rows).fill(-1);
    const closed = new Uint8Array(this.cols * this.rows);

    gScore[startK] = 0;
    fScore[startK] = Math.hypot(gc - sc, gr - sr);
    const open = [startK];

    const dirs = [
      [1, 0, 1],
      [-1, 0, 1],
      [0, 1, 1],
      [0, -1, 1],
      [1, 1, 1.414],
      [1, -1, 1.414],
      [-1, 1, 1.414],
      [-1, -1, 1.414],
    ];

    let iterations = 0;
    while (open.length > 0 && iterations < 32000) {
      iterations++;
      let bestIdx = 0;
      for (let i = 1; i < open.length; i++) {
        if (fScore[open[i]] < fScore[open[bestIdx]]) bestIdx = i;
      }
      const cur = open[bestIdx];
      open.splice(bestIdx, 1);
      if (cur === goalK) break;
      if (closed[cur]) continue;
      closed[cur] = 1;

      const cc = cur % this.cols;
      const cr = (cur / this.cols) | 0;

      for (const [dc, dr, stepCost] of dirs) {
        const nc = cc + dc;
        const nr = cr + dr;
        if (nc < 0 || nc >= this.cols || nr < 0 || nr >= this.rows) continue;
        const nk = key(nc, nr);
        if (closed[nk]) continue;

        if (nk !== goalK && nk !== startK) {
          const w = this._toWorld(nc, nr);
          if (this.isBlocked(w.x, w.z, wheelchair)) continue;
        }

        const tentative = gScore[cur] + stepCost;
        if (tentative < gScore[nk]) {
          cameFrom[nk] = cur;
          gScore[nk] = tentative;
          fScore[nk] = tentative + Math.hypot(gc - nc, gr - nr);
          open.push(nk);
        }
      }
    }

    if (cameFrom[goalK] === -1) {
      // Safe sub-aisle fallback: route down central carpet (X=0) to mid-row lane between tables
      const aisleZ = to.z + (to.z < 0 ? 1.35 : -1.35);
      return [
        { x: from.x, z: from.z },
        { x: 0, z: from.z },
        { x: 0, z: aisleZ },
        { x: to.x, z: aisleZ },
        { x: to.x, z: to.z },
      ];
    }

    const raw = [];
    let curr = goalK;
    while (curr !== -1) {
      const c = curr % this.cols;
      const r = (curr / this.cols) | 0;
      raw.push(this._toWorld(c, r));
      if (curr === startK) break;
      curr = cameFrom[curr];
    }
    raw.reverse();
    raw[0] = { x: from.x, z: from.z };
    raw[raw.length - 1] = { x: to.x, z: to.z };

    // String-pulling simplification for natural walking lines
    const smoothed = [raw[0]];
    let anchorIdx = 0;
    while (anchorIdx < raw.length - 1) {
      let farthest = anchorIdx + 1;
      for (let j = raw.length - 1; j > anchorIdx + 1; j--) {
        if (this._lineFree(raw[anchorIdx], raw[j], wheelchair)) {
          farthest = j;
          break;
        }
      }
      smoothed.push(raw[farthest]);
      anchorIdx = farthest;
    }

    return smoothed;
  }
}
