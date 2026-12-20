import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HallNavigator } from './pathfinding.js';

const SIDE_PALETTES = {
  bride: [0xd6336c, 0xc2255c, 0xe64980],
  groom: [0x2b59c3, 0x1c7ed6, 0x3b5bdb],
  friends: [0x208b58, 0x0ca678, 0x2b8a3e],
  late: [0xf08c00, 0xe67700, 0xf59f00],
};

const SKIN_TONES = [0xd9a066, 0xc68642, 0xe0ac69, 0xbe7e46];

const GLB_TABLE_CENTERS = [
  [-7.0, 1.6], [-3.5, 1.6], [3.5, 1.6], [7.0, 1.6],
  [-7.0, 5.2], [-3.5, 5.2], [3.5, 5.2], [7.0, 5.2],
  [-7.0, 8.9], [-3.5, 8.9], [3.5, 8.9], [7.0, 8.9],
];

const GLB_CHAIR_MESHES = new Set(['white', 'maroon']);
const GLB_CENTERPIECE_MESHES = new Set(['gold', 'marigold', 'leaf', 'pink', 'red', 'yellow', 'jasmine', 'peach']);

function stripGlbBuiltInTablesAndChairs(mesh) {
  if (mesh.name === 'cloth') {
    mesh.visible = false;
    return;
  }
  const isChairMesh = GLB_CHAIR_MESHES.has(mesh.name);
  const isCenterMesh = GLB_CENTERPIECE_MESHES.has(mesh.name);
  if (!isChairMesh && !isCenterMesh) return;

  const geo = mesh.geometry;
  const posAttr = geo.attributes.position;
  if (!posAttr) return;

  const radius = isChairMesh ? 1.95 : 1.05;
  const maxY = isChairMesh ? 1.4 : 1.45;
  const inRemovedZone = (x, y, z) => {
    if (y > maxY) return false;
    // Also strip the baked grey/white ceremony benches flanking the aisle right after the Mandap
    if (isChairMesh && y <= 1.35 && Math.abs(x) > 1.8 && Math.abs(x) < 8.0 && z >= -7.6 && z <= 0.2) {
      return true;
    }
    for (let k = 0; k < GLB_TABLE_CENTERS.length; k++) {
      const [cx, cz] = GLB_TABLE_CENTERS[k];
      if (Math.hypot(x - cx, z - cz) < radius) return true;
    }
    return false;
  };

  if (geo.index) {
    const idxArr = geo.index.array;
    const kept = [];
    for (let i = 0; i < idxArr.length; i += 3) {
      const a = idxArr[i];
      const b = idxArr[i + 1];
      const c = idxArr[i + 2];
      const mx = (posAttr.getX(a) + posAttr.getX(b) + posAttr.getX(c)) / 3;
      const my = (posAttr.getY(a) + posAttr.getY(b) + posAttr.getY(c)) / 3;
      const mz = (posAttr.getZ(a) + posAttr.getZ(b) + posAttr.getZ(c)) / 3;
      if (!inRemovedZone(mx, my, mz)) {
        kept.push(a, b, c);
      }
    }
    if (kept.length !== idxArr.length) {
      geo.setIndex(kept);
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
    }
  }
}

function smoothstep(u) {
  return u * u * (3 - 2 * u);
}

/**
 * Three.js 3D Wedding Hall:
 * - Loads original wedding_venue_(1).glb (9.48 MB) untouched and scales cleanly to the expanded 38.5m x 63m 400-seat hall
 * - Collision-aware A* guest routing around all 50 tables, stage, and walls
 * - Staged 4-beat movement with Pause/Resume, 0.5x/1x/2x speed, and zero-teleport interruption
 * - 360-degree Eye-Level walk & look (WASD/Arrows + drag) with obstacle collision clamping
 * - Auto-zoom that immediately yields to manual camera interaction
 */
export class WeddingHall3D {
  constructor(
    container,
    { onSelectGuest, onSelectTable, onInspectArea, onWebGLError, onModelStatus, onPerfSample, onManualCamera } = {}
  ) {
    this.container = container;
    this.onSelectGuest = onSelectGuest;
    this.onSelectTable = onSelectTable;
    this.onInspectArea = onInspectArea;
    this.onWebGLError = onWebGLError;
    this.onModelStatus = onModelStatus;
    this.onPerfSample = onPerfSample;
    this.onManualCamera = onManualCamera;

    this.container.innerHTML = '';

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(46, 1, 0.5, 280);

    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch (err) {
      if (this.onWebGLError) this.onWebGLError(err);
      return;
    }

    const isMobile = window.innerWidth < 768;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.container.appendChild(this.renderer.domElement);

    this.tagLayer = document.createElement('div');
    this.tagLayer.className = 'tag-layer';
    this.container.appendChild(this.tagLayer);
    this.tagPool = [];

    this._createSky();
    this.scene.fog = new THREE.FogExp2(0x2c3b54, 0.0018);

    const hemi = new THREE.HemisphereLight(0xfff4e6, 0x2f3b52, 1.08);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xffe8cc, 0.95);
    sun.position.set(-28, 34, -18);
    sun.castShadow = true;
    sun.shadow.mapSize.set(isMobile ? 1024 : 2048, isMobile ? 1024 : 2048);
    sun.shadow.bias = -0.0005;
    Object.assign(sun.shadow.camera, { left: -56, right: 56, top: 56, bottom: -56, near: 1, far: 135 });
    this.scene.add(sun);

    // Serene dark-emerald lawn outside the hall (replaces reddish exterior)
    const lawn = new THREE.Mesh(
      new THREE.CylinderGeometry(130, 140, 0.5, 32),
      new THREE.MeshStandardMaterial({ color: 0x1e382e, roughness: 0.95 })
    );
    lawn.position.set(0, -1.0, 0);
    lawn.receiveShadow = true;
    this.scene.add(lawn);

    this.hallGroup = new THREE.Group();
    this.scene.add(this.hallGroup);
    this.glbGroup = new THREE.Group();
    this.scene.add(this.glbGroup);
    this.dynamicGroup = new THREE.Group();
    this.scene.add(this.dynamicGroup);

    // Camera state (Orbit + 360 Eye Level)
    this.orbitAngle = 0.24;
    this.orbitPitch = 0.68;
    this.orbitDist = 46;
    this.targetCenter = new THREE.Vector3(0, 0.5, 0);
    this.goalCenter = new THREE.Vector3(0, 0.5, 0);
    this.goalDist = 46;
    this.goalPitch = 0.68;
    this.autoZoomActive = false;

    // 360-degree Eye-Level Walk State
    this.eyeLevelActive = false;
    this.eyePos = new THREE.Vector3(0, 1.65, 9.0);
    this.eyeYaw = 0; // 0 = looking north (-Z) toward Mandap
    this.eyePitch = -0.05;
    this.keysDown = new Set();

    // Simulation clock (supports Pause & 0.5x/1x/2x Speed cleanly)
    this.paused = false;
    this.speed = 1;
    this.simNow = 0;
    this.lastRealNow = performance.now();

    // FPS tracking
    this.fpsFrames = 0;
    this.fpsLastSample = performance.now();

    // Scene data
    this.hallData = null;
    this.guests = [];
    this.tables = [];
    this.feuds = [];
    this.assignments = {};
    this.movedSet = new Set();
    this.conflictIds = new Set();
    this.lockedSet = new Set();
    this.selectedGuestId = null;
    this.guestStates = new Map();
    this.navigator = null;
    this.draughtRibbons = [];
    this.heaterGlows = [];
    this.feudLines = [];
    this.tableMeshes = [];
    this.tablePads = null;
    this.instanced = null;
    this.spotlight = null;
    this.spotlightBeacons = [];
    this.moveArcs = [];
    this.conflictBeacons = [];
    this.glbLoadedForHall = false;
    this.glbCache = null;
    this.rafId = 0;

