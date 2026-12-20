import React, { useEffect, useMemo, useRef, useState } from 'react';
import { assignSeats, validateHardRules } from '../shared/solver/assignSeats.js';
import { createMiniDemoPreset, createShaadi400Preset } from '../shared/solver/presets.js';
import { WeddingHall3D } from './scene/WeddingHall3D.js';
import { IncidentQueue } from './simulation/incidentQueue.js';
import Hall2D from './components/Hall2D.jsx';
import HudBar from './components/HudBar.jsx';
import ChangeSheet from './components/ChangeSheet.jsx';
import DecisionChatbot from './components/DecisionChatbot.jsx';
import { hasAwsEndpoint, runAwsReplanWorkflow } from './api/awsClient.js';
import {
  downloadFloorplanPNG,
  downloadGuestMealCSV,
  openFindYourSeatPoster,
} from './utils/exportPlan.js';

const STORAGE_KEY = 'shaadi_seating_recovery_v3';

function buildPresetState(mode) {
  const s = mode === 'mini' ? createMiniDemoPreset() : createShaadi400Preset();
  const assignments = s.initialAssignments
    ? s.initialAssignments
    : assignSeats({ guests: s.guests, tables: s.tables, rules: s.rules }).recommended.assignments;
  return {
    planId: s.planId,
    hall: s.hall,
    tables: s.tables,
    guests: s.guests,
    arrivalParties: s.arrivalParties || [],
    lateFamily: s.lateFamily,
    divorcedParentsGuests: s.divorcedParentsGuests || [],
    rules: s.rules,
    assignments,
    lateFamilyAdded: false,
    divorcedParentsAdded: false,
  };
}

function loadRecoveredState(mode) {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      parsed.mode === mode &&
      parsed.state?.tables &&
      parsed.state?.guests &&
      (mode !== 'shaadi400' || parsed.state?.hall?.width === 60.5)
    ) {
      return parsed;
    }
  } catch {
    // Ignore corrupt localStorage
  }
  return null;
}

