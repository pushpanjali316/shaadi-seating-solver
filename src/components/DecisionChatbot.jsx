import React, { useState } from 'react';

function describeZones(table) {
  if (!table) return 'Unassigned';
  const tags = [
    table.warm && 'Warm Heater',
    table.accessible && 'Wheelchair Ramp',
    table.nearDraught && 'Near Draught',
    table.nearSpeaker && 'Near Speaker',
  ].filter(Boolean);
  return tags.length > 0 ? tags.join(', ') : 'Standard Table';
}

function getTablemates(guestId, tableId, guests, assignments) {
  if (!tableId) return [];
  return guests.filter((g) => g.id !== guestId && assignments[g.id] === tableId);
}

function explainGuestPlacement(guest, ctx) {
  const { guests, tables, assignments, rules, lockedIds, solverResult, selectedOptionId } = ctx;
  const tId = assignments[guest.id];
  const table = tables.find((t) => t.id === tId);
  const mates = getTablemates(guest.id, tId, guests, assignments);
  const activeOpt = solverResult?.options?.find((o) => o.id === selectedOptionId) || solverResult?.recommended;
  const moveEntry = activeOpt?.summary?.movedGuests?.find((m) => m.guestId === guest.id);
  const arrivedEntry = activeOpt?.summary?.newlySeated?.find((n) => n.guestId === guest.id);

  const lines = [];
  lines.push(`${guest.name} (${guest.side}${guest.elder ? ', Grandparent' : ''}${guest.wheelchair ? ', Wheelchair' : ''}) is seated at ${table ? `${table.label} [${describeZones(table)}]` : 'Unseated'}.`);

  if (moveEntry) {
    lines.push(`Why moved: Relocated from ${moveEntry.fromTableLabel} → ${moveEntry.toTableLabel} because "${moveEntry.reason}".`);
  } else if (arrivedEntry) {
    lines.push(`Arrival placement: Newly seated at ${arrivedEntry.toTableLabel} while keeping existing guests anchored where possible.`);
  } else if ((lockedIds || []).includes(guest.id)) {
    lines.push('Seat lock: This guest is locked 🔒 in place so replanning cannot move them.');
  }

  const reasons = [];
  if (guest.wheelchair) reasons.push('requires a Wheelchair Ramp table');
  if (guest.elder) reasons.push('prioritizes Warm Heater tables away from Draughts & Speakers');
  if (guest.helperForId) {
    const assisted = guests.find((g) => g.id === guest.helperForId);
    if (assisted) reasons.push(`must sit with ${assisted.name} (helper rule)`);
  }
  const helpers = guests.filter((g) => g.helperForId === guest.id);
  if (helpers.length > 0) {
    reasons.push(`must sit with helper(s) ${helpers.map((h) => h.name).join(', ')}`);
  }
  const feudNames = (rules?.feuds || [])
    .map((f) => (Array.isArray(f) ? f : [f.a, f.b]))
    .filter(([a, b]) => a === guest.id || b === guest.id)
    .map(([a, b]) => guests.find((g) => g.id === (a === guest.id ? b : a))?.name)
    .filter(Boolean);
  if (feudNames.length > 0) {
    reasons.push(`must stay separated from ${feudNames.join(', ')}`);
  }
  if (reasons.length > 0) {
    lines.push(`Constraints: ${reasons.join('; ')}.`);
  }

  lines.push(
    mates.length > 0
      ? `Other guests at ${table?.label || tId} (${mates.length}): ${mates.map((m) => m.name).join(', ')}.`
      : `No other guests are currently at ${table?.label || tId}.`
  );
  return lines.join('\n');
}

