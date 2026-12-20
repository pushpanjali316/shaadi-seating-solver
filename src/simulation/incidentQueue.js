/**
 * Priority Incident Queue & 4-Beat Sequential Choreography State Machine.
 * Ensures multiple overlapping incidents execute one at a time without overlapping animations
 * or overwritten Decision Cards, supporting Pause/Resume, Speed (0.5x/1x/2x), and safe interruption.
 */

export const BEAT_DURATIONS = {
  1: 1200, // Beat 1: Auto-zoom & conflict highlight
  2: 1600, // Beat 2: Displaced seated guests move first (sequentially)
  3: 1700, // Beat 3: Incoming family / arrivals enter and sit
  4: 2800, // Beat 4: Hold change spotlight & decision summary
};

export const BEAT_LABELS = {
  0: 'Idle',
  1: 'Beat 1 · Conflict & Zoom',
  2: 'Beat 2 · Relocating Seated',
  3: 'Beat 3 · Guests Entering',
  4: 'Beat 4 · Spotlight Settle',
};

export class IncidentQueue {
  constructor() {
    this.queue = [];
    this.active = null;
    this.history = [];
    this.paused = false;
    this.speed = 1;
    this.beat = 0;
    this.beatElapsed = 0;
    this.seqCounter = 0;
  }

  enqueue(incident) {
    const item = {
      seq: ++this.seqCounter,
      priority: incident.priority ?? 2, // 1 = urgent (feud/draught/wheelchair), 2 = routine arrival
      type: incident.type || 'event',
      title: incident.title || 'Seating Update',
      createdAt: new Date().toISOString(),
      ...incident,
    };

    this.queue.push(item);
    this.queue.sort((a, b) => a.priority - b.priority || a.seq - b.seq);
    return item;
  }

  startNext(resolveFn) {
    if (this.active || this.queue.length === 0) return null;
    const next = this.queue.shift();
    const resolved = resolveFn ? resolveFn(next) : { status: 'OK' };

    this.active = {
      ...next,
      resolved,
      startedAt: new Date().toISOString(),
    };
    this.beat = 1;
    this.beatElapsed = 0;

    return this.active;
  }

  /**
   * Safely interrupts the current active incident without losing queued items or corrupting state.
   */
  interruptActive(reason = 'Interrupted by urgent incident') {
    if (!this.active) return null;
    const interrupted = {
      ...this.active,
      status: 'INTERRUPTED',
      endedAt: new Date().toISOString(),
      reason,
    };
    this.history.unshift(interrupted);
    this.history = this.history.slice(0, 30);
    this.active = null;
    this.beat = 0;
    this.beatElapsed = 0;
    return interrupted;
  }

  tick(deltaMs, { onBeatChange, onComplete } = {}) {
    if (this.paused || !this.active || this.beat === 0) return;
    const dt = Math.max(0, deltaMs) * this.speed;
    this.beatElapsed += dt;

    const currentDur = this._effectiveDuration(this.beat);
    if (this.beatElapsed >= currentDur) {
      this.beatElapsed = 0;
      if (this.beat < 4) {
        this.beat += 1;
        // Skip empty Beat 2 if 0 existing guests moved; skip empty Beat 3 if 0 newly arrived guests
        if (this.beat === 2 && !this._hasMoves()) {
          this.beat = this._hasArrivals() ? 3 : 4;
        } else if (this.beat === 3 && !this._hasArrivals()) {
          this.beat = 4;
        }
        if (onBeatChange) onBeatChange(this.beat, this.active);
      } else {
        const finished = {
          ...this.active,
          status: 'COMPLETED',
          endedAt: new Date().toISOString(),
        };
        this.history.unshift(finished);
        this.history = this.history.slice(0, 30);
        this.active = null;
        this.beat = 0;
        this.beatElapsed = 0;
        if (onComplete) onComplete(finished);
      }
    }
  }

  _hasMoves() {
    return (this.active?.movedCount || 0) > 0;
  }

  _hasArrivals() {
    return (this.active?.arrivedCount || 0) > 0;
  }

  _effectiveDuration(beat) {
    if (this.active?.instant) return 80;
    return BEAT_DURATIONS[beat] || 1500;
  }

  setPaused(flag) {
    this.paused = Boolean(flag);
  }

  setSpeed(mult) {
    if ([0.5, 1, 2].includes(mult)) this.speed = mult;
  }

  reset() {
    this.queue = [];
    this.active = null;
    this.history = [];
    this.paused = false;
    this.beat = 0;
    this.beatElapsed = 0;
  }

  getSnapshot() {
    const dur = this._effectiveDuration(this.beat);
    return {
      active: this.active,
      pendingCount: this.queue.length,
      pendingQueue: [...this.queue],
      history: [...this.history],
      paused: this.paused,
      speed: this.speed,
      beat: this.beat,
      beatLabel: BEAT_LABELS[this.beat] || 'Idle',
      beatProgress: this.beat > 0 ? Math.min(1, this.beatElapsed / dur) : 0,
    };
  }
}