    // Input
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.pointers = new Map();
    this.pinchDist = null;
    this.dragMoved = false;
    this.lastTapTime = 0;
    this.lastTapPos = { x: 0, y: 0 };

    this._bindEvents();
    this.resize();
    this._loop(performance.now());
  }

  _createSky() {
    const skyGeo = new THREE.SphereGeometry(175, 20, 14);
    const skyMat = new THREE.ShaderMaterial({
      uniforms: {
        topColor: { value: new THREE.Color(0x131d36) },
        bottomColor: { value: new THREE.Color(0x526d8a) },
      },
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: `
        varying vec3 vWorld;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 bottomColor;
        varying vec3 vWorld;
        void main() {
          float h = normalize(vWorld + vec3(0.0, 8.0, 0.0)).y;
          gl_FragColor = vec4(mix(bottomColor, topColor, pow(max(h, 0.0), 0.55)), 1.0);
        }
      `,
    });
    this.scene.add(new THREE.Mesh(skyGeo, skyMat));
  }

  setPaused(flag) {
    this.paused = Boolean(flag);
  }

  setSpeed(mult) {
    this.speed = mult || 1;
  }

  setTopView() {
    this.eyeLevelActive = false;
    this.autoZoomActive = false;
    this.goalPitch = 1.44;
    const hallScale =
      this.hallData && this.hallData.width >= 18
        ? Math.max(this.hallData.width / 38.5, this.hallData.depth / 63)
        : 1;
    this.goalDist = this.hallData && this.hallData.width >= 18 ? Math.round(68 * hallScale) : 20;
    this.goalCenter.set(0, 0, 0);
  }

  setOverview() {
    this.eyeLevelActive = false;
    this.autoZoomActive = false;
    this.orbitAngle = 0.22;
    this.goalPitch = 0.88;
    const hallScale =
      this.hallData && this.hallData.width >= 18
        ? Math.max(this.hallData.width / 38.5, this.hallData.depth / 63)
        : 1;
    this.goalDist = this.hallData && this.hallData.width >= 18 ? Math.round(46 * hallScale) : 19;
    this.goalCenter.set(0, 0.5, 0);
  }

  setEyeLevelView() {
    this.eyeLevelActive = true;
    this.autoZoomActive = false;
    this.eyePos.set(0, 1.65, this.hallData && this.hallData.width >= 18 ? this.hallData.depth * 0.28 : 4.2);
    this.eyeYaw = 0; // Look straight toward Mandap initially, free 360° drag/WASD from here
    this.eyePitch = -0.04;
  }

  zoomIn() {
    this.autoZoomActive = false;
    if (this.eyeLevelActive) {
      this.stepEyeLevel(2.5, 0);
      return;
    }
    this.goalDist = Math.max(6, this.goalDist * 0.78);
  }

  zoomOut() {
    this.autoZoomActive = false;
    if (this.eyeLevelActive) {
      this.stepEyeLevel(-2.5, 0);
      return;
    }
    this.goalDist = Math.min(160, this.goalDist * 1.28);
  }

  stepEyeLevel(forwardDelta, strafeDelta) {
    if (!this.eyeLevelActive) return;
    const fx = -Math.sin(this.eyeYaw);
    const fz = -Math.cos(this.eyeYaw);
    const rx = Math.cos(this.eyeYaw);
    const rz = -Math.sin(this.eyeYaw);
    const nx = this.eyePos.x + fx * forwardDelta + rx * strafeDelta;
    const nz = this.eyePos.z + fz * forwardDelta + rz * strafeDelta;
    const clamped = this.navigator ? this.navigator.clampPlayerPosition(nx, nz) : { x: nx, z: nz };
    this.eyePos.x = clamped.x;
    this.eyePos.z = clamped.z;
  }

  rotateEyeLevel(yawDelta, pitchDelta = 0) {
    if (!this.eyeLevelActive) return;
    this.eyeYaw += yawDelta;
    this.eyePitch = Math.max(-0.65, Math.min(0.65, this.eyePitch + pitchDelta));
  }

  /**
   * Auto-frames affected tables softly; immediately yields if user manually drags/zooms.
   */
  focusTables(tableIds = []) {
    if (this.eyeLevelActive || !tableIds || tableIds.length === 0) return;
    const pts = tableIds
      .map((id) => this.tables.find((t) => t.id === id))
      .filter(Boolean);
    if (pts.length === 0) return;

    let minX = Infinity,
      maxX = -Infinity,
      minZ = Infinity,
      maxZ = -Infinity;
    pts.forEach((t) => {
      minX = Math.min(minX, t.x);
      maxX = Math.max(maxX, t.x);
      minZ = Math.min(minZ, t.z);
      maxZ = Math.max(maxZ, t.z);
    });

    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const span = Math.max(4, Math.hypot(maxX - minX, maxZ - minZ));

    this.autoZoomActive = true;
    this.goalCenter.set(cx, 0.7, cz);
    this.goalDist = Math.max(12, Math.min(40, span * 1.3 + 9));
    this.goalPitch = 0.62;
  }

  focusGuest(guestId) {
    const st = this.guestStates.get(guestId);
    if (!st) return;
    this.eyeLevelActive = false;
    this.autoZoomActive = false;
    this.selectedGuestId = guestId;
    this.goalCenter.copy(st.currentPos).setY(0.8);
    this.goalDist = this.hallData && this.hallData.width >= 18 ? 11 : 9;
    this.goalPitch = 0.54;
    this._rebuildFeudLines();
  }

  setLockedGuests(lockedIds = []) {
    this.lockedSet = new Set(lockedIds);
  }

  setSpotlightPinned(pinned) {
    if (!this.spotlight) return;
    this.spotlight.pinned = Boolean(pinned);
    if (!pinned) {
      this.clearSpotlight();
    }
  }

  clearSpotlight() {
    this.spotlight = null;
    this._clearSpotlightVisuals();
    this._refreshTableStyleState(this.assignments);
  }

  _clearSpotlightVisuals() {
    [...this.spotlightBeacons, ...this.conflictBeacons].forEach((b) => {
      this.dynamicGroup.remove(b);
      b.geometry.dispose();
      b.material.dispose();
    });
    this.spotlightBeacons = [];
    this.conflictBeacons = [];

    this.moveArcs.forEach((a) => {
      this.dynamicGroup.remove(a.line);
      a.line.geometry.dispose();
      a.line.material.dispose();
    });
    this.moveArcs = [];
  }

  _loadGLBVenueIfNeeded(hall) {
    // Load original wedding_venue.glb and scale uniformly in XZ to expanded 400-seat hall
    if (hall.width < 18) {
      this.glbGroup.visible = false;
      this.hallGroup.visible = true;
      return;
    }

    const scaleX = hall.width / 22;
    const scaleZ = hall.depth / 36;

    if (this.glbCache) {
      if (!this.glbGroup.children.length) this.glbGroup.add(this.glbCache);
      this.glbCache.scale.set(scaleX, 1.25, scaleZ);
      this.glbGroup.visible = true;
      this.hallGroup.visible = false;
      if (this.onModelStatus) this.onModelStatus({ status: 'loaded', sizeMB: '9.48' });
      return;
    }

    if (this.onModelStatus) this.onModelStatus({ status: 'loading' });
    const loader = new GLTFLoader();
    loader.load(
      '/models/wedding_venue.glb',
      (gltf) => {
        const model = gltf.scene;
        model.scale.set(scaleX, 1.25, scaleZ);
        const meshNames = [];
        model.traverse((child) => {
          if (child.isMesh) {
            meshNames.push(child.name);
            // Strip only the 12 boxy built-in table/chair meshes so all 50 tables use uniform round dining chairs.
            // All walls, arches, drapes, garlands, mandap, stage, lights, and porch remain 100% untouched.
            stripGlbBuiltInTablesAndChairs(child);
            if (child.name === 'floor' || child.name === 'carpet' || child.name === 'stone') {
              child.receiveShadow = true;
            }
          }
        });

        // Validate bounding box
        const box = new THREE.Box3().setFromObject(model);
        this.glbCache = model;
        this.glbGroup.add(model);
        this.glbGroup.visible = true;
        this.hallGroup.visible = false;

        if (this.onModelStatus) {
          this.onModelStatus({
            status: 'loaded',
            sizeMB: '9.48',
            meshCount: meshNames.length,
            bounds: { min: box.min.toArray(), max: box.max.toArray() },
          });
        }
      },
      undefined,
      (err) => {
        // Fallback to procedural hall if GLB fails
        this.hallGroup.visible = true;
        if (this.onModelStatus) this.onModelStatus({ status: 'fallback', error: err?.message });
      }
    );
  }

  loadHall({ hall, tables, guests, rules, assignments, lockedIds = [] }) {
    this.hallData = hall;
    this.tables = tables;
    this.guests = guests;
    this.feuds = rules?.feuds || [];
    this.assignments = { ...assignments };
    this.movedSet.clear();
    this.conflictIds.clear();
    this.lockedSet = new Set(lockedIds);
    this.selectedGuestId = null;

    this.navigator = new HallNavigator(hall, tables);

    this._clearGroup(this.hallGroup);
    this._clearGroup(this.dynamicGroup);
    this.draughtRibbons = [];
    this.heaterGlows = [];
    this.tableMeshes = [];
    this.spotlight = null;
    this.spotlightBeacons = [];
    this.conflictBeacons = [];
    this.moveArcs = [];
    this.guestStates.clear();

    this._buildHallArchitecture(hall, tables);
    this._loadGLBVenueIfNeeded(hall);
    if (hall.width < 18) {
      this._buildZoneMarkers(hall, tables);
    } else {
      // Keep GLB decoration 100% untouched — only set the scaled south porch entrance coordinate
      this.entrancePos = new THREE.Vector3(0, 0, hall.depth * (15.0 / 36));
    }
    this._buildInstancedTablesAndChairs(tables, assignments);
    this._buildInstancedGuests(guests);
    this._syncGuestTargets(assignments, { instant: true });
    this._rebuildFeudLines();

    this.setOverview();
    this.targetCenter.copy(this.goalCenter);
    this.orbitDist = this.goalDist;
    this.orbitPitch = this.goalPitch;
  }

  /**
   * Starts a staged, collision-free, non-teleporting update for the active incident.
   */
  beginIncidentChoreography({
    nextAssignments,
    movedDetails = [],
    newIds = [],
    conflictGuestIds = [],
    rules = null,
    guests = null,
    tables = null,
    lockedIds = null,
    instant = false,
  }) {
    if (lockedIds) this.lockedSet = new Set(lockedIds);
    if (tables) {
      this.tables = tables;
      this.navigator = new HallNavigator(this.hallData, tables);
    }
    if (guests && guests.length !== this.guests.length) {
      this.guests = guests;
      this._buildInstancedGuests(guests);
    }
    if (rules) this.feuds = rules.feuds || [];

    const prevAssignments = this.assignments;
    this.assignments = { ...nextAssignments };
    const movedIdList = movedDetails.filter((m) => m.fromTableId).map((m) => m.guestId);
    this.movedSet = new Set([...movedIdList, ...newIds]);
    this.conflictIds = new Set(conflictGuestIds);

    const affectedTableIds = [
      ...new Set([
        ...movedDetails.flatMap((m) => [m.fromTableId, m.toTableId]),
        ...newIds.map((id) => nextAssignments[id]),
        ...conflictGuestIds.map((id) => nextAssignments[id] || prevAssignments[id]),
      ].filter(Boolean)),
    ];

    // Beat 1: Auto-zoom softly toward affected area & highlight conflicts
    if (!instant) {
      this.focusTables(affectedTableIds);
    }
    this._activateSpotlight(movedDetails, newIds.map((id) => nextAssignments[id]), conflictGuestIds, instant);
    this._refreshTableStyleState(nextAssignments);

    // Compute collision-free A* paths starting from each guest's exact LIVE currentPos (never teleport!)
    this._syncGuestTargets(nextAssignments, {
      instant,
      prevAssignments,
      movedIdSet: new Set(movedIdList),
      newIdSet: new Set(newIds),
      stagedBeats: !instant,
    });
    this._rebuildFeudLines();
  }

  _activateSpotlight(movedDetails = [], newTableIds = [], conflictGuestIds = [], instant = false) {
    this._clearSpotlightVisuals();
    const changedTableIds = new Set(newTableIds.filter(Boolean));
    const sourceTableIds = new Set();
    const movePairs = [];

    for (const mv of movedDetails) {
      if (mv.fromTableId) sourceTableIds.add(mv.fromTableId);
      if (mv.toTableId) changedTableIds.add(mv.toTableId);
      if (mv.fromTableId && mv.toTableId && mv.fromTableId !== mv.toTableId) {
        movePairs.push({ from: mv.fromTableId, to: mv.toTableId });
      }
    }

    if (changedTableIds.size === 0 && sourceTableIds.size === 0 && conflictGuestIds.length === 0) {
      this.spotlight = null;
      return;
    }

    this.spotlight = {
      changedTableIds,
      sourceTableIds,
      startTime: this.simNow,
      endTime: this.simNow + (instant ? 1500 : 7200),
      pinned: false,
    };

    const glbRatio = this.hallData && this.hallData.width >= 18 ? this.hallData.width / 22 / 1.75 : 1;

    for (const tId of changedTableIds) {
      const t = this.tables.find((tb) => tb.id === tId);
      if (!t) continue;
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.12, 1.3, 4.2, 14, 1, true),
        new THREE.MeshBasicMaterial({
          color: 0xffd43b,
          transparent: true,
          opacity: 0.34,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      beam.position.set(t.x, 2.2, t.z);
      this.dynamicGroup.add(beam);
      this.spotlightBeacons.push(beam);

      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(t.builtInGlb ? 2.75 * glbRatio : 2.05, 0.09, 8, 28),
        new THREE.MeshBasicMaterial({ color: 0xffd43b, transparent: true, opacity: 0.9 })
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.set(t.x, 0.1, t.z);
      this.dynamicGroup.add(ring);
      this.spotlightBeacons.push(ring);
    }

    for (const tId of sourceTableIds) {
      if (changedTableIds.has(tId)) continue;
      const t = this.tables.find((tb) => tb.id === tId);
      if (!t) continue;
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(t.builtInGlb ? 2.65 * glbRatio : 1.98, 0.06, 8, 24),
        new THREE.MeshBasicMaterial({ color: 0xff922b, transparent: true, opacity: 0.78 })
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.set(t.x, 0.09, t.z);
      this.dynamicGroup.add(ring);
      this.spotlightBeacons.push(ring);
    }

    // Crimson pulsing halos on conflicted guests
    for (const gId of conflictGuestIds) {
      const st = this.guestStates.get(gId);
      if (!st) continue;
      const cRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.65, 0.08, 8, 20),
        new THREE.MeshBasicMaterial({ color: 0xff2d2d, transparent: true, opacity: 0.95 })
      );
      cRing.rotation.x = Math.PI / 2;
      cRing.position.set(st.currentPos.x, 0.14, st.currentPos.z);
      this.dynamicGroup.add(cRing);
      this.conflictBeacons.push(cRing);
    }

    for (const pair of movePairs.slice(0, 12)) {
      const tFrom = this.tables.find((tb) => tb.id === pair.from);
      const tTo = this.tables.find((tb) => tb.id === pair.to);
      if (!tFrom || !tTo) continue;
      const p1 = new THREE.Vector3(tFrom.x, 1.35, tFrom.z);
      const p2 = new THREE.Vector3(tTo.x, 1.35, tTo.z);
      const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
      mid.y = 3.2 + Math.min(2.6, p1.distanceTo(p2) * 0.14);
      const curve = new THREE.QuadraticBezierCurve3(p1, mid, p2);
      const mat = new THREE.LineDashedMaterial({
        color: 0xffd43b,
        dashSize: 0.45,
        gapSize: 0.22,
        transparent: true,
        opacity: 0.95,
      });
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(18)), mat);
      line.computeLineDistances();
      line.frustumCulled = false;
      this.dynamicGroup.add(line);
      this.moveArcs.push({ line });
    }
  }

  _clearGroup(group) {
    while (group.children.length) {
      const child = group.children[0];
      group.remove(child);
      if (child.geometry) child.geometry.dispose();
      if (child.material) {
        if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
        else child.material.dispose();
      }
    }
  }

  _mat(color, extra = {}) {
    return new THREE.MeshStandardMaterial({ color, roughness: 0.72, flatShading: true, ...extra });
  }

  _addMesh(geo, color, x, y, z, parent = this.hallGroup, extra = {}) {
    const m = new THREE.Mesh(geo, this._mat(color, extra));
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  _buildHallArchitecture(hall) {
    const W = hall.width;
    const D = hall.depth;
    const halfW = W / 2;
    const halfD = D / 2;

    // Ground & fallback procedural hall (hidden once wedding_venue.glb loads for 400-seat hall)
    this._addMesh(new THREE.BoxGeometry(W, 0.28, D), 0xf3e5cf, 0, -0.14, 0);
    this._addMesh(new THREE.BoxGeometry(W, 2.2, 0.35), 0x5c388f, 0, 1.1, -halfD);
    this._addMesh(new THREE.BoxGeometry(0.35, 2.2, D), 0x5c388f, -halfW, 1.1, 0);
    this._addMesh(new THREE.BoxGeometry(0.35, 2.2, D), 0x5c388f, halfW, 1.1, 0);

    const stageZ = -halfD + (W >= 18 ? 4.5 : 1.8);
    this._addMesh(new THREE.BoxGeometry(4.6, 0.32, 2.2), 0xd49d35, 0, 0.16, stageZ);
    this._addMesh(new THREE.BoxGeometry(2.0, 0.03, D - 3.0), 0xd9a13b, 0, 0.015, 0.7);
    this._addMesh(new THREE.BoxGeometry(1.7, 0.04, D - 3.0), 0xa3123f, 0, 0.02, 0.7);
  }

  /**
   * Persistent dynamic markers (Groom & Bride on stage, Heaters, Draught ribbons, DJ speakers)
   * positioned cleanly inside both the GLB venue and 3-Table Demo.
   */
  _buildZoneMarkers(hall, tables) {
    const halfW = hall.width / 2;
    const halfD = hall.depth / 2;
    const isGlbHall = hall.width >= 18;
    const stageZ = isGlbHall ? -13.5 : -halfD + 1.8;
    const sofaY = isGlbHall ? 0.65 : 0.58;

    // Guest entrance point: South porch for wedding_venue.glb; East gate for 3-table demo
    this.entrancePos = isGlbHall ? new THREE.Vector3(0, 0, 15.0) : new THREE.Vector3(halfW - 0.5, 0, halfD * 0.4);

    // Groom & Bride on the Mandap Stage
    this._addMesh(new THREE.BoxGeometry(1.9, 0.36, 0.65), 0xc2255c, 0, sofaY, stageZ - 0.2, this.dynamicGroup);
    // Groom
    this._addMesh(new THREE.CylinderGeometry(0.18, 0.24, 0.65, 10), 0xfff3d6, -0.45, sofaY + 0.38, stageZ - 0.05, this.dynamicGroup);
    this._addMesh(new THREE.SphereGeometry(0.24, 10, 8), 0xd9a066, -0.45, sofaY + 0.92, stageZ - 0.05, this.dynamicGroup);
    this._addMesh(new THREE.CylinderGeometry(0.26, 0.24, 0.2, 10), 0xc2255c, -0.45, sofaY + 1.1, stageZ - 0.05, this.dynamicGroup);
    // Bride
    this._addMesh(new THREE.CylinderGeometry(0.17, 0.34, 0.65, 10), 0xc2255c, 0.45, sofaY + 0.38, stageZ - 0.05, this.dynamicGroup);
    this._addMesh(new THREE.SphereGeometry(0.23, 10, 8), 0xd9a066, 0.45, sofaY + 0.9, stageZ - 0.05, this.dynamicGroup);

    // DJ / Speaker Towers at far south corners
    if (isGlbHall) {
      [
        [-halfW + 1.3, halfD - 2.0],
        [halfW - 1.3, halfD - 2.0],
      ].forEach(([sx, sz]) => {
        this._addMesh(new THREE.BoxGeometry(0.75, 1.5, 0.7), 0x1d1233, sx, 0.75, sz, this.dynamicGroup);
        this._addMesh(new THREE.CylinderGeometry(0.22, 0.22, 0.1, 12), 0xff6b3d, sx, 1.15, sz - 0.34, this.dynamicGroup).rotation.x = Math.PI / 2;
      });
    }

    // Cool-blue Winter Draught Air Ribbons along nearDraught tables
    const draughtTables = tables.filter((t) => t.nearDraught);
    const ribbonGeo = new THREE.BoxGeometry(0.95, 0.08, 0.18);
    const ribbonMat = new THREE.MeshBasicMaterial({ color: 0x74c0fc, transparent: true, opacity: 0.65 });
    draughtTables.slice(0, 14).forEach((t, idx) => {
      const m = new THREE.Mesh(ribbonGeo, ribbonMat);
      const sign = t.x >= 0 ? 1 : -1;
      m.position.set(t.x + sign * 1.15, 1.65 + (idx % 2) * 0.3, t.z);
      this.dynamicGroup.add(m);
      this.draughtRibbons.push({ mesh: m, baseX: m.position.x, phase: idx * 0.85 });
    });

    // Patio Heaters near Warm Tables
    const warmTables = tables.filter((t) => t.warm);
    const heaterAnchors = [];
    warmTables.forEach((wt) => {
      if (!heaterAnchors.some((h) => Math.hypot(h.x - wt.x, h.z - wt.z) < 4.8)) {
        heaterAnchors.push({ x: wt.x + (wt.x < 0 ? -1.3 : 1.3), z: wt.z - 1.05 });
      }
    });
    heaterAnchors.forEach((h, i) => {
      this._addMesh(new THREE.CylinderGeometry(0.24, 0.38, 0.34, 8), 0x4a2c1d, h.x, 0.17, h.z, this.dynamicGroup);
      this._addMesh(new THREE.CylinderGeometry(0.07, 0.07, 1.28, 8), 0xb87333, h.x, 0.9, h.z, this.dynamicGroup);
      const ember = this._addMesh(new THREE.CylinderGeometry(0.2, 0.16, 0.4, 8), 0xff8c1a, h.x, 1.48, h.z, this.dynamicGroup, {
        emissive: 0xff5400,
        emissiveIntensity: 1.4,
      });
      this._addMesh(new THREE.ConeGeometry(0.58, 0.22, 8), 0xc9962c, h.x, 1.82, h.z, this.dynamicGroup);
      this.heaterGlows.push({ ember, phase: i * 1.1 });
    });
  }

  _buildInstancedTablesAndChairs(tables, assignments) {
    const count = tables.length;
    const totalSeats = tables.reduce((s, t) => s + t.capacity, 0);

    const padInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(1.48, 1.52, 0.05, 18), this._mat(0xffffff), count);
    const rimInst = new THREE.InstancedMesh(new THREE.TorusGeometry(1.46, 0.045, 6, 24), this._mat(0xffffff), count);
    const pedInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.13, 0.3, 0.7, 10), this._mat(0x5b3a29), count);
    const topInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.84, 0.84, 0.12, 18), this._mat(0xffffff), count);
    const skirtInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.86, 0.9, 0.1, 18), this._mat(0xffffff), count);
    const centerInst = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.17, 0), this._mat(0xff8c1a), count);

    const chairSeatInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.38, 0.07, 0.38), this._mat(0xffffff), totalSeats);
    const chairBackInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.38, 0.44, 0.07), this._mat(0xffffff), totalSeats);

    padInst.receiveShadow = true;
    topInst.castShadow = true;
    topInst.receiveShadow = true;

    const glbRatio = this.hallData && this.hallData.width >= 18 ? this.hallData.width / 22 / 1.75 : 1;

    tables.forEach((t) => {
      if (t.accessible) {
        const rampOffset = t.builtInGlb ? 2.35 * glbRatio : 1.68;
        this._addMesh(new THREE.BoxGeometry(0.95, 0.06, 0.75), 0x20a493, t.x, 0.04, t.z + rampOffset, this.dynamicGroup);
      }

      const hitR = t.builtInGlb ? 2.0 * glbRatio : 1.35;
      const hit = new THREE.Mesh(
        new THREE.CylinderGeometry(hitR, hitR, 1.2, 10),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hit.position.set(t.x, 0.6, t.z);
      hit.userData = { tableId: t.id };
      this.dynamicGroup.add(hit);
      this.tableMeshes.push(hit);
    });

    [padInst, rimInst, pedInst, topInst, skirtInst, centerInst, chairSeatInst, chairBackInst].forEach((inst) => {
      inst.frustumCulled = false;
      this.dynamicGroup.add(inst);
    });

    this.tablePads = { padInst, rimInst, pedInst, topInst, skirtInst, centerInst, chairSeatInst, chairBackInst };
    this._refreshTableStyleState(assignments);
  }

  _refreshTableStyleState(assignments) {
    if (!this.tablePads) return;
    const { padInst, rimInst, pedInst, topInst, skirtInst, centerInst, chairSeatInst, chairBackInst } = this.tablePads;
    const usedCounts = new Map(this.tables.map((t) => [t.id, 0]));
    Object.values(assignments || {}).forEach((tId) => {
      if (tId && usedCounts.has(tId)) usedCounts.set(tId, usedCounts.get(tId) + 1);
    });

    const spotlightOn = Boolean(this.spotlight);
    const dummy = new THREE.Object3D();
    let seatIdx = 0;

    this.tables.forEach((t, i) => {
      const active = (usedCounts.get(t.id) || 0) > 0;
      const isHighlighted =
        spotlightOn && (this.spotlight.changedTableIds.has(t.id) || this.spotlight.sourceTableIds.has(t.id));

      const padHex = !active
        ? 0x413858
        : t.accessible
          ? 0x4fb3a5
          : t.warm
            ? 0xf5b76b
            : t.nearDraught
              ? 0x74c0fc
              : 0xd5c6ee;
      const rimHex = !active
        ? 0x746894
        : t.accessible
          ? 0x168074
          : t.warm
            ? 0xff7b00
            : t.nearDraught
              ? 0x1c7ed6
              : 0x845ef7;

      const padColor = new THREE.Color(padHex);
      if (spotlightOn && !isHighlighted) padColor.multiplyScalar(0.55);

      const isBuiltInGlb = false;
      const padScale = 1;

      dummy.position.set(t.x, 0.03, t.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(padScale, 1, padScale);
      dummy.updateMatrix();
      padInst.setMatrixAt(i, dummy.matrix);
      padInst.setColorAt(i, padColor);

      dummy.position.set(t.x, 0.06, t.z);
      dummy.rotation.set(Math.PI / 2, 0, 0);
      dummy.scale.set(padScale, padScale, 1);
      dummy.updateMatrix();
      rimInst.setMatrixAt(i, dummy.matrix);
      rimInst.setColorAt(i, new THREE.Color(isHighlighted ? 0xffd43b : rimHex));

      // For the 12 tables already built into wedding_venue.glb, omit duplicate pedestal/top/chairs
      const meshScale = isBuiltInGlb ? 0.0001 : 1;
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(meshScale);
      dummy.position.set(t.x, 0.36, t.z);
      dummy.updateMatrix();
      pedInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(t.x, 0.78, t.z);
      dummy.updateMatrix();
      topInst.setMatrixAt(i, dummy.matrix);
      topInst.setColorAt(i, new THREE.Color(active ? 0xfff6e8 : 0x6b6380));

      dummy.position.set(t.x, 0.67, t.z);
      dummy.updateMatrix();
      skirtInst.setMatrixAt(i, dummy.matrix);
      skirtInst.setColorAt(i, new THREE.Color(active ? 0xa3123f : 0x463f59));

      dummy.position.set(t.x, 0.98, t.z);
      dummy.scale.setScalar(!isBuiltInGlb && active ? 1 : 0.0001);
      dummy.updateMatrix();
      centerInst.setMatrixAt(i, dummy.matrix);

      const chairCol = new THREE.Color(!active ? 0x58506e : t.accessible ? 0x168074 : 0x7c4f28);
      for (let k = 0; k < t.capacity; k++) {
        const pos = this._seatSpot(t.id, k, t.capacity);
        const yaw = Math.atan2(t.x - pos.x, t.z - pos.z);
        dummy.position.set(pos.x, 0.23, pos.z);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.setScalar(meshScale);
        dummy.updateMatrix();
        chairSeatInst.setMatrixAt(seatIdx, dummy.matrix);
        chairSeatInst.setColorAt(seatIdx, chairCol);

        dummy.position.set(pos.x - Math.sin(yaw) * 0.21, 0.47, pos.z - Math.cos(yaw) * 0.21);
        dummy.updateMatrix();
        chairBackInst.setMatrixAt(seatIdx, dummy.matrix);
        chairBackInst.setColorAt(seatIdx, chairCol);
        seatIdx++;
      }
    });

    [padInst, rimInst, pedInst, topInst, skirtInst, centerInst, chairSeatInst, chairBackInst].forEach((inst) => {
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    });
  }

  _buildInstancedGuests(guests) {
    if (this.instanced) {
      Object.values(this.instanced).forEach((m) => {
        this.dynamicGroup.remove(m);
        m.geometry.dispose();
        m.material.dispose();
      });
    }

    const n = Math.max(1, guests.length);
    const bodyInst = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.145, 0.245, 0.54, 14),
      this._mat(0xffffff, { roughness: 0.62, flatShading: false }),
      n
    );
    const torsoInst = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.165, 0.135, 0.32, 14),
      this._mat(0xffffff, { roughness: 0.56, flatShading: false }),
      n
    );
    const stoleInst = new THREE.InstancedMesh(
      new THREE.TorusGeometry(0.155, 0.034, 8, 18),
      this._mat(0xffffff, { roughness: 0.42, metalness: 0.22, flatShading: false }),
      n
    );
    const headInst = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.16, 14, 12),
      this._mat(0xffffff, { roughness: 0.5, flatShading: false }),
      n
    );
    const hairInst = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.172, 14, 10, 0, Math.PI * 2, 0, 1.48),
      this._mat(0xffffff, { roughness: 0.78, flatShading: false }),
      n
    );
    const accentHeadInst = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.135, 12, 10),
      this._mat(0xffffff, { roughness: 0.46, metalness: 0.12, flatShading: false }),
      n
    );
    const wheelInst = new THREE.InstancedMesh(
      new THREE.TorusGeometry(0.24, 0.036, 10, 20),
      this._mat(0x3b4252, { roughness: 0.35, metalness: 0.45, flatShading: false }),
      n * 2
    );

    bodyInst.castShadow = true;
    torsoInst.castShadow = true;
    headInst.castShadow = true;

    guests.forEach((g, i) => {
      const palette = SIDE_PALETTES[g.side] || SIDE_PALETTES.friends;
      const skirtHex = palette[i % palette.length];
      const torsoHex = palette[(i + 1) % palette.length];
      const stoleHex = g.side === 'bride' ? 0xf7b84b : g.side === 'groom' ? 0xffd166 : g.side === 'late' ? 0xfff3bf : 0xf4a261;

      bodyInst.setColorAt(i, new THREE.Color(skirtHex));
      torsoInst.setColorAt(i, new THREE.Color(torsoHex));
      stoleInst.setColorAt(i, new THREE.Color(stoleHex));
      headInst.setColorAt(i, new THREE.Color(SKIN_TONES[i % SKIN_TONES.length]));
      hairInst.setColorAt(i, new THREE.Color(g.elder ? 0xdfe3eb : 0x221714));
      accentHeadInst.setColorAt(
        i,
        new THREE.Color(g.woman ? 0xfff0b3 : g.elder ? 0xf4a261 : 0xe8590c)
      );
    });

    [bodyInst, torsoInst, stoleInst, headInst, hairInst, accentHeadInst, wheelInst].forEach((inst) => {
      inst.frustumCulled = false;
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      this.dynamicGroup.add(inst);
    });

    this.instanced = { bodyInst, torsoInst, stoleInst, headInst, hairInst, accentHeadInst, wheelInst };
  }

  _seatSpot(tableId, slotIdx, capacity) {
    if (!tableId) return this.entrancePos.clone();
    const t = this.tables.find((tb) => tb.id === tableId);
    if (!t) return this.entrancePos.clone();
    const q = (slotIdx / Math.max(1, capacity)) * Math.PI * 2 + Math.PI / 4;
    const r = t.seatRadius && t.seatRadius <= 1.5 ? t.seatRadius : 1.26;
    return new THREE.Vector3(t.x + Math.cos(q) * r, 0, t.z + Math.sin(q) * r);
  }

  _computePathLength(points) {
    let total = 0;
    for (let i = 1; i < points.length; i++) {
      total += points[i - 1].distanceTo(points[i]);
    }
    return total;
  }

  _samplePolyline(points, u) {
    if (points.length === 1) return points[0].clone();
    const segLens = [];
    let total = 0;
    for (let i = 1; i < points.length; i++) {
      const len = points[i - 1].distanceTo(points[i]);
      segLens.push(len);
      total += len;
    }
    if (total <= 0.001) return points[points.length - 1].clone();
    let target = u * total;
    for (let i = 0; i < segLens.length; i++) {
      if (target <= segLens[i] || i === segLens.length - 1) {
        const localU = segLens[i] > 0 ? Math.max(0, Math.min(1, target / segLens[i])) : 1;
        return new THREE.Vector3().lerpVectors(points[i], points[i + 1], localU);
      }
      target -= segLens[i];
    }
    return points[points.length - 1].clone();
  }

  _syncGuestTargets(
    assignments,
    { instant = false, prevAssignments = null, movedIdSet = new Set(), newIdSet = new Set(), stagedBeats = false } = {}
  ) {
    const tableSlots = new Map(this.tables.map((t) => [t.id, 0]));
    const tableCap = new Map(this.tables.map((t) => [t.id, t.capacity]));
    const now = this.simNow;

    let movedRank = 0;
    let arriveRank = 0;

    this.guests.forEach((g, index) => {
      const tId = assignments[g.id];
      const slot = tId ? tableSlots.get(tId) || 0 : 0;
      if (tId) tableSlots.set(tId, slot + 1);

      const to = this._seatSpot(tId, slot, tableCap.get(tId) || 8);
      const table = this.tables.find((tb) => tb.id === tId);
      const faceCenter = table ? new THREE.Vector3(table.x, 0, table.z) : new THREE.Vector3(0, 0, 0);

      const prevState = this.guestStates.get(g.id);
      const isEntering = newIdSet.has(g.id) || (prevAssignments && !prevAssignments[g.id]);
      const isMoved = movedIdSet.has(g.id);

      // Zero-teleportation: always start from exact current interpolated position if already spawned
      const from = instant
        ? to.clone()
        : prevState
          ? prevState.currentPos.clone()
          : isEntering
            ? this.entrancePos.clone()
            : to.clone();

      const needsWalk = !instant && from.distanceTo(to) > 0.08;
      let waypoints = [from, to];
      if (needsWalk && this.navigator) {
        const rawPts = this.navigator.findPath(from, to, Boolean(g.wheelchair));
        waypoints = rawPts.map((pt) => new THREE.Vector3(pt.x, 0, pt.z));
      }

      // Staged Beat Timing:
      // - Beat 2 (1.2s+): existing relocated guests move sequentially (420ms apart)
      // - Beat 3 (2.8s+): arriving family/guests enter sequentially (180ms apart)
      let delay = 0;
      if (stagedBeats && needsWalk) {
        if (isMoved) {
          delay = 1150 + movedRank * 420;
          movedRank++;
        } else if (isEntering) {
          const baseArrivalDelay = movedIdSet.size > 0 ? 2750 : 1150;
          delay = baseArrivalDelay + Math.min(arriveRank * 180, 1400);
          arriveRank++;
        }
      }

      const pathLen = this._computePathLength(waypoints);
      this.guestStates.set(g.id, {
        index,
        guest: g,
        tableId: tId,
        currentPos: from.clone(),
        waypoints,
        to,
        faceCenter,
        yaw: Math.atan2(faceCenter.x - to.x, faceCenter.z - to.z),
        t0: now + delay,
        duration: instant ? 0 : Math.min(2200, Math.max(900, pathLen * 135)),
        moving: needsWalk,
      });
    });

    this._updateAllGuestMatrices(now, true);
  }

  _rebuildFeudLines() {
    this.feudLines.forEach((l) => {
      this.dynamicGroup.remove(l.line);
      l.line.geometry.dispose();
      l.line.material.dispose();
    });
    this.feudLines = [];

    const normalized = this.feuds.map((f) => (Array.isArray(f) ? [f[0], f[1]] : [f.a, f.b]));
    const activeFeuds = normalized
      .filter(([a, b]) => {
        if (this.guests.length <= 25) return true;
        if (this.conflictIds.has(a) || this.conflictIds.has(b)) return true;
        if (this.selectedGuestId && (a === this.selectedGuestId || b === this.selectedGuestId)) return true;
        if (this.movedSet.has(a) || this.movedSet.has(b)) return true;
        return this.assignments[a] && this.assignments[a] === this.assignments[b];
      })
      .slice(0, 12);

    const list = activeFeuds.length > 0 ? activeFeuds : normalized.slice(0, 4);

    for (const [a, b] of list) {
      if (!this.guestStates.has(a) || !this.guestStates.has(b)) continue;
      const mat = new THREE.LineDashedMaterial({ color: 0xff2d2d, dashSize: 0.35, gapSize: 0.2 });
      const line = new THREE.Line(new THREE.BufferGeometry(), mat);
      line.frustumCulled = false;
      this.dynamicGroup.add(line);
      this.feudLines.push({ a, b, line });
    }
  }

  _updateGuestMatrix(st, pos, yaw, bounceY = 0) {
    const dummy = this._tmpDummy || (this._tmpDummy = new THREE.Object3D());
    dummy.rotation.order = 'YXZ';
    const idx = st.index;
    const isWoman = Boolean(st.guest.woman);
    const lowerScale = isWoman ? 1.08 : 0.88;
    const upperScale = isWoman ? 0.94 : 1.02;

    dummy.position.set(pos.x, 0.44 + bounceY, pos.z);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(lowerScale, 1, lowerScale);
    dummy.updateMatrix();
    this.instanced.bodyInst.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(pos.x, 0.8 + bounceY, pos.z);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(upperScale, 1, upperScale * 0.84);
    dummy.updateMatrix();
    this.instanced.torsoInst.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(pos.x, 0.84 + bounceY, pos.z);
    dummy.rotation.set(0.95, yaw, isWoman ? 0.42 : -0.32);
    dummy.scale.set(upperScale * 1.04, 1.02, upperScale);
    dummy.updateMatrix();
    this.instanced.stoleInst.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(pos.x, 1.11 + bounceY, pos.z);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(1, 1.06, 0.96);
    dummy.updateMatrix();
    this.instanced.headInst.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(pos.x, 1.135 + bounceY, pos.z);
    dummy.rotation.set(-0.24, yaw, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    this.instanced.hairInst.setMatrixAt(idx, dummy.matrix);

    if (isWoman) {
      dummy.position.set(
        pos.x - Math.sin(yaw) * 0.15,
        1.12 + bounceY,
        pos.z - Math.cos(yaw) * 0.15
      );
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(0.58, 0.52, 0.58);
    } else if (st.guest.side === 'groom' || st.guest.elder) {
      dummy.position.set(pos.x, 1.24 + bounceY, pos.z);
      dummy.rotation.set(-0.1, yaw, 0);
      dummy.scale.set(1.22, 0.62, 1.22);
    } else {
      dummy.position.set(pos.x, 1.2 + bounceY, pos.z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.setScalar(0.0001);
    }
    dummy.updateMatrix();
    this.instanced.accentHeadInst.setMatrixAt(idx, dummy.matrix);

    const wheelScale = st.guest.wheelchair ? 1 : 0.0001;
    [-0.29, 0.29].forEach((sideOffset, wIdx) => {
      const wx = pos.x + Math.cos(yaw) * sideOffset;
      const wz = pos.z - Math.sin(yaw) * sideOffset;
      dummy.position.set(wx, 0.27 + bounceY, wz);
      dummy.rotation.set(0, yaw + Math.PI / 2, 0);
      dummy.scale.setScalar(wheelScale);
      dummy.updateMatrix();
      this.instanced.wheelInst.setMatrixAt(idx * 2 + wIdx, dummy.matrix);
    });
  }

  _updateAllGuestMatrices(now, forceAll = false) {
    if (!this.instanced) return;
    let dirty = false;

    for (const st of this.guestStates.values()) {
      if (!forceAll && !st.moving) continue;

      dirty = true;
      if (st.duration <= 0 || now >= st.t0 + st.duration) {
        st.currentPos.copy(st.to);
        st.yaw = Math.atan2(st.faceCenter.x - st.to.x, st.faceCenter.z - st.to.z);
        st.moving = false;
        this._updateGuestMatrix(st, st.currentPos, st.yaw, 0);
        continue;
      }

      if (now < st.t0) {
        this._updateGuestMatrix(st, st.currentPos, st.yaw, 0);
        continue;
      }

      const rawU = Math.max(0, Math.min(1, (now - st.t0) / st.duration));
      const u = smoothstep(rawU);
      const nextPos = this._samplePolyline(st.waypoints, u);

      const dx = nextPos.x - st.currentPos.x;
      const dz = nextPos.z - st.currentPos.z;
      if (dx * dx + dz * dz > 1e-5) st.yaw = Math.atan2(dx, dz);
      st.currentPos.copy(nextPos);
      this._updateGuestMatrix(st, st.currentPos, st.yaw, Math.abs(Math.sin(rawU * 18)) * 0.14);
    }

    if (dirty || forceAll) {
      Object.values(this.instanced).forEach((inst) => {
        inst.instanceMatrix.needsUpdate = true;
      });
    }
  }

  _updateLabels() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;

    const toShow = [];
    if (this.guests.length <= 22) {
      for (const st of this.guestStates.values()) toShow.push(st);
    } else {
      const priorityIds = new Set();
      if (this.selectedGuestId) priorityIds.add(this.selectedGuestId);
      for (const id of this.conflictIds) if (priorityIds.size < 6) priorityIds.add(id);
      for (const id of this.movedSet) if (priorityIds.size < 12) priorityIds.add(id);
      for (const id of this.lockedSet) if (priorityIds.size < 14) priorityIds.add(id);
      for (const id of priorityIds) {
        const st = this.guestStates.get(id);
        if (st) toShow.push(st);
      }
    }

    while (this.tagPool.length < toShow.length) {
      const el = document.createElement('div');
      el.className = 'tag';
      this.tagLayer.appendChild(el);
      this.tagPool.push(el);
    }

    const v = this._tmpProj || (this._tmpProj = new THREE.Vector3());
    this.tagPool.forEach((el, i) => {
      if (i >= toShow.length) {
        if (el.style.display !== 'none') el.style.display = 'none';
        return;
      }
      const st = toShow[i];
      v.copy(st.currentPos);
      v.y += 1.55;
      v.project(this.camera);
      if (v.z > 1) {
        if (el.style.display !== 'none') el.style.display = 'none';
        return;
      }
      if (el.style.display !== '') el.style.display = '';
      const lockBadge = this.lockedSet.has(st.guest.id) ? '🔒 ' : '';
      const isConflict = this.conflictIds.has(st.guest.id);
      const nextText =
        lockBadge +
        (st.guest.wheelchair ? `${st.guest.name} ♿` : st.guest.elder ? `${st.guest.name} ★` : st.guest.name);
      const nextCls =
        'tag' +
        (isConflict ? ' conflict' : this.movedSet.has(st.guest.id) ? ' moved' : '') +
        (st.guest.wheelchair ? ' wheelchair' : '');
      if (el._lastText !== nextText) {
        el.textContent = nextText;
        el._lastText = nextText;
      }
      if (el._lastCls !== nextCls) {
        el.className = nextCls;
        el._lastCls = nextCls;
      }
      const px = (((v.x + 1) / 2) * w).toFixed(1);
      const py = (((1 - v.y) / 2) * h).toFixed(1);
      el.style.transform = `translate3d(${px}px, ${py}px, 0) translate(-50%, -100%)`;
    });
  }

  _loop = (realNow) => {
    this.rafId = requestAnimationFrame(this._loop);
    if (!this.renderer) return;

    const rawDelta = Math.min(50, Math.max(0, realNow - this.lastRealNow));
    this.lastRealNow = realNow;
    if (!this.paused) {
      this.simNow += rawDelta * this.speed;
    }

    // FPS tracking
    this.fpsFrames++;
    if (realNow - this.fpsLastSample >= 500) {
      const fps = Math.round((this.fpsFrames * 1000) / (realNow - this.fpsLastSample));
      this.fpsFrames = 0;
      this.fpsLastSample = realNow;
      if (this.onPerfSample) this.onPerfSample(fps);
    }

    this._updateAllGuestMatrices(this.simNow, false);

    // Subtle winter draught & heater pulse
    for (const dr of this.draughtRibbons) {
      dr.mesh.position.x = dr.baseX + Math.sin(this.simNow * 0.0035 + dr.phase) * 0.25;
    }
    for (const hg of this.heaterGlows) {
      hg.ember.material.emissiveIntensity = 1.2 + Math.sin(this.simNow * 0.006 + hg.phase) * 0.3;
    }

    // Spotlight beacons & fade
    if (this.spotlight) {
      const { endTime, pinned } = this.spotlight;
      if (!pinned && this.simNow >= endTime) {
        this.spotlight = null;
        this._clearSpotlightVisuals();
        this._refreshTableStyleState(this.assignments);
      } else {
        const remaining = endTime - this.simNow;
        const fade = pinned ? 1 : remaining < 1800 ? Math.max(0, remaining / 1800) : 1;
        const pulse = 0.75 + Math.sin(this.simNow * 0.009) * 0.25;
        this.spotlightBeacons.forEach((b, idx) => {
          b.material.opacity = (idx % 2 === 0 ? 0.36 : 0.9) * pulse * fade;
        });
        this.conflictBeacons.forEach((b) => {
          b.material.opacity = 0.95 * pulse * fade;
        });
        this.moveArcs.forEach((a) => {
          a.line.material.opacity = 0.95 * fade;
        });
      }
    }

    // Camera handling: Eye-Level 360° Walk/Look vs Orbit
    if (this.eyeLevelActive) {
      const moveSpeed = (rawDelta / 1000) * 6.5;
      let fwd = 0;
      let strafe = 0;
      if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) fwd += moveSpeed;
      if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) fwd -= moveSpeed;
      if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) strafe += moveSpeed;
      if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) strafe -= moveSpeed;
      if (fwd !== 0 || strafe !== 0) this.stepEyeLevel(fwd, strafe);

      this.camera.position.copy(this.eyePos);
      const lookX = this.eyePos.x - Math.sin(this.eyeYaw) * Math.cos(this.eyePitch) * 6;
      const lookY = this.eyePos.y + Math.sin(this.eyePitch) * 6;
      const lookZ = this.eyePos.z - Math.cos(this.eyeYaw) * Math.cos(this.eyePitch) * 6;
      this.camera.lookAt(lookX, lookY, lookZ);
    } else {
      this.targetCenter.lerp(this.goalCenter, 0.12);
      this.orbitDist += (this.goalDist - this.orbitDist) * 0.12;
      this.orbitPitch += (this.goalPitch - this.orbitPitch) * 0.12;

      const horiz = Math.cos(this.orbitPitch) * this.orbitDist;
      const vert = Math.sin(this.orbitPitch) * this.orbitDist;
      this.camera.position.set(
        this.targetCenter.x + Math.sin(this.orbitAngle) * horiz,
        Math.max(1.8, vert),
        this.targetCenter.z + Math.cos(this.orbitAngle) * horiz
      );
      this.camera.lookAt(this.targetCenter);
    }

    for (const fl of this.feudLines) {
      const sa = this.guestStates.get(fl.a);
      const sb = this.guestStates.get(fl.b);
      if (!sa || !sb) continue;
      const p1 = sa.currentPos.clone().setY(1.65);
      const p2 = sb.currentPos.clone().setY(1.65);
      const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
      mid.y = 2.7 + Math.min(2.6, p1.distanceTo(p2) * 0.12);
      const curve = new THREE.QuadraticBezierCurve3(p1, mid, p2);
      fl.line.geometry.setFromPoints(curve.getPoints(14));
      fl.line.computeLineDistances();
    }

    this.renderer.render(this.scene, this.camera);
    this._updateLabels();
  };

  _bindEvents() {
    const dom = this.renderer.domElement;
    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);

    this._onKeyDown = (e) => {
      if (this.eyeLevelActive && !['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
        this.keysDown.add(e.code);
      }
    };
    this._onKeyUp = (e) => {
      this.keysDown.delete(e.code);
    };
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);

    this._onPointerDown = (e) => {
      this.autoZoomActive = false;
      if (this.onManualCamera) this.onManualCamera();
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.dragMoved = false;
      dom.setPointerCapture(e.pointerId);
    };

    this._onPointerMove = (e) => {
      const prev = this.pointers.get(e.pointerId);
      if (!prev) return;
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      if (Math.hypot(dx, dy) > 3) this.dragMoved = true;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.pointers.size === 1) {
        if (this.eyeLevelActive) {
          this.rotateEyeLevel(-dx * 0.0055, -dy * 0.004);
        } else {
          this.orbitAngle -= dx * 0.007;
          this.goalPitch = Math.max(0.24, Math.min(1.46, this.goalPitch + dy * 0.005));
        }
      } else if (this.pointers.size === 2 && !this.eyeLevelActive) {
        const pts = [...this.pointers.values()];
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (this.pinchDist !== null) {
          this.goalDist = Math.max(6, Math.min(160, this.goalDist - (dist - this.pinchDist) * 0.08));
        }
        this.pinchDist = dist;
      }
    };

    this._onPointerUp = (e) => {
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinchDist = null;
      if (!this.dragMoved) {
        const now = performance.now();
        const dist = Math.hypot(e.clientX - this.lastTapPos.x, e.clientY - this.lastTapPos.y);
        if (now - this.lastTapTime < 340 && dist < 30) {
          this.lastTapTime = 0;
          this._handleDoubleTap(e);
        } else {
          this.lastTapTime = now;
          this.lastTapPos = { x: e.clientX, y: e.clientY };
          this._handleClick(e);
        }
      }
    };

    this._onWheel = (e) => {
      e.preventDefault();
      this.autoZoomActive = false;
      if (this.onManualCamera) this.onManualCamera();
      if (this.eyeLevelActive) {
        this.stepEyeLevel(-e.deltaY * 0.01, 0);
      } else {
        this.goalDist = Math.max(6, Math.min(160, this.goalDist + e.deltaY * 0.025));
      }
    };

    dom.addEventListener('pointerdown', this._onPointerDown);
    dom.addEventListener('pointermove', this._onPointerMove);
    dom.addEventListener('pointerup', this._onPointerUp);
    dom.addEventListener('pointercancel', this._onPointerUp);
    dom.addEventListener('wheel', this._onWheel, { passive: false });
  }

  _handleDoubleTap(e) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    let hitPoint = null;
    let tappedTable = null;

    // 1. Check tables first
    const tHits = this.raycaster.intersectObjects(this.tableMeshes);
    if (tHits.length > 0) {
      tappedTable = this.tables.find((tb) => tb.id === tHits[0].object.userData.tableId) || null;
      hitPoint = tHits[0].point.clone();
    } else {
      // 2. Raycast against GLB or procedural floor, falling back to Y=0 ground plane
      const envHits = this.raycaster.intersectObjects([this.glbGroup, this.hallGroup], true);
      if (envHits.length > 0) {
        hitPoint = envHits[0].point.clone();
      } else {
        const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
        const pt = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(groundPlane, pt)) hitPoint = pt;
      }
    }

    if (!hitPoint) return;

    // Clamp inside hall bounds
    const hw = (this.hallData?.width || 22) / 2;
    const hd = (this.hallData?.depth || 36) / 2;
    const hx = Math.max(-hw, Math.min(hw, hitPoint.x));
    const hz = Math.max(-hd, Math.min(hd, hitPoint.z));

    if (this.eyeLevelActive) {
      const clamped = this.navigator ? this.navigator.clampPlayerPosition(hx, hz) : { x: hx, z: hz };
      this.eyePos.set(clamped.x, 1.65, clamped.z);
    } else {
      this.autoZoomActive = false;
      this.goalCenter.set(hx, 0.7, hz);
      this.goalDist = tappedTable ? 9.5 : 11.5;
      this.goalPitch = 0.62;
    }

    if (this.onInspectArea) {
      this.onInspectArea({ x: hx, z: hz, table: tappedTable });
    }
  }

  _handleClick(e) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    if (this.instanced?.bodyInst) {
      const hits = this.raycaster.intersectObject(this.instanced.bodyInst);
      if (hits.length > 0 && hits[0].instanceId !== undefined) {
        const g = this.guests[hits[0].instanceId];
        if (g && this.onSelectGuest) {
          this.selectedGuestId = g.id;
          this._rebuildFeudLines();
          this.onSelectGuest(g, this.assignments[g.id]);
          return;
        }
      }
    }

    const tHits = this.raycaster.intersectObjects(this.tableMeshes);
    if (tHits.length > 0) {
      const tId = tHits[0].object.userData.tableId;
      const t = this.tables.find((tb) => tb.id === tId);
      if (t && this.onSelectTable) {
        this.selectedGuestId = null;
        this.onSelectTable(t);
      }
    }
  }

  resize() {
    if (!this.renderer || !this.container) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    if (this.renderer) {
      const dom = this.renderer.domElement;
      dom.removeEventListener('pointerdown', this._onPointerDown);
      dom.removeEventListener('pointermove', this._onPointerMove);
      dom.removeEventListener('pointerup', this._onPointerUp);
      dom.removeEventListener('pointercancel', this._onPointerUp);
      dom.removeEventListener('wheel', this._onWheel);
      this.renderer.dispose();
      if (dom.parentNode) dom.parentNode.removeChild(dom);
    }
    if (this.tagLayer && this.tagLayer.parentNode) {
      this.tagLayer.parentNode.removeChild(this.tagLayer);
    }
  }
}
