import test from 'node:test';
import assert from 'node:assert/strict';
import { assignSeats, validateHardRules } from './assignSeats.js';
import { createMiniDemoPreset, createShaadi400Preset } from './presets.js';
import { HallNavigator } from '../../src/scene/pathfinding.js';
import { IncidentQueue, BEAT_DURATIONS } from '../../src/simulation/incidentQueue.js';

test('3-table Demo Case: late family of 3 produces Option 1 (0 moves, split) and Option 2 (1 move, together)', () => {
  const demo = createMiniDemoPreset();
  assert.equal(validateHardRules(demo.initialAssignments, demo.guests, demo.tables, demo.rules).length, 0);

  const nextGuests = [...demo.guests, ...demo.lateFamily];
  const res = assignSeats({
    guests: nextGuests,
    tables: demo.tables,
    rules: demo.rules,
    prevPlan: demo.initialAssignments,
    eventContext: 'Late family of 3 arrived',
  });

  assert.equal(res.status, 'OK');
  assert.ok(res.options.length >= 2);
  const opt0 = res.options.find((o) => o.summary.movedCount === 0);
  const optTogether = res.options.find((o) => o.summary.splitFamilies === 0 && o.summary.movedCount >= 1);

  assert.ok(opt0);
  assert.equal(opt0.summary.splitFamilies, 1);
  assert.equal(opt0.summary.keptPercent, 100);

  assert.ok(optTogether);
  assert.equal(optTogether.summary.movedCount, 1);
  assert.equal(optTogether.summary.splitFamilies, 0);
});

test('Helper must-hold and duplicate-assignment guards in validateHardRules', () => {
  const demo = createMiniDemoPreset();
  const broken = { ...demo.initialAssignments, anu: 'TC' };
  const violations = validateHardRules(broken, demo.guests, demo.tables, demo.rules);
  assert.ok(violations.some((v) => v.code === 'HELPER_SEPARATED'));

  const dupGuests = [...demo.guests, demo.guests[0]];
  const dupViolations = validateHardRules(demo.initialAssignments, dupGuests, demo.tables, demo.rules);
  assert.ok(dupViolations.some((v) => v.code === 'DUPLICATE_GUEST'));
});

test('All 50 tables fit inside expanded 60.5x99 GLB bounds (<=8 seats each) with >=5.3m gaps, keep empty reserve tables, and replan minimally', () => {
  const shaadi = createShaadi400Preset();
  assert.equal(shaadi.tables.length, 50);
  assert.equal(shaadi.hall.width, 60.5);
  assert.equal(shaadi.hall.depth, 99);

  for (const t of shaadi.tables) {
    assert.equal(t.capacity, 8);
    assert.ok(Math.abs(t.x) <= 26.5, `Table ${t.id} x=${t.x} exceeds GLB wall margin`);
    assert.ok(t.z >= -44.5 && t.z <= 47.0, `Table ${t.id} z=${t.z} overlaps stage/wall bounds`);
  }

  for (let i = 0; i < shaadi.tables.length; i++) {
    for (let j = i + 1; j < shaadi.tables.length; j++) {
      const a = shaadi.tables[i];
      const b = shaadi.tables[j];
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      assert.ok(d >= 5.3, `Tables ${a.id} and ${b.id} too clustered (${d.toFixed(2)}m apart)`);
    }
  }

  let currentGuests = [...shaadi.guests];
  let res = assignSeats({ guests: currentGuests, tables: shaadi.tables, rules: shaadi.rules });
  assert.equal(res.status, 'OK');
  assert.ok(res.recommended.summary.emptyTablesCount > 0);
  let plan = res.recommended.assignments;

  const lockedAssignments = {};
  currentGuests.slice(0, 10).forEach((g) => {
    lockedAssignments[g.id] = plan[g.id];
  });

  for (const party of shaadi.arrivalParties) {
    currentGuests = [...currentGuests, ...party.guests];
    res = assignSeats({
      guests: currentGuests,
      tables: shaadi.tables,
      rules: shaadi.rules,
      prevPlan: plan,
      lockedAssignments,
    });
    assert.equal(res.status, 'OK');
    assert.ok(res.recommended.summary.keptPercent >= 98);
    plan = res.recommended.assignments;
  }

  for (const [gId, tId] of Object.entries(lockedAssignments)) {
    assert.equal(plan[gId], tId);
  }
});

