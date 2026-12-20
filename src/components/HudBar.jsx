import React from 'react';

export default function HudBar({
  mode,
  onSwitchMode,
  viewMode,
  onToggleView,
  cameraMode,
  onTopView,
  onOverview,
  onEyeLevel,
  onZoomIn,
  onZoomOut,
  paused,
  onTogglePause,
  speed,
  onChangeSpeed,
  stats,
  perf,
  awsStatus,
}) {
  return (
    <header className="hud-bar">
      <div className="hud-cluster">
        <button
          type="button"
          className={`btn ${mode === 'mini' ? 'active' : ''}`}
          onClick={() => onSwitchMode('mini')}
        >
          3-Table Demo
        </button>
        <button
          type="button"
          className={`btn ${mode === 'shaadi400' ? 'active' : ''}`}
          onClick={() => onSwitchMode('shaadi400')}
        >
          400-Seat GLB
        </button>
        <button type="button" className={`btn ${viewMode === '2d' ? 'active' : ''}`} onClick={onToggleView}>
          {viewMode === '3d' ? '2D Map' : '3D Hall'}
        </button>
        {viewMode === '3d' && (
          <>
            <button type="button" className={`btn ${cameraMode === 'orbit' ? 'active' : ''}`} onClick={onOverview}>
              Orbit
            </button>
            <button type="button" className={`btn ${cameraMode === 'top' ? 'active' : ''}`} onClick={onTopView}>
              Top
            </button>
            <button type="button" className={`btn ${cameraMode === 'eye' ? 'active' : ''}`} onClick={onEyeLevel}>
              Eye Level
            </button>
          </>
        )}
        <button type="button" className="btn" aria-label="Zoom In" onClick={onZoomIn}>
          + Zoom In
        </button>
        <button type="button" className="btn" aria-label="Zoom Out" onClick={onZoomOut}>
          − Zoom Out
        </button>
        <button type="button" className={`btn ${paused ? 'primary' : ''}`} onClick={onTogglePause}>
          {paused ? '▶ Resume' : '⏸ Pause'}
        </button>
        <select
          aria-label="Playback Speed"
          className="btn"
          value={speed}
          onChange={(e) => onChangeSpeed(Number(e.target.value))}
        >
          <option value={0.5}>0.5×</option>
          <option value={1}>1×</option>
          <option value={2}>2×</option>
        </select>
      </div>

      <div className="hud-cluster">
        <h1 className="brand-title">
          <span className="brand-dot" />
          Shaadi Seating
        </h1>
        <div className="stat-chip">
          <span className="stat-label">Guests</span>
          <span className="stat-val gold">
            {stats.seated}/{stats.capacity}
          </span>
        </div>
        <div className="stat-chip">
          <span className="stat-label">Tables</span>
          <span className="stat-val">
            {stats.activeTables}/{stats.totalTables}
          </span>
        </div>
        <div className="stat-chip">
          <span className="stat-label">Stayed Put</span>
          <span className="stat-val ok">{stats.keptPercent}%</span>
        </div>
        <div className="stat-chip hide-mobile">
          <span className="stat-label">FPS</span>
          <span className="stat-val teal">{perf.fps}</span>
        </div>
        <div className="stat-chip hide-mobile">
          <span className="stat-label">Queue</span>
          <span className={`stat-val ${perf.pendingCount > 0 ? 'gold' : ''}`}>{perf.pendingCount}</span>
        </div>
        <div className="stat-chip hide-mobile">
          <span className="stat-label">Beat</span>
          <span className="stat-val">{perf.beatLabel}</span>
        </div>
        <div className="stat-chip hide-mobile">
          <span className="stat-label">AWS</span>
          <span className="stat-val">{awsStatus === 'connected' ? 'Live' : 'Ready'}</span>
        </div>
      </div>
    </header>
  );
}
