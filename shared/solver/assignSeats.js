/**
 * Pure, framework-agnostic Shaadi Seating solver.
 * Shared between React UI, unit tests, and AWS Lambda / Step Functions.
 */

export const DEFAULT_WEIGHTS = {
  warm: 250,
  wantsWarm: 40,
  draught: 220,
  speaker: 200,
  family: 140,
  alone: 140,
  move: 100,
};

export const MOVE_BUDGET_PROFILES = [
  {
    id: 'budget-0',
    label: 'Option 1 · Move 0 seated guests',
    maxMoves: 0,
    weights: { warm: 250, wantsWarm: 30, draught: 220, speaker: 200, family: 120, alone: 120, move: 600 },
  },
  {
    id: 'budget-2',
    label: 'Option 2 · Move up to 2 guests (Keep family together)',
    maxMoves: 2,
    weights: { warm: 250, wantsWarm: 40, draught: 220, speaker: 200, family: 280, alone: 150, move: 140 },
  },
  {
    id: 'budget-min',
    label: 'Minimal-move resolution',
    maxMoves: 6,
    onlyIfNeeded: true,
    weights: { warm: 300, wantsWarm: 40, draught: 280, speaker: 220, family: 200, alone: 140, move: 300 },
  },
];

function normalizeFeuds(rawFeuds = []) {
  return rawFeuds.map((f) =>
    Array.isArray(f) ? { a: f[0], b: f[1], level: 'same-table' } : { a: f.a, b: f.b, level: f.level || 'same-table' }
  );
}

function tablesTooCloseForSevereFeud(t1, t2, tables) {
  if (!t1 || !t2) return false;
  if (t1.id === t2.id) return true;
  // For large halls (>= 10 tables), 'far-apart' requires >= 7.5m separation or opposite wings
  if (tables.length >= 10) {
    const dist = Math.hypot(t1.x - t2.x, t1.z - t2.z);
    if (dist < 7.5 && Math.sign(t1.x) === Math.sign(t2.x)) return true;
  }
  return false;
}

function buildContext(guests, tables, rules = {}, prevPlan = null, customWeights = null) {
  const weights = { ...DEFAULT_WEIGHTS, ...(rules.weights || {}), ...(customWeights || {}) };
  const guestMap = new Map(guests.map((g) => [g.id, g]));
  const tableMap = new Map(tables.map((t) => [t.id, t]));

  const feudList = normalizeFeuds(rules.feuds || []);
  const feuds = new Map(guests.map((g) => [g.id, new Map()]));
  for (const { a, b, level } of feudList) {
    if (feuds.has(a) && feuds.has(b) && a !== b) {
      feuds.get(a).set(b, level);
      feuds.get(b).set(a, level);
    }
  }

  const familyGroups = new Map();
  for (const g of guests) {
    if (!g.familyId) continue;
    if (!familyGroups.has(g.familyId)) familyGroups.set(g.familyId, []);
    familyGroups.get(g.familyId).push(g.id);
  }

  // Bidirectional helper <-> assisted guest links (MUST HOLD rule)
  const helperPeers = new Map(guests.map((g) => [g.id, new Set()]));
  for (const g of guests) {
    if (g.helperForId && guestMap.has(g.helperForId)) {
      helperPeers.get(g.id).add(g.helperForId);
      helperPeers.get(g.helperForId).add(g.id);
    }
  }

  return { guests, tables, rules, prevPlan, weights, guestMap, tableMap, feuds, feudList, familyGroups, helperPeers };
}

function collectHelperGroup(startId, ctx) {
  const visited = new Set([startId]);
  const queue = [startId];
  while (queue.length > 0) {
    const cur = queue.shift();
    for (const pId of ctx.helperPeers.get(cur) || []) {
      if (!visited.has(pId)) {
        visited.add(pId);
        queue.push(pId);
      }
    }
  }
  return [...visited];
}

/**
 * Organiser's placing order:
 * 1. Wheelchair guests
 * 2. Feuding uncles / relatives (highest conflict degree first)
 * 3. Elders with a helper (paired)
 * 4. Large families (size >= 3)
 * 5. Singles and couples
 * 6. Remaining / spare seats
 */
function orderGuests(ctx) {
  const { guests, feuds, familyGroups, helperPeers } = ctx;

  const tierOf = (g) => {
    if (g.wheelchair) return 1;
    if ((feuds.get(g.id)?.size || 0) > 0) return 2;
    if (g.elder || (helperPeers.get(g.id)?.size || 0) > 0) return 3;
    const famSize = g.familyId ? familyGroups.get(g.familyId)?.length || 1 : 1;
    if (famSize >= 3) return 4;
    return 5;
  };

  return [...guests].sort((a, b) => {
    const ta = tierOf(a);
    const tb = tierOf(b);
    if (ta !== tb) return ta - tb;

    const fa = feuds.get(a.id)?.size || 0;
    const fb = feuds.get(b.id)?.size || 0;
    if (fa !== fb) return fb - fa;

    const sa = a.familyId ? familyGroups.get(a.familyId)?.length || 1 : 1;
    const sb = b.familyId ? familyGroups.get(b.familyId)?.length || 1 : 1;
    if (sa !== sb) return sb - sa;

    const ka = a.familyId || a.helperForId || a.id;
    const kb = b.familyId || b.helperForId || b.id;
    if (ka !== kb) return ka.localeCompare(kb);
    return a.id.localeCompare(b.id);
  });
}

