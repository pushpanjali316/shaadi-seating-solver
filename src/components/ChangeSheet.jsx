import React, { useState } from 'react';

export default function ChangeSheet({
  guests,
  tables,
  assignments,
  lockedIds,
  onToggleLockGuest,
  priorityMode,
  onChangePriority,
  nextPartyLabel,
  remainingCount,
  autoSimulating,
  onToggleAutoSim,
  onSimulateNextParty,
  onSeatAllRemaining,
  lateFamilyAdded,
  onAddLateFamily,
  divorcedParentsAdded,
  onAddDivorcedParents,
  onAddTwoUnclesFeud,
  onOpenWinterDraught,
  onTriggerConflictTest,
  canUndo,
  onUndo,
  onReset,
  onAddCustomRsvp,
  onAddCustomFeud,
  solverResult,
  selectedOptionId,
  onSelectOption,
  selectedGuest,
  selectedTable,
  incidentHistory,
  modelStatus,
  onExportPng,
  onExportCsv,
  onExportPoster,
  onSaveAws,
  awsSaving,
  awsMessage,
}) {
  const [guestName, setGuestName] = useState('');
  const [guestFamily, setGuestFamily] = useState('');
  const [guestWheelchair, setGuestWheelchair] = useState(false);
  const [guestElder, setGuestElder] = useState(false);
  const [feudA, setFeudA] = useState(guests[0]?.id || '');
  const [feudB, setFeudB] = useState(guests[1]?.id || '');
  const [feudLevel, setFeudLevel] = useState('same-table');
  const [showHistory, setShowHistory] = useState(false);

  const handleRsvpSubmit = (e) => {
    e.preventDefault();
    if (!guestName.trim()) return;
    onAddCustomRsvp({
      name: guestName.trim(),
      familyId: guestFamily.trim() || null,
      wheelchair: guestWheelchair,
      elder: guestElder,
    });
    setGuestName('');
    setGuestFamily('');
    setGuestWheelchair(false);
    setGuestElder(false);
  };

  const handleFeudSubmit = (e) => {
    e.preventDefault();
    if (!feudA || !feudB || feudA === feudB) return;
    onAddCustomFeud(feudA, feudB, feudLevel);
  };

  const activeOption =
    solverResult?.options?.find((o) => o.id === selectedOptionId) || solverResult?.recommended;
  const lockedSet = new Set(lockedIds || []);

  return (
    <aside className="side-panel">
      {/* Family-by-Family Arrivals & Scenarios */}
      <section className="card">
        <h2>Arrivals &amp; Organiser Scenarios</h2>
        {modelStatus && (
          <div style={{ fontSize: 11, color: '#c9c1d9', marginBottom: 6 }}>
            3D Venue:{' '}
            {modelStatus.status === 'loading'
              ? 'Loading wedding_venue.glb (9.48 MB)…'
              : modelStatus.status === 'loaded'
              ? `wedding_venue.glb loaded (${modelStatus.sizeMB} MB · ${modelStatus.meshCount || 19} meshes)`
              : 'Procedural Hall active'}
          </div>
        )}

        <div style={{ marginBottom: 8 }}>
          <label style={{ fontSize: 11, color: '#c9c1d9', display: 'block', marginBottom: 3 }}>
            Conflict Priority ({lockedSet.size} locked · minimizes moves):
          </label>
          <select
            className="btn"
            style={{ width: '100%' }}
            value={priorityMode}
            onChange={(e) => onChangePriority(e.target.value)}
          >
            <option value="balanced">Minimum Moves (Balanced)</option>
            <option value="elder-comfort">Minimum Moves + Grandparents Warm</option>
            <option value="family-cohesion">Keep Late Families Together (≤ 2 moves)</option>
          </select>
        </div>

        <div className="btn-grid">
          <button
            type="button"
            className="btn primary"
            disabled={remainingCount === 0}
            onClick={onSimulateNextParty}
          >
            {nextPartyLabel ? `+ ${nextPartyLabel}` : 'All Arrived'}
          </button>
          <button
            type="button"
            className={`btn ${autoSimulating ? 'active' : ''}`}
            disabled={remainingCount === 0 && !autoSimulating}
            onClick={onToggleAutoSim}
          >
            {autoSimulating ? '⏸ Stop Auto' : '▶ Auto-Arrive'}
          </button>
          {remainingCount > 0 && (
            <button type="button" className="btn" onClick={onSeatAllRemaining}>
              Seat Remaining ({remainingCount})
            </button>
          )}
          <button type="button" className="btn" disabled={lateFamilyAdded} onClick={onAddLateFamily}>
            + Late Family RSVPs
          </button>
          <button type="button" className="btn" disabled={divorcedParentsAdded} onClick={onAddDivorcedParents}>
            Divorced Parents
          </button>
          <button type="button" className="btn" onClick={onAddTwoUnclesFeud}>
            Two Uncles Quarrel
          </button>
          <button type="button" className="btn" onClick={onOpenWinterDraught}>
            Open Winter Draught
          </button>
          <button type="button" className="btn maroon" onClick={onTriggerConflictTest}>
            Test Conflict
          </button>
          <button type="button" className="btn" disabled={!canUndo} onClick={onUndo}>
            ↩ Undo
          </button>
          <button type="button" className="btn" onClick={onReset}>
            Reset
          </button>
        </div>
      </section>

      {/* What This Change Cost + Step Functions */}
      <section className="card" aria-live="polite">
        <h2>What This Change Cost</h2>

        {solverResult && (
          <div style={{ fontSize: 11, color: '#66d9e8', marginBottom: 7, fontWeight: 700 }}>
            Step Functions: ValidateRules ✔ →{' '}
            {solverResult.status === 'INFEASIBLE'
              ? 'ConflictReport ⚠'
              : `SolveMinMoves (${activeOption?.elapsedMs ?? 0}ms) ✔`}
          </div>
        )}

        {solverResult?.status === 'INFEASIBLE' ? (
          <div className="conflict-box">
            <strong>No valid seating exists — Conflicting rules:</strong>
            <ul className="move-list">
              {solverResult.conflicts.map((c, idx) => (
                <li key={idx}>
                  <b>{c.rule || c.code}:</b> {c.message}
                </li>
              ))}
            </ul>
            {canUndo && (
              <button type="button" className="btn primary" style={{ marginTop: 8 }} onClick={onUndo}>
                ↩ Undo Conflicting Change
              </button>
            )}
          </div>
        ) : activeOption ? (
          <>
            {solverResult?.options?.length > 1 && (
              <div style={{ marginBottom: 8 }}>
                {solverResult.options.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`tradeoff-card ${opt.id === activeOption.id ? 'selected' : ''}`}
                    onClick={() => onSelectOption(opt.id)}
                  >
                    <div className="tradeoff-title">{opt.profileLabel}</div>
                    <div className="tradeoff-meta">{opt.headline}</div>
                  </button>
                ))}
              </div>
            )}

            <div style={{ fontSize: 13, fontWeight: 800, color: '#69db7c' }}>
              {activeOption.summary.keptPercent}% stayed put ({activeOption.summary.movedCount} moved)
            </div>
            <div style={{ fontSize: 12, color: '#c9c1d9', marginTop: 2 }}>
              {activeOption.summary.newlySeated.length} arrived · {activeOption.summary.emptyTablesCount} empty reserve tables
            </div>

            {activeOption.summary.movedGuests.length > 0 && (
              <ul className="move-list">
                {activeOption.summary.movedGuests.slice(0, 10).map((mv) => {
                  const tablemates = guests
                    .filter((g) => g.id !== mv.guestId && assignments[g.id] === mv.toTableId)
                    .map((g) => g.name);
                  return (
                    <li key={mv.guestId}>
                      <b>{mv.name}</b>: {mv.fromTableLabel} → <b>{mv.toTableLabel}</b> ({mv.reason})
                      <div className="tablemates-line">
                        Also at {mv.toTableLabel}: {tablemates.length > 0 ? tablemates.join(', ') : 'none'}
                      </div>
                    </li>
                  );
                })}
                {activeOption.summary.movedGuests.length > 10 && (
                  <li>…and {activeOption.summary.movedGuests.length - 10} more moves</li>
                )}
              </ul>
            )}

            {activeOption.summary.newlySeated.length > 0 && (
              <ul className="move-list" style={{ marginTop: 6 }}>
                {activeOption.summary.newlySeated.slice(0, 8).map((ns) => {
                  const tablemates = guests
                    .filter((g) => g.id !== ns.guestId && assignments[g.id] === ns.toTableId)
                    .map((g) => g.name);
                  return (
                    <li key={ns.guestId}>
                      <b>{ns.name}</b> seated at <b>{ns.toTableLabel}</b>
                      <div className="tablemates-line">
                        Also at {ns.toTableLabel}: {tablemates.length > 0 ? tablemates.join(', ') : 'none'}
                      </div>
                    </li>
                  );
                })}
                {activeOption.summary.newlySeated.length > 8 && (
                  <li>…and {activeOption.summary.newlySeated.length - 8} more newly seated</li>
                )}
              </ul>
            )}
          </>
        ) : (
          <p style={{ fontSize: 12, margin: 0, color: '#c9c1d9' }}>
            Incidents execute sequentially across 4 beats. Click any guest to <b>Lock 🔒</b> them or trigger a
            change above.
          </p>
        )}
      </section>

      {/* Incident History */}
      <section className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0 }}>Incident History ({incidentHistory.length})</h3>
          <button type="button" className="btn" onClick={() => setShowHistory((s) => !s)}>
            {showHistory ? 'Hide' : 'Show'}
          </button>
        </div>
        {showHistory && (
          <ul className="move-list" style={{ marginTop: 8 }}>
            {incidentHistory.length === 0 ? (
              <li>No incidents completed yet.</li>
            ) : (
              incidentHistory.map((item) => (
                <li key={item.seq}>
                  <b>#{item.seq} {item.title}</b> — {item.status} ({item.impact || '0 moved'})
                </li>
              ))
            )}
          </ul>
        )}
      </section>

      {/* Selected Guest / Table Inspector */}
      {(selectedGuest || selectedTable) && (
        <section className="card">
          <h3>{selectedGuest ? `Guest: ${selectedGuest.name}` : `Table: ${selectedTable.label}`}</h3>
          {selectedGuest ? (
            <div style={{ fontSize: 12.5 }}>
              <div>
                Table: <b>{tables.find((t) => t.id === assignments[selectedGuest.id])?.label || 'Unseated'}</b>
              </div>
              <div>
                Side: <b>{selectedGuest.side}</b>
                {selectedGuest.elder ? ' · Grandparent' : ''}
                {selectedGuest.wheelchair ? ' · Wheelchair' : ''}
              </div>
              {(() => {
                const tId = assignments[selectedGuest.id];
                const others = guests.filter((g) => g.id !== selectedGuest.id && assignments[g.id] === tId);
                return (
                  <div className="tablemates-line" style={{ marginTop: 4 }}>
                    <b>Same table ({others.length} others):</b>{' '}
                    {others.length > 0 ? others.map((o) => o.name).join(', ') : 'None'}
                  </div>
                );
              })()}
              <div style={{ marginTop: 8 }}>
                <button
                  type="button"
                  className={`btn ${lockedSet.has(selectedGuest.id) ? 'active' : ''}`}
                  onClick={() => onToggleLockGuest(selectedGuest.id)}
                >
                  {lockedSet.has(selectedGuest.id) ? '🔒 Locked (Click to Unlock)' : '🔓 Lock Seat in Place'}
                </button>
              </div>
            </div>
          ) : (
            <div style={{ fontSize: 12.5 }}>
              <div>
                Capacity:{' '}
                <b>
                  {guests.filter((g) => assignments[g.id] === selectedTable.id).length}/
                  {selectedTable.capacity}
                </b>
              </div>
              <div>
                Zone:{' '}
                {[
                  selectedTable.warm && 'Warm Heater',
                  selectedTable.accessible && 'Wheelchair Ramp',
                  selectedTable.nearDraught && 'Near Draught',
                  selectedTable.nearSpeaker && 'Near Speaker',
                ]
                  .filter(Boolean)
                  .join(' · ') || 'Standard Table'}
              </div>
              {(() => {
                const seatedHere = guests.filter((g) => assignments[g.id] === selectedTable.id);
                return (
                  <div className="tablemates-line" style={{ marginTop: 4 }}>
                    <b>Seated here ({seatedHere.length}):</b>{' '}
                    {seatedHere.length > 0 ? seatedHere.map((g) => g.name).join(', ') : 'Empty reserve table'}
                  </div>
                );
              })()}
            </div>
          )}
        </section>
      )}

      {/* Export & Print */}
      <section className="card">
        <h3>Export &amp; Print</h3>
        <div className="btn-grid">
          <button type="button" className="btn" onClick={onExportPng}>
            Floorplan PNG
          </button>
          <button type="button" className="btn" onClick={onExportCsv}>
            Guest &amp; Meal CSV
          </button>
          <button type="button" className="btn" onClick={onExportPoster}>
            Seat Poster PDF
          </button>
        </div>
      </section>

      {/* Custom Late RSVP / Feud + AWS Sync */}
      <section className="card">
        <h3>Custom Late RSVP / Feud &amp; AWS Sync</h3>
        <form onSubmit={handleRsvpSubmit} className="form-inline">
          <input
            type="text"
            placeholder="Guest name"
            value={guestName}
            onChange={(e) => setGuestName(e.target.value)}
          />
          <input
            type="text"
            placeholder="Family ID"
            value={guestFamily}
            onChange={(e) => setGuestFamily(e.target.value)}
          />
          <label className="check-row">
            <span>
              <input type="checkbox" checked={guestWheelchair} onChange={(e) => setGuestWheelchair(e.target.checked)} /> Wheelchair
            </span>
            <span>
              <input type="checkbox" checked={guestElder} onChange={(e) => setGuestElder(e.target.checked)} /> Grandparent
            </span>
            <button type="submit" className="btn">
              Add
            </button>
          </label>
        </form>

        <form onSubmit={handleFeudSubmit} className="form-inline" style={{ marginTop: 8 }}>
          <select value={feudA} onChange={(e) => setFeudA(e.target.value)}>
            {guests.slice(0, 40).map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <select value={feudB} onChange={(e) => setFeudB(e.target.value)}>
            {guests.slice(0, 40).map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <div className="check-row">
            <select value={feudLevel} onChange={(e) => setFeudLevel(e.target.value)} style={{ flex: 1 }}>
              <option value="same-table">Not same table</option>
              <option value="far-apart">Far apart</option>
            </select>
            <button type="submit" className="btn maroon">
              Separate Feud
            </button>
            <button type="button" className="btn" disabled={awsSaving} onClick={onSaveAws}>
              {awsSaving ? 'Syncing…' : 'Sync AWS'}
            </button>
          </div>
        </form>
        {awsMessage && <div style={{ fontSize: 12, marginTop: 6, color: '#69db7c' }}>{awsMessage}</div>}
      </section>
    </aside>
  );
}