function buildDecisionReply(question, ctx) {
  const q = question.trim().toLowerCase();
  const {
    guests,
    tables,
    assignments,
    priorityMode,
    solverResult,
    selectedOptionId,
    activeIncident,
    incidentHistory,
    selectedGuest,
    selectedTable,
  } = ctx;

  const activeOpt = solverResult?.options?.find((o) => o.id === selectedOptionId) || solverResult?.recommended;
  const latest = activeIncident || incidentHistory?.[0] || null;

  // 1. Specific guest mentioned in question
  const matchedGuest = guests.find((g) => q.includes(g.name.toLowerCase()));
  if (matchedGuest) {
    return explainGuestPlacement(matchedGuest, ctx);
  }

  // 2. Specific table mentioned (e.g. T04 or Ramp Table 2)
  const matchedTable = tables.find(
    (t) => q.includes(t.id.toLowerCase()) || q.includes(t.label.toLowerCase())
  );
  if (matchedTable) {
    const seated = guests.filter((g) => assignments[g.id] === matchedTable.id);
    return `${matchedTable.label} (${seated.length}/${matchedTable.capacity} seats · ${describeZones(matchedTable)}):\n${
      seated.length > 0 ? `Seated here: ${seated.map((g) => g.name).join(', ')}.` : 'Currently empty (reserve table).'
    }`;
  }

  // 3. Compare options
  if (q.includes('option') || q.includes('compare') || q.includes('trade')) {
    if (!solverResult?.options?.length) {
      return 'No alternative move-budget options are active yet. Trigger an arrival or scenario (e.g. Late Family RSVPs or Open Winter Draught) to compare options.';
    }
    return solverResult.options
      .map(
        (o) =>
          `• ${o.profileLabel}${o.id === activeOpt?.id ? ' [Active]' : ''}: ${o.summary.keptPercent}% stayed put (${o.summary.movedCount} moved), ${o.summary.splitFamilies} split families, ${o.summary.preferencesLost} prefs lost.`
      )
      .join('\n');
  }

  // 4. Who shares the table / tablemates
  if (q.includes('share') || q.includes('who') || q.includes('tablemate') || q.includes('same table')) {
    if (selectedGuest) return explainGuestPlacement(selectedGuest, ctx);
    if (selectedTable) {
      const seated = guests.filter((g) => assignments[g.id] === selectedTable.id);
      return `${selectedTable.label} (${seated.length}/${selectedTable.capacity}): ${
        seated.length > 0 ? seated.map((g) => g.name).join(', ') : 'Empty reserve table.'
      }`;
    }
    const involved = [
      ...(activeOpt?.summary?.movedGuests || []).map((m) => ({ id: m.guestId, tId: m.toTableId, label: m.toTableLabel })),
      ...(activeOpt?.summary?.newlySeated || []).map((n) => ({ id: n.guestId, tId: n.toTableId, label: n.toTableLabel })),
    ];
    if (involved.length > 0) {
      const seenTables = new Set();
      const lines = [];
      for (const item of involved) {
        if (seenTables.has(item.tId)) continue;
        seenTables.add(item.tId);
        const allAtTable = guests.filter((g) => assignments[g.id] === item.tId).map((g) => g.name);
        lines.push(`• ${item.label}: ${allAtTable.join(', ')}`);
      }
      return `People seated together at the affected table(s):\n${lines.slice(0, 6).join('\n')}`;
    }
    return 'Click any guest or table (or trigger a seating change) to see everyone sharing that table.';
  }

  // 5. Split family explanation
  if (q.includes('split') || q.includes('family') || q.includes('together')) {
    if (!activeOpt) {
      return `Current seating uses "${priorityMode}" priority. Households are placed together as blocks whenever a table has enough open seats.`;
    }
    return activeOpt.summary.splitFamilies === 0
      ? `No families are split in "${activeOpt.profileLabel}". All multi-person households share a single table.`
      : `${activeOpt.summary.splitFamilies} family group(s) are split in "${activeOpt.profileLabel}" because keeping ${activeOpt.summary.keptPercent}% of seated guests put left fewer adjacent open seats than the family size (or a wheelchair/feud rule required separate seating). Switch options in "What This Change Cost" to trade extra moves for keeping families together.`;
  }

  // 6. Default: explain latest / active decision or selected guest
  if (solverResult?.status === 'INFEASIBLE') {
    return `No valid plan was possible for "${latest?.title || 'last change'}":\n${solverResult.conflicts
      .map((c) => `• ${c.rule || c.code}: ${c.message}`)
      .join('\n')}`;
  }

  if (activeOpt && latest) {
    const parts = [];
    parts.push(`Decision for "${latest.title}" (priority: ${priorityMode}):`);
    parts.push(`Selected "${activeOpt.profileLabel}" — ${activeOpt.summary.keptPercent}% stayed put (${activeOpt.summary.movedCount} moved), ${activeOpt.summary.splitFamilies} split families.`);
    if (activeOpt.summary.movedGuests.length > 0) {
      const mvs = activeOpt.summary.movedGuests.slice(0, 4).map((m) => {
        const others = getTablemates(m.guestId, m.toTableId, guests, assignments).map((g) => g.name);
        return `• ${m.name}: ${m.fromTableLabel} → ${m.toTableLabel} (${m.reason}). Also at ${m.toTableLabel}: ${others.join(', ') || 'none'}.`;
      });
      parts.push(mvs.join('\n'));
    }
    if (activeOpt.summary.newlySeated.length > 0) {
      const arrivals = activeOpt.summary.newlySeated.slice(0, 4).map((n) => {
        const others = getTablemates(n.guestId, n.toTableId, guests, assignments).map((g) => g.name);
        return `• ${n.name} seated at ${n.toTableLabel}. Tablemates: ${others.join(', ') || 'none'}.`;
      });
      parts.push(arrivals.join('\n'));
    }
    return parts.join('\n');
  }

  if (selectedGuest) {
    return explainGuestPlacement(selectedGuest, ctx);
  }

  return `The solver currently seats ${guests.length} guests across ${new Set(Object.values(assignments)).size} active tables using "${priorityMode}" priority, strictly enforcing table capacity, wheelchair ramps, helper pairing, and feuds while minimizing guest disruption. Trigger any event or click a guest to ask why they were seated there.`;
}