function canSitAt(guest, table, tableGuests, assignments, ctx, ignoreGuestId = null) {
  if (!table) return { ok: false, reason: 'missing_table' };
  const currentCount = tableGuests.reduce((acc, id) => acc + (id === ignoreGuestId ? 0 : 1), 0);
  if (currentCount >= table.capacity) {
    return { ok: false, reason: `${table.label} is full (${table.capacity}/${table.capacity})` };
  }
  if (guest.wheelchair && !table.accessible) {
    return { ok: false, reason: `${table.label} has no wheelchair ramp` };
  }

  // Must-hold: helper & assisted person must sit at the same table
  const peers = ctx.helperPeers.get(guest.id);
  if (peers && peers.size > 0) {
    for (const pId of peers) {
      if (pId === ignoreGuestId) continue;
      const pTable = assignments[pId];
      if (pTable && pTable !== table.id) {
        const peer = ctx.guestMap.get(pId);
        return {
          ok: false,
          reason: `Must sit with helper/assisted guest ${peer?.name || pId} at ${ctx.tableMap.get(pTable)?.label || pTable}`,
        };
      }
    }
  }

  // Must-hold: feuds (same-table or far-apart)
  const guestFeuds = ctx.feuds.get(guest.id);
  if (guestFeuds) {
    for (const [enemyId, level] of guestFeuds.entries()) {
      if (enemyId === ignoreGuestId) continue;
      const enemyTableId = assignments[enemyId];
      if (!enemyTableId) continue;
      if (enemyTableId === table.id) {
        const enemy = ctx.guestMap.get(enemyId);
        return { ok: false, reason: `Feud with ${enemy?.name || enemyId} at ${table.label}` };
      }
      if (level === 'far-apart' && tablesTooCloseForSevereFeud(table, ctx.tableMap.get(enemyTableId), ctx.tables)) {
        const enemy = ctx.guestMap.get(enemyId);
        return { ok: false, reason: `Severe feud requires ${guest.name} far apart from ${enemy?.name || enemyId}` };
      }
    }
  }

  return { ok: true };
}

function scoreTablePlacement(guest, tableId, assignments, byTable, ctx) {
  const { tableMap, weights, prevPlan, familyGroups } = ctx;
  const table = tableMap.get(tableId);
  let cost = 0;

  if (guest.elder) {
    if (!table.warm) cost += weights.warm;
    if (table.nearDraught) cost += weights.draught;
    if (table.nearSpeaker) cost += weights.speaker;
  } else {
    if (table.warm) cost += guest.wantsWarm ? 65 : 90;
    if (guest.wantsWarm && !table.warm) cost += weights.wantsWarm;
  }

  if (!guest.wheelchair && table.accessible) {
    cost += 20;
  }

  if (prevPlan && prevPlan[guest.id] && prevPlan[guest.id] !== tableId) {
    cost += weights.move;
  }

  // Household / family cohesion
  if (guest.familyId) {
    const members = familyGroups.get(guest.familyId) || [];
    if (members.length > 1) {
      let anyPlacedElsewhere = false;
      let anyAtSameTable = false;
      for (const mId of members) {
        if (mId === guest.id) continue;
        const mTable = assignments[mId];
        if (!mTable) continue;
        if (mTable === tableId) anyAtSameTable = true;
        else anyPlacedElsewhere = true;
      }
      if (anyPlacedElsewhere && !anyAtSameTable) {
        cost += weights.family;
      }
    }
  }

  // Nobody alone: reward tables that already share side or family
  const occ = byTable.get(tableId) || [];
  if (occ.length > 0 && !occ.some((id) => ctx.guestMap.get(id)?.side === guest.side || (guest.familyId && ctx.guestMap.get(id)?.familyId === guest.familyId))) {
    cost += weights.alone * 0.4;
  }

  // Compact active tables so empty tables auto-collapse
  cost += occ.length === 0 ? 18 : -occ.length * 0.4;
  return cost;
}

export function evaluateCost(assignments, ctx) {
  const { guests, tableMap, weights, prevPlan, familyGroups } = ctx;
  let cost = 0;

  const byTable = new Map(ctx.tables.map((t) => [t.id, []]));
  for (const g of guests) {
    const tId = assignments[g.id];
    if (tId && byTable.has(tId)) byTable.get(tId).push(g.id);
  }

  for (const g of guests) {
    const tId = assignments[g.id];
    if (!tId) continue;
    const t = tableMap.get(tId);
    if (!t) continue;

    if (g.elder) {
      if (!t.warm) cost += weights.warm;
      if (t.nearDraught) cost += weights.draught;
      if (t.nearSpeaker) cost += weights.speaker;
    } else if (g.wantsWarm && !t.warm) {
      cost += weights.wantsWarm;
    }

    if (prevPlan && prevPlan[g.id] && prevPlan[g.id] !== tId) {
      cost += weights.move;
    }

    // Check if guest is sitting completely alone (no family & no same-side guest when others exist)
    const tablePeers = byTable.get(tId) || [];
    if (tablePeers.length > 1) {
      const hasKnown = tablePeers.some(
        (id) =>
          id !== g.id &&
          ((g.familyId && ctx.guestMap.get(id)?.familyId === g.familyId) ||
            ctx.guestMap.get(id)?.side === g.side)
      );
      if (!hasKnown) cost += weights.alone;
    }
  }

  for (const [, memberIds] of familyGroups.entries()) {
    if (memberIds.length <= 1) continue;
    const usedTables = new Set();
    for (const id of memberIds) {
      if (assignments[id]) usedTables.add(assignments[id]);
    }
    if (usedTables.size > 1) {
      cost += (usedTables.size - 1) * weights.family;
    }
  }

  return cost;
}

/**
 * Independent post-solve must-hold rule verification.
 */