export default function App() {
  const [mode, setMode] = useState('shaadi400');
  const [state, setState] = useState(() => {
    const rec = loadRecoveredState('shaadi400');
    return rec ? rec.state : buildPresetState('shaadi400');
  });
  const [lockedIds, setLockedIds] = useState(() => loadRecoveredState('shaadi400')?.lockedIds || []);
  const [history, setHistory] = useState([]);
  const [autoSimulating, setAutoSimulating] = useState(false);

  const [priorityMode, setPriorityMode] = useState('balanced');
  const [viewMode, setViewMode] = useState('3d');
  const [cameraMode, setCameraMode] = useState('orbit');
  const [zoom2D, setZoom2D] = useState(1);
  const [searchQuery, setSearchQuery] = useState('');
  const [chatOpen, setChatOpen] = useState(false);

  // Simulation controls & queue state
  const queueRef = useRef(new IncidentQueue());
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [queueSnap, setQueueSnap] = useState(() => queueRef.current.getSnapshot());
  const [fps, setFps] = useState(60);
  const [modelStatus, setModelStatus] = useState(null);

  const [solverResult, setSolverResult] = useState(null);
  const [selectedOptionId, setSelectedOptionId] = useState(null);
  const [preChangeAssignments, setPreChangeAssignments] = useState(null);
  const [movedIds, setMovedIds] = useState([]);
  const [movedDetails, setMovedDetails] = useState([]);
  const [decisionPinned, setDecisionPinned] = useState(false);

  const [selectedGuest, setSelectedGuest] = useState(null);
  const [selectedTable, setSelectedTable] = useState(null);
  const [areaSummary, setAreaSummary] = useState(null);
  const [panelOpen, setPanelOpen] = useState(() => window.innerWidth > 900);

  const [awsSaving, setAwsSaving] = useState(false);
  const [awsMessage, setAwsMessage] = useState('');

  const stageRef = useRef(null);
  const hall3dRef = useRef(null);
  const stateRef = useRef(state);
  const lockedRef = useRef(lockedIds);
  const priorityRef = useRef(priorityMode);

  stateRef.current = state;
  lockedRef.current = lockedIds;
  priorityRef.current = priorityMode;

  // Save latest valid seating arrangement for crash/reload recovery
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ mode, state, lockedIds }));
    } catch {
      // Ignore quota errors
    }
  }, [mode, state, lockedIds]);

  const inspectAreaAt = ({ x, z, table }) => {
    const cur = stateRef.current;
    const radius = table ? 3.8 : 4.6;
    const nearbyTables = cur.tables.filter((t) => Math.hypot(t.x - x, t.z - z) <= radius);
    const areaTables = nearbyTables.length > 0 ? nearbyTables : table ? [table] : [];
    const tableIds = new Set(areaTables.map((t) => t.id));
    const areaGuests = cur.guests.filter((g) => tableIds.has(cur.assignments[g.id]));

    const elders = areaGuests.filter((g) => g.elder);
    const wheelchairs = areaGuests.filter((g) => g.wheelchair);
    const helpers = areaGuests.filter((g) => g.helperForId);
    const families = new Set(areaGuests.map((g) => g.familyId).filter(Boolean));

    const sides = { bride: 0, groom: 0, friends: 0, late: 0 };
    areaGuests.forEach((g) => {
      sides[g.side] = (sides[g.side] || 0) + 1;
    });

    const zones = new Set();
    areaTables.forEach((t) => {
      if (t.warm) zones.add('Warm Heater');
      if (t.accessible) zones.add('Wheelchair Ramp');
      if (t.nearDraught) zones.add('Winter Draught');
      if (t.nearSpeaker) zones.add('Near Speaker');
    });

    const totalCap = areaTables.reduce((s, t) => s + t.capacity, 0);
    setAreaSummary({
      title: table
        ? `Zoomed: ${table.label} & nearby (${areaTables.length} tables)`
        : z < -10
        ? 'Mandap Ceremony Zone'
        : z > 11
        ? 'Porch & Entrance Area'
        : `Banquet Area (${areaTables.length} tables)`,
      seated: areaGuests.length,
      capacity: totalCap,
      eldersCount: elders.length,
      elderNames: elders.slice(0, 3).map((g) => g.name),
      wheelchairCount: wheelchairs.length,
      helperCount: helpers.length,
      familyCount: families.size,
      sides,
      zones: [...zones],
      sampleGuests: areaGuests.slice(0, 6).map((g) => g.name),
    });
  };

  useEffect(() => {
    if (viewMode !== '3d' || !stageRef.current) return;

    const hall3d = new WeddingHall3D(stageRef.current, {
      onSelectGuest: (g) => {
        setSelectedGuest(g);
        setSelectedTable(null);
      },
      onSelectTable: (t) => {
        setSelectedTable(t);
        setSelectedGuest(null);
      },
      onInspectArea: inspectAreaAt,
      onWebGLError: () => setViewMode('2d'),
      onModelStatus: setModelStatus,
      onPerfSample: setFps,
    });

    hall3dRef.current = hall3d;
    hall3d.setPaused(paused);
    hall3d.setSpeed(speed);
    hall3d.loadHall({
      hall: state.hall,
      tables: state.tables,
      guests: state.guests,
      rules: state.rules,
      assignments: state.assignments,
      lockedIds,
    });

    return () => {
      hall3d.dispose();
      hall3dRef.current = null;
    };
  }, [viewMode, mode]);

  useEffect(() => {
    hall3dRef.current?.setPaused(paused);
    queueRef.current.setPaused(paused);
    setQueueSnap(queueRef.current.getSnapshot());
  }, [paused]);

  useEffect(() => {
    hall3dRef.current?.setSpeed(speed);
    queueRef.current.setSpeed(speed);
    setQueueSnap(queueRef.current.getSnapshot());
  }, [speed]);

  const buildLockedMap = (ids, assignments) => {
    const map = {};
    ids.forEach((id) => {
      if (assignments[id]) map[id] = assignments[id];
    });
    return map;
  };

  /**
   * Executes one queued incident: runs solver, sets up 4-beat choreography, and records Decision Card.
   */
  const executeIncident = (incident) => {
    const cur = stateRef.current;
    const nextGuests = incident.computeGuests ? incident.computeGuests(cur) : cur.guests;
    const nextTables = incident.computeTables ? incident.computeTables(cur) : cur.tables;
    const nextRules = incident.computeRules ? incident.computeRules(cur) : cur.rules;
    const nextParties = incident.computeParties ? incident.computeParties(cur) : cur.arrivalParties;
    const nextPriority = incident.priorityOverride || priorityRef.current;

    const basePlan = cur.assignments;
    const prevIds = new Set(cur.guests.map((g) => g.id));
    const newIds = nextGuests.filter((g) => !prevIds.has(g.id)).map((g) => g.id);

    const res = assignSeats({
      guests: nextGuests,
      tables: nextTables,
      rules: nextRules,
      prevPlan: basePlan,
      lockedAssignments: buildLockedMap(lockedRef.current, basePlan),
      priorityMode: nextPriority,
      eventContext: incident.title,
    });

    setSolverResult(res);

    if (res.status === 'INFEASIBLE') {
      setAutoSimulating(false);
      return {
        status: 'INFEASIBLE',
        movedCount: 0,
        arrivedCount: 0,
        decision: 'No valid seating exists — showing conflicting rules.',
        impact: `${res.conflicts.length} rule conflict(s)`,
      };
    }

    setHistory((h) => [
      ...h.slice(-12),
      { state: cur, solverResult, selectedOptionId, movedIds, movedDetails },
    ]);

    const chosen = res.recommended;
    const moved = chosen.summary.movedGuests.map((m) => m.guestId);
    const arrivalHighlights = chosen.summary.newlySeated.map((ns) => ({
      fromTableId: null,
      toTableId: ns.toTableId,
    }));
    const allDetails = [...chosen.summary.movedGuests, ...arrivalHighlights];

    setPreChangeAssignments(basePlan);
    setSelectedOptionId(chosen.id);
    setMovedIds(moved);
    setMovedDetails(allDetails);

    const nextState = {
      ...cur,
      tables: nextTables,
      guests: nextGuests,
      arrivalParties: nextParties,
      rules: nextRules,
      assignments: chosen.assignments,
      lateFamilyAdded: incident.markLateFamily ? true : cur.lateFamilyAdded,
      divorcedParentsAdded: incident.markDivorced ? true : cur.divorcedParentsAdded,
    };
    stateRef.current = nextState;
    setState(nextState);

    hall3dRef.current?.beginIncidentChoreography({
      nextAssignments: chosen.assignments,
      movedDetails: allDetails,
      newIds,
      conflictGuestIds: incident.conflictGuestIds || [],
      rules: nextRules,
      guests: nextGuests,
      tables: nextTables,
      lockedIds: lockedRef.current,
      instant: Boolean(incident.instant),
    });

    const arrivedLabels = newIds.map((id) => nextGuests.find((g) => g.id === id)?.name).filter(Boolean);
    const moveText =
      chosen.summary.movedCount > 0
        ? `Moved ${chosen.summary.movedGuests
            .slice(0, 2)
            .map((m) => `${m.name} (${m.fromTableLabel} → ${m.toTableLabel})`)
            .join(', ')}${chosen.summary.movedCount > 2 ? ` +${chosen.summary.movedCount - 2} more` : ''}`
        : 'All seated guests kept their seats';

    return {
      status: 'OK',
      movedCount: chosen.summary.movedCount,
      arrivedCount: newIds.length,
      members:
        incident.membersLabel ||
        (arrivedLabels.length > 0 ? arrivedLabels.slice(0, 6).join(', ') : incident.title),
      decision: moveText,
      impact: `${chosen.summary.keptPercent}% stayed put (${chosen.summary.movedCount} moved) · ${chosen.summary.splitFamilies} split`,
      tablemates: (() => {
        const involved = [
          ...chosen.summary.movedGuests.map((m) => ({ gId: m.guestId, tId: m.toTableId, tLabel: m.toTableLabel })),
          ...chosen.summary.newlySeated.map((n) => ({ gId: n.guestId, tId: n.toTableId, tLabel: n.toTableLabel })),
        ];
        const byDest = new Map();
        for (const item of involved) {
          if (!item.tId) continue;
          if (!byDest.has(item.tId)) byDest.set(item.tId, { label: item.tLabel, actorIds: new Set() });
          byDest.get(item.tId).actorIds.add(item.gId);
        }
        const entries = [];
        for (const [tId, info] of byDest.entries()) {
          const actors = nextGuests.filter((g) => info.actorIds.has(g.id)).map((g) => g.name);
          const others = nextGuests
            .filter((g) => !info.actorIds.has(g.id) && chosen.assignments[g.id] === tId)
            .map((g) => g.name);
          entries.push({ tableId: tId, tableLabel: info.label, actors, others });
        }
        return entries.slice(0, 4);
      })(),
    };
  };

  const enqueueIncident = (incident) => {
    const q = queueRef.current;

    // Safe interruption: if an urgent priority-1 incident arrives while a routine arrival is mid-beat,
    // safely interrupt without teleporting guests and start the urgent one!
    if (incident.priority === 1 && q.active && q.active.priority > 1) {
      q.interruptActive('Preempted by urgent wedding incident');
    }

    q.enqueue(incident);
    if (!q.active) {
      const started = q.startNext((item) => {
        const out = executeIncident(item);
        item.movedCount = out.movedCount;
        item.arrivedCount = out.arrivedCount;
        item.members = out.members;
        item.decision = out.decision;
        item.impact = out.impact;
        item.tablemates = out.tablemates || [];
        return out;
      });
      if (started?.resolved?.status === 'INFEASIBLE') {
        q.interruptActive('Conflict detected');
      }
    }
    setQueueSnap(q.getSnapshot());
  };

  // Drive the 4-beat queue clock cleanly
  useEffect(() => {
    const timer = setInterval(() => {
      const q = queueRef.current;
      if (!q.active || q.paused) return;
      q.tick(50, {
        onComplete: () => {
          if (!q.active && q.queue.length > 0) {
            const started = q.startNext((item) => {
              const out = executeIncident(item);
              item.movedCount = out.movedCount;
              item.arrivedCount = out.arrivedCount;
              item.members = out.members;
              item.decision = out.decision;
              item.impact = out.impact;
              item.tablemates = out.tablemates || [];
              return out;
            });
            if (started?.resolved?.status === 'INFEASIBLE') {
              q.interruptActive('Conflict detected');
            }
          }
          setQueueSnap(q.getSnapshot());
        },
      });
      setQueueSnap(q.getSnapshot());
    }, 50);
    return () => clearInterval(timer);
  }, []);

  const remainingCount = useMemo(
    () => state.arrivalParties.reduce((sum, p) => sum + p.guests.length, 0),
    [state.arrivalParties]
  );

  const stats = useMemo(() => {
    const capacity = state.tables.reduce((s, t) => s + t.capacity, 0);
    const seated = state.guests.filter((g) => state.assignments[g.id]).length;
    const violations = validateHardRules(state.assignments, state.guests, state.tables, state.rules);
    const tableMap = new Map(state.tables.map((t) => [t.id, t]));
    const elders = state.guests.filter((g) => g.elder);
    const eldersAtRisk = elders.filter((g) => {
      const t = tableMap.get(state.assignments[g.id]);
      return !t || !t.warm || t.nearDraught || t.nearSpeaker;
    }).length;
    const activeTables = new Set(Object.values(state.assignments).filter(Boolean)).size;
    const activeOpt = solverResult?.options?.find((o) => o.id === selectedOptionId) || solverResult?.recommended;
    const keptPercent = activeOpt?.summary?.keptPercent ?? 100;

    return {
      seated,
      capacity,
      activeTables,
      totalTables: state.tables.length,
      eldersTotal: elders.length,
      eldersAtRisk,
      wheelchairCount: state.guests.filter((g) => g.wheelchair).length,
      keptPercent,
      conflicts: solverResult?.status === 'INFEASIBLE' ? solverResult.conflicts.length : violations.length,
    };
  }, [state, solverResult, selectedOptionId]);

  const switchMode = (nextMode) => {
    setAutoSimulating(false);
    queueRef.current.reset();
    setQueueSnap(queueRef.current.getSnapshot());
    const fresh = buildPresetState(nextMode);
    stateRef.current = fresh;
    setMode(nextMode);
    setState(fresh);
    setHistory([]);
    setLockedIds([]);
    setSolverResult(null);
    setSelectedOptionId(null);
    setPreChangeAssignments(null);
    setMovedIds([]);
    setMovedDetails([]);
    setDecisionPinned(false);
    setSelectedGuest(null);
    setSelectedTable(null);
    setAreaSummary(null);
    setCameraMode('orbit');
    setAwsMessage('');

    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }

    hall3dRef.current?.loadHall({
      hall: fresh.hall,
      tables: fresh.tables,
      guests: fresh.guests,
      rules: fresh.rules,
      assignments: fresh.assignments,
      lockedIds: [],
    });
  };

  const handleUndo = () => {
    if (history.length === 0) return;
    setAutoSimulating(false);
    queueRef.current.interruptActive('Undone by organiser');
    setQueueSnap(queueRef.current.getSnapshot());

    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    stateRef.current = prev.state;
    setState(prev.state);
    setSolverResult(prev.solverResult);
    setSelectedOptionId(prev.selectedOptionId);
    setMovedIds(prev.movedIds);
    setMovedDetails(prev.movedDetails || []);

    hall3dRef.current?.beginIncidentChoreography({
      nextAssignments: prev.state.assignments,
      movedDetails: [],
      newIds: [],
      rules: prev.state.rules,
      guests: prev.state.guests,
      tables: prev.state.tables,
      lockedIds,
      instant: true,
    });
    hall3dRef.current?.clearSpotlight();
  };

  const handleToggleLockGuest = (guestId) => {
    setLockedIds((prev) => {
      const next = prev.includes(guestId) ? prev.filter((id) => id !== guestId) : [...prev, guestId];
      hall3dRef.current?.setLockedGuests(next);
      return next;
    });
  };

  const handleChangePriority = (nextP) => {
    setPriorityMode(nextP);
    if (nextP !== 'balanced') {
      enqueueIncident({
        priority: 2,
        type: 'priority',
        title: `Priority: ${nextP}`,
        priorityOverride: nextP,
      });
    }
  };

  const handleSimulateNextParty = () => {
    if (state.arrivalParties.length === 0) {
      setAutoSimulating(false);
      return;
    }
    const party = state.arrivalParties[0];
    enqueueIncident({
      priority: 2,
      type: 'arrival',
      title: `${party.label} arrived`,
      membersLabel: party.guests.map((g) => g.name).join(', '),
      computeGuests: (cur) => {
        const p = cur.arrivalParties[0];
        return p ? [...cur.guests, ...p.guests] : cur.guests;
      },
      computeParties: (cur) => cur.arrivalParties.slice(1),
    });
  };

  const handleSeatAllRemaining = () => {
    if (state.arrivalParties.length === 0) return;
    setAutoSimulating(false);
    queueRef.current.interruptActive('Seat remaining instant');
    enqueueIncident({
      priority: 2,
      type: 'bulk-arrival',
      title: `Seated remaining ${remainingCount} guests`,
      instant: true,
      computeGuests: (cur) => [...cur.guests, ...cur.arrivalParties.flatMap((p) => p.guests)],
      computeParties: () => [],
    });
  };

  useEffect(() => {
    if (!autoSimulating) return;
    if (state.arrivalParties.length === 0) {
      setAutoSimulating(false);
      return;
    }
    if (queueSnap.active || queueSnap.pendingCount > 0) return;
    const timer = setTimeout(() => {
      handleSimulateNextParty();
    }, 600);
    return () => clearTimeout(timer);
  }, [autoSimulating, state.arrivalParties.length, queueSnap.active, queueSnap.pendingCount]);

  const handleSelectTradeOff = (optionId) => {
    const chosen = solverResult?.options?.find((o) => o.id === optionId);
    if (!chosen) return;
    setSelectedOptionId(optionId);
    const moved = chosen.summary.movedGuests.map((m) => m.guestId);
    const newIds = chosen.summary.newlySeated.map((n) => n.guestId);
    const allDetails = [
      ...chosen.summary.movedGuests,
      ...chosen.summary.newlySeated.map((ns) => ({ fromTableId: null, toTableId: ns.toTableId })),
    ];
    setMovedIds(moved);
    setMovedDetails(allDetails);
    setState((prev) => ({ ...prev, assignments: chosen.assignments }));
    hall3dRef.current?.beginIncidentChoreography({
      nextAssignments: chosen.assignments,
      movedDetails: allDetails,
      newIds,
      rules: state.rules,
      guests: state.guests,
      lockedIds,
    });
  };

  const handleAddLateFamily = () => {
    if (state.lateFamilyAdded) return;
    enqueueIncident({
      priority: 2,
      type: 'late-family',
      title: `Late Family RSVP (${state.lateFamily.length} members)`,
      membersLabel: state.lateFamily.map((g) => g.name).join(', '),
      markLateFamily: true,
      computeGuests: (cur) => [...cur.guests, ...cur.lateFamily],
    });
  };

  const handleAddDivorcedParents = () => {
    if (state.divorcedParentsAdded) return;
    const dp = state.divorcedParentsGuests.length
      ? state.divorcedParentsGuests
      : [
          { id: 'DP_MOM', name: 'Bride Mom', side: 'bride', familyId: 'FAM_BRIDE_MOM', elder: false, wantsWarm: true, wheelchair: false, woman: true },
          { id: 'DP_DAD', name: 'Bride Dad', side: 'bride', familyId: 'FAM_BRIDE_DAD', elder: false, wantsWarm: true, wheelchair: false, woman: false },
        ];
    const extraFeuds = [['DP_MOM', 'DP_DAD']];
    if (dp.length >= 4) extraFeuds.push(['DP_MOM', 'DP_DAD_SP'], ['DP_MOM_SP', 'DP_DAD']);

    enqueueIncident({
      priority: 1,
      type: 'divorced-parents',
      title: 'Divorced Parents Head Tables',
      membersLabel: dp.map((g) => g.name).join(', '),
      conflictGuestIds: ['DP_MOM', 'DP_DAD'],
      markDivorced: true,
      computeGuests: (cur) => [...cur.guests, ...dp],
      computeRules: (cur) => ({ ...cur.rules, feuds: [...cur.rules.feuds, ...extraFeuds] }),
    });
  };

  const handleTwoUnclesFeud = () => {
    const assistedIds = new Set(state.guests.map((g) => g.helperForId).filter(Boolean));
    const byTable = new Map();
    for (const g of state.guests) {
      if (g.elder || g.wheelchair || g.helperForId || assistedIds.has(g.id)) continue;
      const tId = state.assignments[g.id];
      if (!byTable.has(tId)) byTable.set(tId, []);
      byTable.get(tId).push(g);
    }
    const pair = [...byTable.values()].find((arr) => arr.length >= 2)?.slice(0, 2);
    if (!pair) return;

    enqueueIncident({
      priority: 1,
      type: 'feud',
      title: `Feud: ${pair[0].name} & ${pair[1].name}`,
      membersLabel: `${pair[0].name} & ${pair[1].name}`,
      conflictGuestIds: [pair[0].id, pair[1].id],
      computeRules: (cur) => ({
        ...cur.rules,
        feuds: [...cur.rules.feuds, [pair[0].id, pair[1].id]],
      }),
    });
  };

  const handleOpenWinterDraught = () => {
    const elderTables = new Set(state.guests.filter((g) => g.elder).map((g) => state.assignments[g.id]));
    const target = state.tables.find((t) => t.warm && elderTables.has(t.id)) || state.tables.find((t) => t.warm);
    if (!target) return;
    const affectedElders = state.guests
      .filter((g) => g.elder && state.assignments[g.id] === target.id)
      .map((g) => g.id);

    enqueueIncident({
      priority: 1,
      type: 'draught',
      title: `Winter Draught Opened at ${target.label}`,
      membersLabel: `${affectedElders.length} grandparent(s) exposed`,
      conflictGuestIds: affectedElders,
      computeTables: (cur) =>
        cur.tables.map((t) =>
          t.id === target.id ? { ...t, warm: false, nearDraught: true, label: `${t.label} (Draught!)` } : t
        ),
    });
  };

  const handleTriggerConflictTest = () => {
    const accessibleSeats = state.tables.filter((t) => t.accessible).reduce((s, t) => s + t.capacity, 0);
    const needed = accessibleSeats + 2 - state.guests.filter((g) => g.wheelchair).length;
    const extraW = Array.from({ length: Math.max(2, needed) }, (_, i) => ({
      id: `WC_TEST_${i}`,
      name: `Wheelchair Guest ${i + 1}`,
      side: 'late',
      wheelchair: true,
      elder: false,
    }));
    enqueueIncident({
      priority: 1,
      type: 'conflict-test',
      title: 'Wheelchair Overflow Conflict Check',
      computeGuests: (cur) => [...cur.guests, ...extraW],
    });
  };

  const handleCustomRsvp = ({ name, familyId, wheelchair, elder }) => {
    enqueueIncident({
      priority: wheelchair ? 1 : 2,
      type: 'custom-rsvp',
      title: `Late RSVP: ${name}`,
      membersLabel: name,
      computeGuests: (cur) => [
        ...cur.guests,
        {
          id: `CUST_${Date.now()}`,
          name,
          side: 'late',
          familyId,
          elder,
          wantsWarm: elder,
          wheelchair,
          woman: false,
        },
      ],
    });
  };

  const handleCustomFeud = (a, b, level = 'same-table') => {
    const ga = state.guests.find((g) => g.id === a)?.name || a;
    const gb = state.guests.find((g) => g.id === b)?.name || b;
    enqueueIncident({
      priority: 1,
      type: 'custom-feud',
      title: `Feud (${level}): ${ga} & ${gb}`,
      conflictGuestIds: [a, b],
      computeRules: (cur) => ({ ...cur.rules, feuds: [...cur.rules.feuds, { a, b, level }] }),
    });
  };

  const handleSearch = (e) => {
    e.preventDefault();
    const q = searchQuery.trim().toLowerCase();
    if (!q) return;
    const match = state.guests.find((g) => g.name.toLowerCase().includes(q));
    if (match) {
      setSelectedGuest(match);
      setSelectedTable(null);
      setCameraMode('orbit');
      hall3dRef.current?.focusGuest(match.id);
    }
  };

  const handleSaveAws = async () => {
    setAwsSaving(true);
    setAwsMessage('');
    try {
      const resp = await runAwsReplanWorkflow({
        planId: state.planId,
        tables: state.tables,
        guests: state.guests,
        rules: state.rules,
        prevPlan: preChangeAssignments || state.assignments,
        chosenOptionId: selectedOptionId,
      });
      setAwsMessage(resp.message || `Synced "${state.planId}" via AWS Step Functions.`);
    } catch (err) {
      setAwsMessage(err.message);
    } finally {
      setAwsSaving(false);
    }
  };

  const activeIncident = queueSnap.active;
  const showDecisionCard = Boolean(activeIncident || decisionPinned);

  return (
    <div className="app-shell">
      <HudBar
        mode={mode}
        onSwitchMode={switchMode}
        viewMode={viewMode}
        onToggleView={() => setViewMode((v) => (v === '3d' ? '2d' : '3d'))}
        cameraMode={cameraMode}
        onOverview={() => {
          setCameraMode('orbit');
          hall3dRef.current?.setOverview();
        }}
        onTopView={() => {
          setCameraMode('top');
          hall3dRef.current?.setTopView();
        }}
        onEyeLevel={() => {
          setCameraMode('eye');
          hall3dRef.current?.setEyeLevelView();
        }}
        onZoomIn={() => {
          if (viewMode === '3d') hall3dRef.current?.zoomIn();
          else setZoom2D((z) => Math.min(4, +(z * 1.25).toFixed(2)));
        }}
        onZoomOut={() => {
          if (viewMode === '3d') hall3dRef.current?.zoomOut();
          else setZoom2D((z) => Math.max(0.6, +(z * 0.8).toFixed(2)));
        }}
        paused={paused}
        onTogglePause={() => setPaused((p) => !p)}
        speed={speed}
        onChangeSpeed={setSpeed}
        stats={stats}
        perf={{
          fps,
          pendingCount: queueSnap.pendingCount,
          beatLabel: queueSnap.beatLabel,
        }}
        awsStatus={hasAwsEndpoint() ? 'connected' : 'local'}
      />

      <div className="stage-wrap">
        {viewMode === '3d' ? (
          <div ref={stageRef} style={{ width: '100%', height: '100%' }} />
        ) : (
          <Hall2D
            hall={state.hall}
            tables={state.tables}
            guests={state.guests}
            assignments={state.assignments}
            rules={state.rules}
            movedIds={movedIds}
            movedDetails={movedDetails}
            spotlightActive={Boolean(activeIncident || decisionPinned)}
            selectedGuestId={selectedGuest?.id}
            selectedTableId={selectedTable?.id}
            zoom={zoom2D}
            onSelectGuest={(g) => {
              setSelectedGuest(g);
              setSelectedTable(null);
            }}
            onSelectTable={(t) => {
              setSelectedTable(t);
              setSelectedGuest(null);
            }}
            onInspectArea={inspectAreaAt}
          />
        )}
      </div>

      {/* Double-Tap Area People Summary Card */}
      {areaSummary && (
        <div className="area-card">
          <div className="decision-head">
            <strong>{areaSummary.title}</strong>
            <button type="button" className="btn" onClick={() => setAreaSummary(null)}>
              ×
            </button>
          </div>
          <div className="decision-body">
            <div>
              <b>Seated:</b> {areaSummary.seated}/{areaSummary.capacity} · <b>Families:</b> {areaSummary.familyCount}
            </div>
            <div>
              <b>People here:</b>{' '}
              {areaSummary.eldersCount > 0 ? `${areaSummary.eldersCount} Grandparents ★` : '0 Grandparents'} ·{' '}
              {areaSummary.wheelchairCount > 0 ? `${areaSummary.wheelchairCount} Wheelchair ♿` : '0 Wheelchair'} ·{' '}
              {areaSummary.helperCount} Helpers
            </div>
            <div>
              <b>Sides:</b> Bride {areaSummary.sides.bride} · Groom {areaSummary.sides.groom} · Friends{' '}
              {areaSummary.sides.friends}
              {areaSummary.sides.late ? ` · Late ${areaSummary.sides.late}` : ''}
            </div>
            {areaSummary.zones.length > 0 && (
              <div>
                <b>Zones:</b> {areaSummary.zones.join(', ')}
              </div>
            )}
            {areaSummary.sampleGuests.length > 0 && (
              <div style={{ color: '#ffd43b', marginTop: 2 }}>
                <b>Includes:</b> {areaSummary.sampleGuests.join(', ')}
                {areaSummary.seated > areaSummary.sampleGuests.length ? '…' : ''}
              </div>
            )}
          </div>
          <div style={{ marginTop: 6 }}>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setAreaSummary(null);
                setCameraMode('orbit');
                hall3dRef.current?.setOverview();
              }}
            >
              Zoom Out (Full Hall)
            </button>
          </div>
        </div>
      )}

      {/* Queued Decision Card + 4-Beat Progress */}
      {showDecisionCard && activeIncident && (
        <div className="decision-card">
          <div className="decision-head">
            <strong>{activeIncident.title}</strong>
            <span className="decision-beat">{queueSnap.beatLabel}</span>
          </div>
          <div className="decision-body">
            <div>
              <b>Members:</b> {activeIncident.members}
            </div>
            <div>
              <b>Decision:</b> {activeIncident.decision}
            </div>
            <div>
              <b>Impact:</b> {activeIncident.impact}
            </div>
            {activeIncident.tablemates?.length > 0 && (
              <div className="decision-tablemates">
                <b>Also at same table:</b>
                {activeIncident.tablemates.map((tm) => (
                  <div key={tm.tableId}>
                    <b>{tm.tableLabel}</b> ({tm.actors.slice(0, 2).join(', ')}
                    {tm.actors.length > 2 ? ` +${tm.actors.length - 2}` : ''}):{' '}
                    {tm.others.length > 0 ? tm.others.join(', ') : 'No other guests'}
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="decision-bar">
            <div className="decision-fill" style={{ width: `${Math.round(queueSnap.beatProgress * 100)}%` }} />
          </div>
          <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
            <button
              type="button"
              className={`btn ${decisionPinned ? 'active' : ''}`}
              onClick={() => {
                const next = !decisionPinned;
                setDecisionPinned(next);
                hall3dRef.current?.setSpotlightPinned(next);
              }}
            >
              {decisionPinned ? 'Pinned' : 'Pin Highlight'}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setDecisionPinned(false);
                hall3dRef.current?.clearSpotlight();
              }}
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {/* Eye-Level 360° Walk Controls */}
      {viewMode === '3d' && cameraMode === 'eye' && (
        <div className="eye-pad">
          <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 4 }}>
            Eye Level 360° · Drag to look · WASD / Arrows to walk
          </div>
          <div style={{ display: 'flex', gap: 4, justifyContent: 'center' }}>
            <button type="button" className="btn" onClick={() => hall3dRef.current?.rotateEyeLevel(0.25, 0)}>
              ↺ Look L
            </button>
            <button type="button" className="btn" onClick={() => hall3dRef.current?.stepEyeLevel(1.4, 0)}>
              ↑ Walk
            </button>
            <button type="button" className="btn" onClick={() => hall3dRef.current?.stepEyeLevel(-1.4, 0)}>
              ↓ Back
            </button>
            <button type="button" className="btn" onClick={() => hall3dRef.current?.rotateEyeLevel(-0.25, 0)}>
              Look R ↻
            </button>
          </div>
        </div>
      )}

      <div className="search-float">
        <form className="search-box" onSubmit={handleSearch}>
          <input
            type="search"
            placeholder="Find guest (e.g. Dadi, Ramesh Uncle)…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <button type="submit" className="btn">
            Go
          </button>
        </form>
        <div className="legend-bar">
          <span className="legend-chip">
            <span className="dot" style={{ background: '#f5b76b' }} /> Warm Heater
          </span>
          <span className="legend-chip">
            <span className="dot" style={{ background: '#4fb3a5' }} /> Wheelchair Ramp
          </span>
          <span className="legend-chip">
            <span className="dot" style={{ background: '#74c0fc' }} /> Winter Draught
          </span>
          <span className="legend-chip">
            <span className="dot" style={{ background: '#6b6380' }} /> Empty Reserve
          </span>
          <span className="legend-chip">
            <span className="dot" style={{ background: '#ff2d2d' }} /> Feud Line
          </span>
        </div>
      </div>

      <div className="bottom-actions">
        <button
          type="button"
          className={`btn ${chatOpen ? 'active' : ''}`}
          onClick={() => setChatOpen((o) => !o)}
        >
          {chatOpen ? 'Close AI' : '💬 Ask AI'}
        </button>
        <button type="button" className="btn primary" onClick={() => setPanelOpen((o) => !o)}>
          {panelOpen ? 'Hide Controls' : 'Planner & Export'}
        </button>
      </div>

      <DecisionChatbot
        open={chatOpen}
        onClose={() => setChatOpen(false)}
        guests={state.guests}
        tables={state.tables}
        assignments={state.assignments}
        rules={state.rules}
        lockedIds={lockedIds}
        priorityMode={priorityMode}
        solverResult={solverResult}
        selectedOptionId={selectedOptionId}
        activeIncident={activeIncident}
        incidentHistory={queueSnap.history}
        selectedGuest={selectedGuest}
        selectedTable={selectedTable}
      />

      {panelOpen && (
        <ChangeSheet
          guests={state.guests}
          tables={state.tables}
          assignments={state.assignments}
          lockedIds={lockedIds}
          onToggleLockGuest={handleToggleLockGuest}
          priorityMode={priorityMode}
          onChangePriority={handleChangePriority}
          nextPartyLabel={state.arrivalParties[0]?.label || ''}
          remainingCount={remainingCount}
          autoSimulating={autoSimulating}
          onToggleAutoSim={() => setAutoSimulating((a) => !a)}
          onSimulateNextParty={handleSimulateNextParty}
          onSeatAllRemaining={handleSeatAllRemaining}
          lateFamilyAdded={state.lateFamilyAdded}
          onAddLateFamily={handleAddLateFamily}
          divorcedParentsAdded={state.divorcedParentsAdded}
          onAddDivorcedParents={handleAddDivorcedParents}
          onAddTwoUnclesFeud={handleTwoUnclesFeud}
          onOpenWinterDraught={handleOpenWinterDraught}
          onTriggerConflictTest={handleTriggerConflictTest}
          canUndo={history.length > 0}
          onUndo={handleUndo}
          onReset={() => switchMode(mode)}
          onAddCustomRsvp={handleCustomRsvp}
          onAddCustomFeud={handleCustomFeud}
          solverResult={solverResult}
          selectedOptionId={selectedOptionId}
          onSelectOption={handleSelectTradeOff}
          selectedGuest={selectedGuest}
          selectedTable={selectedTable}
          incidentHistory={queueSnap.history}
          modelStatus={modelStatus}
          onExportPng={() =>
            downloadFloorplanPNG({
              hall: state.hall,
              tables: state.tables,
              guests: state.guests,
              assignments: state.assignments,
              rules: state.rules,
            })
          }
          onExportCsv={() =>
            downloadGuestMealCSV({
              tables: state.tables,
              guests: state.guests,
              assignments: state.assignments,
            })
          }
          onExportPoster={() =>
            openFindYourSeatPoster({
              tables: state.tables,
              guests: state.guests,
              assignments: state.assignments,
            })
          }
          onSaveAws={handleSaveAws}
          awsSaving={awsSaving}
          awsMessage={awsMessage}
        />
      )}
    </div>
  );
}