test('HallNavigator A* routes around tables and walls without intersections', () => {
  const shaadi = createShaadi400Preset();
  const nav = new HallNavigator(shaadi.hall, shaadi.tables);
  const tTarget = shaadi.tables.find((tb) => !tb.builtInGlb);
  const path = nav.findPath({ x: 0, z: 41.25 }, { x: tTarget.x, z: tTarget.z + (tTarget.seatRadius || 1.26) }, true);

  assert.ok(path.length >= 2);
  for (let i = 0; i < path.length - 1; i++) {
    const p1 = path[i];
    const p2 = path[i + 1];
    const samples = 10;
    for (let s = 0; s <= samples; s++) {
      const u = s / samples;
      const x = p1.x + (p2.x - p1.x) * u;
      const z = p1.z + (p2.z - p1.z) * u;
      assert.ok(Math.abs(x) <= shaadi.hall.width / 2 - 0.3, `Path stepped outside wall at x=${x}`);
      if (i < path.length - 2 || u < 0.85) {
        for (const t of shaadi.tables) {
          assert.ok(Math.hypot(x - t.x, z - t.z) >= 1.0, `Path clipped through table ${t.id}`);
        }
      }
    }
  }
});

test('IncidentQueue prioritizes urgent events, steps through all 4 beats, supports Pause/2x, and interrupts safely', () => {
  const q = new IncidentQueue();
  q.enqueue({ priority: 2, type: 'arrival', title: 'Routine Arrival', movedCount: 1, arrivedCount: 3 });
  q.enqueue({ priority: 1, type: 'feud', title: 'Urgent Feud', movedCount: 2, arrivedCount: 0 });

  const first = q.startNext((item) => ({ status: 'OK', movedCount: item.movedCount }));
  assert.equal(first.title, 'Urgent Feud');
  assert.equal(q.getSnapshot().beat, 1);

  // Pause blocks advancement
  q.setPaused(true);
  q.tick(5000);
  assert.equal(q.getSnapshot().beat, 1);

  // Resume & advance at 2x speed through Beats 1 -> 2 -> 4 (skips Beat 3 because arrivedCount === 0)
  q.setPaused(false);
  q.setSpeed(2);
  q.tick(BEAT_DURATIONS[1] / 2 + 10);
  assert.equal(q.getSnapshot().beat, 2);

  q.tick(BEAT_DURATIONS[2] / 2 + 10);
  assert.equal(q.getSnapshot().beat, 4);

  // Safe interruption preserves pending arrival
  const interrupted = q.interruptActive('User reset');
  assert.equal(interrupted.status, 'INTERRUPTED');
  assert.equal(q.getSnapshot().pendingCount, 1);
  assert.equal(q.getSnapshot().history.length, 1);
});

test('Infeasibility conflict message stays concise and names rules', () => {
  const shaadi = createShaadi400Preset();
  const modified = shaadi.guests.map((g, i) => (i < 55 ? { ...g, wheelchair: true } : g));

  const res = assignSeats({
    guests: modified,
    tables: shaadi.tables,
    rules: shaadi.rules,
  });
  assert.equal(res.status, 'INFEASIBLE');
  assert.ok(res.conflicts.length > 0);
  assert.match(res.conflicts[0].message, /\+51 more/i);
});

test('Open Winter Draught relocates helper-paired grandparents away from draughty tables in elder-comfort mode', () => {
  const shaadi = createShaadi400Preset();
  const initial = assignSeats({ guests: shaadi.guests, tables: shaadi.tables, rules: shaadi.rules });
  assert.equal(initial.recommended.summary.eldersCold, 0);
  assert.equal(initial.recommended.summary.eldersDraught, 0);

  const elderTables = new Set(shaadi.guests.filter((g) => g.elder).map((g) => initial.recommended.assignments[g.id]));
  const target = shaadi.tables.find((t) => t.warm && elderTables.has(t.id));
  const tablesDraught = shaadi.tables.map((t) =>
    t.id === target.id ? { ...t, warm: false, nearDraught: true } : t
  );

  const res = assignSeats({
    guests: shaadi.guests,
    tables: tablesDraught,
    rules: shaadi.rules,
    prevPlan: initial.recommended.assignments,
    priorityMode: 'elder-comfort',
  });
  assert.equal(res.status, 'OK');
  assert.equal(res.recommended.summary.hardValid, true);
  assert.equal(res.recommended.summary.eldersCold, 0);
  assert.equal(res.recommended.summary.eldersDraught, 0);
});

test('Multi-helper group (1 elder + 2 helpers) seats all 3 at the same table', () => {
  const tables = [
    { id: 'T1', label: 'T1', capacity: 2, x: 0, z: 0, accessible: true, warm: true },
    { id: 'T2', label: 'T2', capacity: 4, x: 6, z: 0, accessible: true, warm: true },
  ];
  const guests = [
    { id: 'e1', name: 'Elder', side: 'bride', elder: true, wantsWarm: true, wheelchair: false },
    { id: 'h1', name: 'Helper 1', side: 'bride', elder: false, wantsWarm: true, helperForId: 'e1' },
    { id: 'h2', name: 'Helper 2', side: 'bride', elder: false, wantsWarm: true, helperForId: 'e1' },
  ];
  const res = assignSeats({ guests, tables, rules: {} });
  assert.equal(res.status, 'OK');
  assert.equal(res.recommended.assignments.e1, 'T2');
  assert.equal(res.recommended.assignments.h1, 'T2');
  assert.equal(res.recommended.assignments.h2, 'T2');
});