export function validateHardRules(assignments, guests, tables, rules) {
  const ctx = buildContext(guests, tables, rules);
  const violations = [];
  const counts = new Map(tables.map((t) => [t.id, []]));
  const seenGuestIds = new Set();

  for (const g of guests) {
    if (seenGuestIds.has(g.id)) {
      violations.push({ code: 'DUPLICATE_GUEST', message: `Duplicate guest record: ${g.name} (${g.id}).` });
      continue;
    }
    seenGuestIds.add(g.id);
    const tId = assignments[g.id];
    if (Array.isArray(tId)) {
      violations.push({ code: 'DUPLICATE_ASSIGNMENT', message: `${g.name} has multiple seat assignments.` });
      continue;
    }
    if (!tId) {
      violations.push({ code: 'UNSEATED', message: `${g.name} is not seated.` });
      continue;
    }
    const t = ctx.tableMap.get(tId);
    if (!t) {
      violations.push({ code: 'INVALID_TABLE', message: `${g.name} assigned to unknown table ${tId}.` });
      continue;
    }
    if (g.wheelchair && !t.accessible) {
      violations.push({ code: 'WHEELCHAIR', message: `${g.name} requires wheelchair access, but ${t.label} is not accessible.` });
    }
    for (const pId of ctx.helperPeers.get(g.id) || []) {
      if (assignments[pId] && assignments[pId] !== tId) {
        const peer = ctx.guestMap.get(pId);
        violations.push({ code: 'HELPER_SEPARATED', message: `${g.name} must sit with ${peer?.name || pId}.` });
      }
    }
    counts.get(tId).push(g.id);
  }

  for (const t of tables) {
    const seated = counts.get(t.id) || [];
    if (seated.length > t.capacity) {
      violations.push({ code: 'CAPACITY', message: `${t.label} exceeds capacity (${seated.length}/${t.capacity}).` });
    }
  }

  for (const { a, b, level } of ctx.feudList) {
    const ta = assignments[a];
    const tb = assignments[b];
    if (!ta || !tb) continue;
    const ga = ctx.guestMap.get(a)?.name || a;
    const gb = ctx.guestMap.get(b)?.name || b;
    if (ta === tb) {
      violations.push({ code: 'FEUD', message: `${ga} and ${gb} have a feud and cannot share ${ctx.tableMap.get(ta)?.label || ta}.` });
    } else if (level === 'far-apart' && tablesTooCloseForSevereFeud(ctx.tableMap.get(ta), ctx.tableMap.get(tb), tables)) {
      violations.push({ code: 'FEUD_DISTANCE', message: `${ga} and ${gb} have a severe feud and are seated too close.` });
    }
  }

  return violations;
}

function precheckFeasibility(ctx) {
  const { guests, tables, feuds } = ctx;
  const conflicts = [];

  const totalCapacity = tables.reduce((s, t) => s + t.capacity, 0);
  if (guests.length > totalCapacity) {
    conflicts.push({
      code: 'TOTAL_CAPACITY',
      rule: 'Table capacity',
      message: `${guests.length} guests need seats, but hall capacity is only ${totalCapacity} seats.`,
    });
  }

  const wheelchairGuests = guests.filter((g) => g.wheelchair);
  const accessibleCap = tables.filter((t) => t.accessible).reduce((s, t) => s + t.capacity, 0);
  if (wheelchairGuests.length > accessibleCap) {
    const preview = wheelchairGuests.slice(0, 4).map((g) => g.name).join(', ');
    const extra = wheelchairGuests.length > 4 ? ` (+${wheelchairGuests.length - 4} more)` : '';
    conflicts.push({
      code: 'WHEELCHAIR_CAPACITY',
      rule: 'Wheelchair accessibility + capacity',
      message: `${wheelchairGuests.length} wheelchair guests (${preview}${extra}) need accessible seats, but only ${accessibleCap} accessible seats exist.`,
    });
  }

  const accessibleTables = tables.filter((t) => t.accessible);
  if (wheelchairGuests.length > 1 && accessibleTables.length > 0) {
    let maxFeudGroup = 1;
    for (const wg of wheelchairGuests) {
      let clique = 1;
      for (const other of wheelchairGuests) {
        if (other.id !== wg.id && feuds.get(wg.id)?.has(other.id)) clique++;
      }
      if (clique > maxFeudGroup) maxFeudGroup = clique;
    }
    if (maxFeudGroup > accessibleTables.length) {
      conflicts.push({
        code: 'WHEELCHAIR_FEUD',
        rule: 'Wheelchair accessibility + feuds',
        message: `Feuding wheelchair guests require at least ${maxFeudGroup} separate accessible tables, but only ${accessibleTables.length} accessible table(s) exist.`,
      });
    }
  }

  return conflicts;
}