export default function DecisionChatbot({
  open,
  onClose,
  guests,
  tables,
  assignments,
  rules,
  lockedIds,
  priorityMode,
  solverResult,
  selectedOptionId,
  activeIncident,
  incidentHistory,
  selectedGuest,
  selectedTable,
}) {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState([
    {
      role: 'bot',
      text: 'Ask me why a decision was made, why a guest sits at a table, or who shares a table.',
    },
  ]);

  if (!open) return null;

  const ctx = {
    guests,
    tables,
    assignments,
    rules,
    lockedIds,
    priorityMode,
    solverResult,
    selectedOptionId,
    activeIncident,
    incidentHistory,
    selectedGuest,
    selectedTable,
  };

  const ask = (promptText) => {
    const trimmed = promptText.trim();
    if (!trimmed) return;
    const reply = buildDecisionReply(trimmed, ctx);
    setMessages((prev) => [...prev.slice(-10), { role: 'user', text: trimmed }, { role: 'bot', text: reply }]);
    setInput('');
  };

  return (
    <section className="chatbot-card" role="dialog" aria-label="Decision Assistant Chatbot">
      <div className="decision-head">
        <strong>💬 Decision Assistant</strong>
        <button type="button" className="btn" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="chatbot-chips">
        {['Why this decision?', 'Who shares the table?', 'Compare options', 'Why split?'].map((q) => (
          <button key={q} type="button" className="btn chip-btn" onClick={() => ask(q)}>
            {q}
          </button>
        ))}
      </div>
      <div className="chatbot-messages">
        {messages.map((m, idx) => (
          <div key={idx} className={`chat-msg ${m.role}`}>
            {m.text.split('\n').map((line, i) => (
              <div key={i}>{line}</div>
            ))}
          </div>
        ))}
      </div>
      <form
        className="chatbot-form"
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
      >
        <input
          type="text"
          placeholder={selectedGuest ? `Ask about ${selectedGuest.name} or decision…` : 'Ask why (e.g. Dadi, T01)…'}
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <button type="submit" className="btn primary">
          Ask
        </button>
      </form>
    </section>
  );
}