function tryEjectAndPlace(guest, assignments, byTable, ctx, lockedSet, moveBudgetLeft, maxDepth = 2) {
  if (moveBudgetLeft <= 0) return null;
  const { tables, guestMap } = ctx;

  let bestPlan = null;
  let bestDelta = Infinity;

  for (const t1 of tables) {
    if (guest.wheelchair && !t1.accessible) continue;
    const occ1 = byTable.get(t1.id);
    const feudPartnersOnT1 = occ1.filter((id) => ctx.feuds.get(guest.id)?.has(id));
    if (feudPartnersOnT1.length > 1) continue;

    const candidatesToEject = feudPartnersOnT1.length === 1 ? feudPartnersOnT1 : occ1;
    for (const vId of candidatesToEject) {
      if (lockedSet.has(vId)) continue;
      if ((ctx.helperPeers.get(vId)?.size || 0) > 0) continue; // Keep helper pairs intact
      const v = guestMap.get(vId);
      const checkGuest = canSitAt(guest, t1, occ1, assignments, ctx, vId);
      if (!checkGuest.ok) continue;

      for (const t2 of tables) {
        if (t2.id === t1.id) continue;
        const occ2 = byTable.get(t2.id);
        const checkV = canSitAt(v, t2, occ2, assignments, ctx);
        if (!checkV.ok) continue;

        const delta =
          scoreTablePlacement(guest, t1.id, assignments, byTable, ctx) +
          scoreTablePlacement(v, t2.id, assignments, byTable, ctx) -
          scoreTablePlacement(v, t1.id, assignments, byTable, ctx);

        if (delta < bestDelta) {
          bestDelta = delta;
          bestPlan = { depth: 1, moves: [{ guestId: vId, from: t1.id, to: t2.id }], targetTable: t1.id };
        }
      }
    }
  }

  if (bestPlan || maxDepth < 2 || moveBudgetLeft < 2) return bestPlan;

  for (const t1 of tables) {
    if (guest.wheelchair && !t1.accessible) continue;
    const occ1 = byTable.get(t1.id);
    const feudOnT1 = occ1.filter((id) => ctx.feuds.get(guest.id)?.has(id));
    if (feudOnT1.length > 1) continue;
    const eject1List = feudOnT1.length === 1 ? feudOnT1 : occ1;

    for (const v1Id of eject1List) {
      if (lockedSet.has(v1Id) || (ctx.helperPeers.get(v1Id)?.size || 0) > 0) continue;
      const v1 = guestMap.get(v1Id);
      if (!canSitAt(guest, t1, occ1, assignments, ctx, v1Id).ok) continue;

      for (const t2 of tables) {
        if (t2.id === t1.id) continue;
        if (v1.wheelchair && !t2.accessible) continue;
        const occ2 = byTable.get(t2.id);
        const feudOnT2 = occ2.filter((id) => ctx.feuds.get(v1Id)?.has(id));
        if (feudOnT2.length > 1) continue;
        const eject2List = feudOnT2.length === 1 ? feudOnT2 : occ2;

        for (const v2Id of eject2List) {
          if (lockedSet.has(v2Id) || (ctx.helperPeers.get(v2Id)?.size || 0) > 0) continue;
          const v2 = guestMap.get(v2Id);
          if (!canSitAt(v1, t2, occ2, assignments, ctx, v2Id).ok) continue;

          for (const t3 of tables) {
            if (t3.id === t1.id || t3.id === t2.id) continue;
            const occ3 = byTable.get(t3.id);
            if (!canSitAt(v2, t3, occ3, assignments, ctx).ok) continue;

            return {
              depth: 2,
              moves: [
                { guestId: v2Id, from: t2.id, to: t3.id },
                { guestId: v1Id, from: t1.id, to: t2.id },
              ],
              targetTable: t1.id,
            };
          }
        }
      }
    }
  }

  return null;
}

function buildBlockedDiagnosis(guest, byTable, assignments, ctx) {
  const reasons = ctx.tables.map((t) => {
    const check = canSitAt(guest, t, byTable.get(t.id), assignments, ctx);
    return check.ok ? `${t.label}: available` : `${t.label}: ${check.reason}`;
  });
  return {
    code: 'NO_VALID_TABLE',
    guestId: guest.id,
    rule: guest.wheelchair ? 'Wheelchair accessibility + capacity + feuds' : 'Table capacity + feuds',
    message: `Could not place ${guest.name}${guest.wheelchair ? ' (wheelchair)' : ''}: ${reasons.slice(0, 4).join('; ')}${reasons.length > 4 ? '...' : ''}`,
  };
}

function countMovedAgainstPrev(assignments, prevPlan) {
  if (!prevPlan) return 0;
  let count = 0;
  for (const [gId, prevT] of Object.entries(prevPlan)) {
    if (prevT && assignments[gId] && assignments[gId] !== prevT) count++;
  }
  return count;
}

function runSingleSolve(
  guests,
  tables,
  rules,
  prevPlan,
  customWeights,
  { timeBudgetMs = 80, maxMoves = Infinity, lockedAssignments = {} } = {}
) {
  const t0 = performance.now();
  const ctx = buildContext(guests, tables, rules, prevPlan, customWeights);
  const preConflicts = precheckFeasibility(ctx);
  if (preConflicts.length > 0) {
    return { status: 'INFEASIBLE', conflicts: preConflicts, assignments: null, cost: Infinity };
  }

  const assignments = {};
  const byTable = new Map(tables.map((t) => [t.id, []]));
  const lockedSet = new Set(Object.keys(lockedAssignments || {}));

  const assign = (guestId, tableId) => {
    const old = assignments[guestId];
    if (old && byTable.has(old)) {
      const arr = byTable.get(old);
      const idx = arr.indexOf(guestId);
      if (idx >= 0) arr.splice(idx, 1);
    }
    assignments[guestId] = tableId;
    byTable.get(tableId).push(guestId);
  };

  // Hard-lock organiser-locked guests first
  for (const g of guests) {
    const lockedT = lockedAssignments?.[g.id];
    if (!lockedT || !ctx.tableMap.has(lockedT)) continue;
    const check = canSitAt(g, ctx.tableMap.get(lockedT), byTable.get(lockedT), assignments, ctx);
    if (!check.ok) {
      return {
        status: 'INFEASIBLE',
        conflicts: [
          {
            code: 'LOCKED_CONFLICT',
            rule: 'Locked guest conflict',
            message: `Locked guest ${g.name} cannot remain at ${ctx.tableMap.get(lockedT)?.label}: ${check.reason}`,
          },
        ],
        assignments: null,
        cost: Infinity,
      };
    }
    assign(g.id, lockedT);
  }

  // When replanning with a finite move budget (e.g., maxMoves = 0, 2), anchor valid previous seats first
  // (Skip hard-anchoring when maxMoves === Infinity so blocked helpers/families can relocate cleanly as blocks)
  if (prevPlan && maxMoves < Infinity) {
    for (const g of guests) {
      if (assignments[g.id]) continue;
      const prevT = prevPlan[g.id];
      if (!prevT || !ctx.tableMap.has(prevT)) continue;
      const check = canSitAt(g, ctx.tableMap.get(prevT), byTable.get(prevT), assignments, ctx);
      if (check.ok) assign(g.id, prevT);
    }
  }

  const ordered = orderGuests(ctx);

  // Stage 2: Household-block + individual placement
  for (const guest of ordered) {
    if (assignments[guest.id]) continue;

    // Try placing helper + assisted guest(s) together as a unit if unplaced
    const helperGroupIds = collectHelperGroup(guest.id, ctx);
    const unplacedHelpers = helperGroupIds.filter((id) => !assignments[id]);
    if (helperGroupIds.length >= 2 && unplacedHelpers.length >= 2) {
      const groupMembers = unplacedHelpers.map((id) => ctx.guestMap.get(id)).filter(Boolean);
      let bestPairTable = null;
      let bestPairScore = Infinity;
      for (const t of tables) {
        const occ = byTable.get(t.id);
        if (occ.length + groupMembers.length > t.capacity) continue;
        if (!groupMembers.every((m) => canSitAt(m, t, occ, assignments, ctx).ok)) continue;
        const s = groupMembers.reduce(
          (sum, m) => sum + scoreTablePlacement(m, t.id, assignments, byTable, ctx),
          0
        );
        if (s < bestPairScore) {
          bestPairScore = s;
          bestPairTable = t.id;
        }
      }
      if (bestPairTable) {
        groupMembers.forEach((m) => assign(m.id, bestPairTable));
        continue;
      }
    }

    // Try placing an unplaced household block together if it fits in one table
    if (guest.familyId && helperGroupIds.length === 1) {
      const unplacedFam = (ctx.familyGroups.get(guest.familyId) || [])
        .map((id) => ctx.guestMap.get(id))
        .filter((m) => m && !assignments[m.id]);

      if (unplacedFam.length >= 2 && unplacedFam.length <= 8) {
        let bestBlockTable = null;
        let bestBlockScore = Infinity;
        for (const t of tables) {
          const occ = byTable.get(t.id);
          if (occ.length + unplacedFam.length > t.capacity) continue;
          const allOk = unplacedFam.every((m) => canSitAt(m, t, occ, assignments, ctx).ok);
          if (!allOk) continue;
          const s = unplacedFam.reduce(
            (sum, m) => sum + scoreTablePlacement(m, t.id, assignments, byTable, ctx),
            0
          );
          if (s < bestBlockScore) {
            bestBlockScore = s;
            bestBlockTable = t.id;
          }
        }
        if (bestBlockTable) {
          unplacedFam.forEach((m) => assign(m.id, bestBlockTable));
          continue;
        }
      }
    }

    // Individual placement
    let bestTable = null;
    let bestScore = Infinity;
    for (const table of tables) {
      const check = canSitAt(guest, table, byTable.get(table.id), assignments, ctx);
      if (!check.ok) continue;
      const s = scoreTablePlacement(guest, table.id, assignments, byTable, ctx);
      if (s < bestScore) {
        bestScore = s;
        bestTable = table.id;
      }
    }

    if (bestTable) {
      assign(guest.id, bestTable);
    } else {
      const usedMoves = countMovedAgainstPrev(assignments, prevPlan);
      const budgetLeft = maxMoves - usedMoves;
      const ejection = tryEjectAndPlace(guest, assignments, byTable, ctx, lockedSet, budgetLeft, 2);
      if (!ejection) {
        return {
          status: 'INFEASIBLE',
          conflicts: [buildBlockedDiagnosis(guest, byTable, assignments, ctx)],
          assignments: null,
          cost: Infinity,
        };
      }
      for (const mv of ejection.moves) assign(mv.guestId, mv.to);
      assign(guest.id, ejection.targetTable);
    }
  }

  // Stage 3a: Fast targeted repair for cold/draught/speaker-exposed grandparents (including helper units, within move budget)
  const seenElderUnits = new Set();
  const needyElderUnits = [];
  for (const g of ordered) {
    if (!g.elder || seenElderUnits.has(g.id)) continue;
    const unitIds = collectHelperGroup(g.id, ctx);
    unitIds.forEach((id) => seenElderUnits.add(id));
    if (unitIds.some((id) => lockedSet.has(id))) continue;
    const t = ctx.tableMap.get(assignments[g.id]);
    if (!t || !t.warm || t.nearDraught || t.nearSpeaker) {
      needyElderUnits.push(unitIds.map((id) => ctx.guestMap.get(id)).filter(Boolean));
    }
  }

  for (const unit of needyElderUnits) {
    const unitSize = unit.length;
    const eTableId = assignments[unit[0].id];
    const eTable = ctx.tableMap.get(eTableId);
    const unitPrevMoves = prevPlan
      ? unit.filter((m) => prevPlan[m.id] && prevPlan[m.id] === eTableId).length
      : 0;
    if (countMovedAgainstPrev(assignments, prevPlan) + unitPrevMoves > maxMoves) continue;

    let fixed = false;
    // Temporarily clear unit's current table entries in assignments so canSitAt doesn't flag peers at eTableId
    unit.forEach((m) => {
      delete assignments[m.id];
    });

    for (const wt of tables) {
      if (!wt.warm || wt.nearDraught || wt.nearSpeaker || wt.id === eTableId) continue;
      const occ = byTable.get(wt.id);
      if (occ.length + unitSize > wt.capacity) continue;
      if (unit.every((m) => canSitAt(m, wt, occ, assignments, ctx).ok)) {
        unit.forEach((m) => {
          assignments[m.id] = eTableId;
          assign(m.id, wt.id);
        });
        fixed = true;
        break;
      }
    }
    if (fixed) continue;

    // Swap entire elder/helper unit with k non-elder, non-helper, unlocked occupants at a warm table
    for (const wt of tables) {
      if (!wt.warm || wt.nearDraught || wt.nearSpeaker || wt.id === eTableId) continue;
      const eligibleOccs = byTable
        .get(wt.id)
        .filter((occId) => {
          if (lockedSet.has(occId) || (ctx.helperPeers.get(occId)?.size || 0) > 0) return false;
          return !ctx.guestMap.get(occId)?.elder;
        })
        .map((id) => ctx.guestMap.get(id));
      if (eligibleOccs.length < unitSize) continue;

      const swapOut = eligibleOccs.slice(0, unitSize);
      const swapOutIds = new Set(swapOut.map((o) => o.id));
      const unitIds = new Set(unit.map((m) => m.id));

      const extraSwapMoves = prevPlan
        ? swapOut.filter((o) => prevPlan[o.id] && prevPlan[o.id] === wt.id).length
        : 0;
      if (countMovedAgainstPrev(assignments, prevPlan) + unitPrevMoves + extraSwapMoves > maxMoves) continue;

      const wtAfterOut = byTable.get(wt.id).filter((id) => !swapOutIds.has(id));
      const etAfterOut = byTable.get(eTableId).filter((id) => !unitIds.has(id));

      const canMoveUnit = unit.every((m) => canSitAt(m, wt, wtAfterOut, assignments, ctx).ok);
      if (!canMoveUnit) continue;

      // Temporarily restore unit at eTableId so assign() removes from byTable cleanly, then apply swap
      unit.forEach((m) => {
        assignments[m.id] = eTableId;
        assign(m.id, wt.id);
      });
      const occOk = swapOut.every((o) => {
        const ok = canSitAt(o, eTable, etAfterOut, assignments, ctx).ok;
        if (ok) assign(o.id, eTableId);
        return ok;
      });
      if (occOk) {
        fixed = true;
        break;
      } else {
        unit.forEach((m) => assign(m.id, eTableId));
        swapOut.forEach((o) => assign(o.id, wt.id));
        unit.forEach((m) => {
          delete assignments[m.id];
        });
      }
    }

    if (!fixed) {
      unit.forEach((m) => {
        assignments[m.id] = eTableId;
      });
    }
  }

  // Stage 3b: Bounded Local Search — when replanning (prevPlan != null), ONLY move newly arrived
  // guests or already-displaced guests so settled guests are NEVER moved for minor soft tweaks.
  let currentCost = evaluateCost(assignments, ctx);
  let improved = true;
  let iterations = 0;
  const swapBudgetMs = Math.min(timeBudgetMs, 35);

  const splitFamTables = new Set();
  for (const [, memberIds] of ctx.familyGroups.entries()) {
    if (memberIds.length <= 1) continue;
    const used = new Set(memberIds.map((id) => assignments[id]).filter(Boolean));
    if (used.size > 1) used.forEach((tId) => splitFamTables.add(tId));
  }

  const movableCandidates = ordered.filter((g) => {
    if (lockedSet.has(g.id) || (ctx.helperPeers.get(g.id)?.size || 0) > 0) return false;
    const isSettled = prevPlan && prevPlan[g.id] && assignments[g.id] === prevPlan[g.id];
    if (isSettled) {
      // Allow settled guests to move within budget only if they sit at a table with a split family
      return maxMoves > 0 && splitFamTables.has(assignments[g.id]);
    }
    return (
      g.elder ||
      (g.familyId && (ctx.familyGroups.get(g.familyId)?.length || 1) > 1) ||
      (prevPlan && !prevPlan[g.id])
    );
  });

  while (improved && iterations < 4 && performance.now() - t0 < swapBudgetMs) {
    improved = false;
    iterations++;

    // 1-move pass
    for (const g of movableCandidates) {
      if (performance.now() - t0 >= swapBudgetMs) break;
      const curT = assignments[g.id];
      for (const t of tables) {
        if (t.id === curT) continue;
        if (!canSitAt(g, t, byTable.get(t.id), assignments, ctx).ok) continue;
        assign(g.id, t.id);
        if (countMovedAgainstPrev(assignments, prevPlan) > maxMoves) {
          assign(g.id, curT);
          continue;
        }
        const nextCost = evaluateCost(assignments, ctx);
        if (nextCost + 1e-6 < currentCost) {
          currentCost = nextCost;
          improved = true;
          break;
        } else {
          assign(g.id, curT);
        }
      }
    }

    // Targeted 1-swap pass
    for (let i = 0; i < movableCandidates.length; i++) {
      if (performance.now() - t0 >= swapBudgetMs) break;
      const ga = movableCandidates[i];
      const ta = assignments[ga.id];
      for (let j = 0; j < ordered.length; j++) {
        if (performance.now() - t0 >= swapBudgetMs) break;
        const gb = ordered[j];
        if (ga.id === gb.id || lockedSet.has(gb.id) || (ctx.helperPeers.get(gb.id)?.size || 0) > 0) continue;
        const tb = assignments[gb.id];
        if (ta === tb) continue;

        if (!canSitAt(ga, ctx.tableMap.get(tb), byTable.get(tb), assignments, ctx, gb.id).ok) continue;
        if (!canSitAt(gb, ctx.tableMap.get(ta), byTable.get(ta), assignments, ctx, ga.id).ok) continue;

        assign(ga.id, tb);
        assign(gb.id, ta);
        if (countMovedAgainstPrev(assignments, prevPlan) > maxMoves) {
          assign(ga.id, ta);
          assign(gb.id, tb);
          continue;
        }
        const nextCost = evaluateCost(assignments, ctx);
        if (nextCost + 1e-6 < currentCost) {
          currentCost = nextCost;
          improved = true;
          break;
        } else {
          assign(ga.id, ta);
          assign(gb.id, tb);
        }
      }
    }
  }

  return {
    status: 'OK',
    assignments,
    cost: evaluateCost(assignments, ctx),
    elapsedMs: Math.round((performance.now() - t0) * 100) / 100,
    conflicts: [],
  };
}

function summarizePlan(assignments, guests, tables, rules, prevPlan, eventContext = '') {
  const ctx = buildContext(guests, tables, rules, prevPlan);
  const movedGuests = [];
  const newlySeated = [];

  for (const g of guests) {
    const nextT = assignments[g.id];
    const prevT = prevPlan ? prevPlan[g.id] : null;
    if (!prevT && nextT) {
      newlySeated.push({
        guestId: g.id,
        name: g.name,
        toTableId: nextT,
        toTableLabel: ctx.tableMap.get(nextT)?.label || nextT,
      });
    } else if (prevT && nextT && prevT !== nextT) {
      let reason = eventContext || 'Balanced constraints';
      if (g.wheelchair) reason = 'Needs wheelchair ramp';
      else if ([...(ctx.feuds.get(g.id)?.keys() || [])].some((f) => prevPlan[f] === prevT)) {
        const enemy = [...(ctx.feuds.get(g.id)?.keys() || [])].find((f) => prevPlan[f] === prevT);
        reason = `Feud with ${ctx.guestMap.get(enemy)?.name || enemy}`;
      } else if (ctx.tableMap.get(prevT)?.accessible) {
        reason = 'Freed wheelchair seat';
      } else if (g.elder && !ctx.tableMap.get(prevT)?.warm && ctx.tableMap.get(nextT)?.warm) {
        reason = 'Moved elder to warm table';
      } else if (g.familyId && ctx.familyGroups.get(g.familyId)?.some((id) => assignments[id] === nextT)) {
        reason = 'Made space to group family';
      }
      movedGuests.push({
        guestId: g.id,
        name: g.name,
        fromTableId: prevT,
        fromTableLabel: ctx.tableMap.get(prevT)?.label || prevT,
        toTableId: nextT,
        toTableLabel: ctx.tableMap.get(nextT)?.label || nextT,
        reason,
      });
    }
  }

  let splitFamilies = 0;
  const splitFamilyNames = [];
  for (const [famId, memberIds] of ctx.familyGroups.entries()) {
    if (memberIds.length <= 1) continue;
    const used = new Set(memberIds.map((id) => assignments[id]).filter(Boolean));
    if (used.size > 1) {
      splitFamilies++;
      splitFamilyNames.push(famId);
    }
  }

  let eldersCold = 0;
  let eldersDraught = 0;
  let eldersSpeaker = 0;
  const byTable = new Map(tables.map((t) => [t.id, []]));
  guests.forEach((g) => {
    const tId = assignments[g.id];
    if (tId && byTable.has(tId)) byTable.get(tId).push(g.id);
  });

  let isolatedGuests = 0;
  for (const g of guests) {
    const t = ctx.tableMap.get(assignments[g.id]);
    if (g.elder && t) {
      if (!t.warm) eldersCold++;
      if (t.nearDraught) eldersDraught++;
      if (t.nearSpeaker) eldersSpeaker++;
    }
    const peers = byTable.get(assignments[g.id]) || [];
    if (peers.length > 1) {
      const hasKnown = peers.some(
        (id) =>
          id !== g.id &&
          ((g.familyId && ctx.guestMap.get(id)?.familyId === g.familyId) ||
            ctx.guestMap.get(id)?.side === g.side)
      );
      if (!hasKnown) isolatedGuests++;
    }
  }

  const usedTableIds = new Set(Object.values(assignments).filter(Boolean));
  const emptyTableIds = tables.filter((t) => !usedTableIds.has(t.id)).map((t) => t.id);
  const violations = validateHardRules(assignments, guests, tables, rules);
  const preferencesLost = eldersCold + eldersDraught + eldersSpeaker + isolatedGuests;
  const prevSeatedCount = prevPlan
    ? Object.values(prevPlan).filter(Boolean).length
    : guests.length;
  const keptCount = Math.max(0, prevSeatedCount - movedGuests.length);
  const keptPercent =
    prevSeatedCount > 0 ? Math.round((keptCount / prevSeatedCount) * 1000) / 10 : 100;

  return {
    movedCount: movedGuests.length,
    keptCount,
    keptPercent,
    prevSeatedCount,
    movedGuests,
    newlySeated,
    splitFamilies,
    splitFamilyNames,
    eldersCold,
    eldersDraught,
    eldersSpeaker,
    isolatedGuests,
    preferencesLost,
    activeTablesCount: usedTableIds.size,
    emptyTablesCount: emptyTableIds.length,
    emptyTableIds,
    violations,
    hardValid: violations.length === 0,
  };
}

/**
 * Primary entry point: searches strictly for minimum-move valid plans first (0 -> <=2 -> minimal rescue),
 * verifies every option with validateHardRules(), and reports stayed-put percentage + trade-offs.
 */
export function assignSeats({
  guests,
  tables,
  rules = {},
  prevPlan = null,
  lockedAssignments = {},
  priorityMode = 'balanced',
  eventContext = '',
  timeBudgetMs = 80,
}) {
  const candidates = [];

  const boostWeights =
    priorityMode === 'elder-comfort'
      ? { warm: 480, draught: 480, speaker: 380 }
      : priorityMode === 'family-cohesion'
      ? { family: 320, move: 110 }
      : {};

  for (const profile of MOVE_BUDGET_PROFILES) {
    // Run 'onlyIfNeeded' profile if no valid solution yet OR if comfort/split issues remain when replanning
    const hasColdElder = candidates.some(
      (c) => c.summary && (c.summary.eldersCold > 0 || c.summary.eldersDraught > 0 || c.summary.eldersSpeaker > 0)
    );
    if (
      profile.onlyIfNeeded &&
      candidates.some((c) => c.status !== 'INFEASIBLE' && c.assignments) &&
      !(priorityMode === 'elder-comfort' || hasColdElder)
    ) {
      continue;
    }

    const res = runSingleSolve(
      guests,
      tables,
      rules,
      prevPlan,
      { ...profile.weights, ...boostWeights },
      {
        timeBudgetMs,
        maxMoves: prevPlan ? profile.maxMoves : Infinity,
        lockedAssignments,
      }
    );

    if (res.status === 'OK') {
      const summary = summarizePlan(res.assignments, guests, tables, rules, prevPlan, eventContext);
      if (!summary.hardValid) continue;
      candidates.push({
        id: profile.id,
        profileLabel: profile.label,
        maxMoves: profile.maxMoves,
        assignments: res.assignments,
        cost: res.cost,
        elapsedMs: res.elapsedMs,
        summary,
      });
    } else if (candidates.length === 0) {
      candidates.push({ ...res, id: profile.id });
    }
  }

  // If elder-comfort is selected or exposed elders still exist, also evaluate an elder-rescue pass
  const stillExposedElders = candidates.some(
    (c) => c.summary && (c.summary.eldersCold > 0 || c.summary.eldersDraught > 0 || c.summary.eldersSpeaker > 0)
  );
  if (prevPlan && (priorityMode === 'elder-comfort' || stillExposedElders)) {
    const comfortRes = runSingleSolve(
      guests,
      tables,
      rules,
      prevPlan,
      { warm: 480, wantsWarm: 40, draught: 480, speaker: 380, family: 140, alone: 120, move: 160, ...boostWeights },
      { timeBudgetMs, maxMoves: Math.max(10, guests.filter((g) => g.elder).length * 2), lockedAssignments }
    );
    if (comfortRes.status === 'OK') {
      const summary = summarizePlan(comfortRes.assignments, guests, tables, rules, prevPlan, eventContext);
      if (summary.hardValid) {
        candidates.push({
          id: 'budget-comfort',
          profileLabel: `Protect elders (${summary.movedCount} moved)`,
          maxMoves: Infinity,
          assignments: comfortRes.assignments,
          cost: comfortRes.cost,
          elapsedMs: comfortRes.elapsedMs,
          summary,
        });
      }
    }
  }

  // Last-resort unconstrained rescue ONLY if finite move budgets (0, 2, 6) all hit a tangled helper/feud knot
  const hasValid = candidates.some((c) => c.status !== 'INFEASIBLE' && c.assignments);
  if (!hasValid) {
    const rescue = runSingleSolve(
      guests,
      tables,
      rules,
      prevPlan,
      { warm: 250, wantsWarm: 40, draught: 220, speaker: 200, family: 140, alone: 140, move: 600 },
      { timeBudgetMs, maxMoves: Infinity, lockedAssignments }
    );
    if (rescue.status === 'OK') {
      const summary = summarizePlan(rescue.assignments, guests, tables, rules, prevPlan, eventContext);
      if (summary.hardValid) {
        candidates.push({
          id: 'budget-rescue',
          profileLabel: `Minimum-move resolution (${summary.movedCount} moved)`,
          maxMoves: Infinity,
          assignments: rescue.assignments,
          cost: rescue.cost,
          elapsedMs: rescue.elapsedMs,
          summary,
        });
      }
    }
  }

  const valid = candidates.filter((c) => c.status !== 'INFEASIBLE' && c.assignments);
  if (valid.length === 0) {
    return {
      status: 'INFEASIBLE',
      conflicts: candidates[0]?.conflicts || [{ code: 'UNKNOWN', message: 'No valid seating plan found.' }],
      options: [],
    };
  }

  // Sort strictly by fewest moves first, then fewest split families, then fewest lost preferences
  valid.sort(
    (a, b) =>
      a.summary.movedCount - b.summary.movedCount ||
      a.summary.splitFamilies - b.summary.splitFamilies ||
      a.summary.preferencesLost - b.summary.preferencesLost
  );

  // Deduplicate identical assignments and discard higher-move options unless they strictly reduce splitFamilies/prefsLost
  const unique = [];
  const seen = new Set();
  for (const opt of valid) {
    const sig = guests.map((g) => `${g.id}:${opt.assignments[g.id]}`).join('|');
    if (seen.has(sig)) continue;
    seen.add(sig);

    const prevBest = unique[unique.length - 1];
    if (
      prevBest &&
      opt.summary.movedCount > prevBest.summary.movedCount &&
      opt.summary.splitFamilies >= prevBest.summary.splitFamilies &&
      opt.summary.preferencesLost >= prevBest.summary.preferencesLost
    ) {
      continue;
    }

    unique.push({
      ...opt,
      headline: `${opt.summary.keptPercent}% stayed put (${opt.summary.movedCount} moved) · Families split: ${opt.summary.splitFamilies} · Prefs lost: ${opt.summary.preferencesLost}`,
    });
  }

  // Always default to minimum guests moved unless family-cohesion or elder-comfort explicitly prioritizes those goals
  let recommended = unique[0];
  if (priorityMode === 'family-cohesion') {
    const lowMoveTogether = unique.find((o) => o.summary.splitFamilies === 0 && o.summary.movedCount <= 2);
    if (lowMoveTogether) recommended = lowMoveTogether;
  } else if (priorityMode === 'elder-comfort') {
    const sortedForElders = [...unique].sort(
      (a, b) =>
        a.summary.eldersCold +
          a.summary.eldersDraught +
          a.summary.eldersSpeaker -
          (b.summary.eldersCold + b.summary.eldersDraught + b.summary.eldersSpeaker) ||
        a.summary.movedCount - b.summary.movedCount
    );
    if (sortedForElders[0]) recommended = sortedForElders[0];
  }

  return {
    status: 'OK',
    conflicts: [],
    options: unique,
    recommended,
  };
}
