/**
 * Presets for:
 * 1) Mini Demo (4 tables x 5 chairs = 20 seats, starts with 11 seated + arrivals)
 * 2) 400-Seat Winter Hall (50 tables x 8 chairs = 400 seats, starts with 150 seated + arrival waves)
 */

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST_F = [
  'Ananya', 'Meera', 'Kavita', 'Priya', 'Sunita', 'Rekha', 'Nandini', 'Pooja',
  'Shreya', 'Asha', 'Lata', 'Geeta', 'Ritu', 'Divya', 'Sneha', 'Radha',
];
const FIRST_M = [
  'Rohan', 'Amit', 'Suresh', 'Ramesh', 'Vikash', 'Nikhil', 'Siddharth', 'Harish',
  'Prakash', 'Karan', 'Manish', 'Vivek', 'Rajesh', 'Deepak', 'Varun', 'Alok',
];
const SURNAMES = [
  'Sharma', 'Kapoor', 'Mehta', 'Verma', 'Gupta', 'Malhotra', 'Bhatia', 'Nair',
  'Joshi', 'Chopra', 'Khanna', 'Agarwal', 'Patel', 'Singhania', 'Reddy', 'Iyer',
];

export function createMiniDemoPreset() {
  // Exact 3-Table Demo Case from the problem brief:
  // Table A (warm, 0 free): Uncle 1, Dadi, Dada, Anu (helper)
  // Table B (1 free): Uncle 2, Rel B1, Rel B2
  // Table C (2 free): Friend 1, Friend 2
  const tables = [
    { id: 'TA', label: 'Table A (Warm)', capacity: 4, x: -3.6, z: -2.0, accessible: false, warm: true, nearDraught: false, nearSpeaker: false },
    { id: 'TB', label: 'Table B (Ramp)', capacity: 4, x: 3.6, z: -2.0, accessible: true, warm: false, nearDraught: false, nearSpeaker: false },
    { id: 'TC', label: 'Table C', capacity: 4, x: 0.0, z: 2.8, accessible: false, warm: false, nearDraught: false, nearSpeaker: false },
  ];

  const guests = [
    { id: 'uncle1', name: 'Uncle 1', side: 'groom', familyId: null, elder: false, wantsWarm: false, wheelchair: false, woman: false },
    { id: 'dadi', name: 'Dadi', side: 'bride', familyId: 'FAM_GP', elder: true, wantsWarm: true, wheelchair: false, woman: true },
    { id: 'dada', name: 'Dada', side: 'bride', familyId: 'FAM_GP', elder: true, wantsWarm: true, wheelchair: false, woman: false },
    { id: 'anu', name: 'Anu (Helper)', side: 'bride', familyId: 'FAM_GP', elder: false, wantsWarm: true, wheelchair: false, helperForId: 'dadi', woman: true },
    { id: 'uncle2', name: 'Uncle 2', side: 'groom', familyId: null, elder: false, wantsWarm: false, wheelchair: false, woman: false },
    { id: 'relb1', name: 'Rel B1', side: 'groom', familyId: 'FAM_RELB', elder: false, wantsWarm: false, wheelchair: false, woman: true },
    { id: 'relb2', name: 'Rel B2', side: 'groom', familyId: 'FAM_RELB', elder: false, wantsWarm: false, wheelchair: false, woman: false },
    { id: 'friend1', name: 'Friend 1', side: 'friends', familyId: null, elder: false, wantsWarm: false, wheelchair: false, woman: true },
    { id: 'friend2', name: 'Friend 2', side: 'friends', familyId: null, elder: false, wantsWarm: false, wheelchair: false, woman: false },
  ];

  const initialAssignments = {
    uncle1: 'TA',
    dadi: 'TA',
    dada: 'TA',
    anu: 'TA',
    uncle2: 'TB',
    relb1: 'TB',
    relb2: 'TB',
    friend1: 'TC',
    friend2: 'TC',
  };

  // Late family of 3 (triggers Option 1: 0 moves / split 2+1 vs Option 2: 1 move / together at Table C)
  const lateFamily = [
    { id: 'lf1', name: 'Late Dad', side: 'friends', familyId: 'FAM_LATE3', elder: false, wantsWarm: false, wheelchair: false, woman: false },
    { id: 'lf2', name: 'Late Mom', side: 'friends', familyId: 'FAM_LATE3', elder: false, wantsWarm: false, wheelchair: false, woman: true },
    { id: 'lf3', name: 'Late Child', side: 'friends', familyId: 'FAM_LATE3', elder: false, wantsWarm: false, wheelchair: false, isChild: true, woman: false },
  ];

  const arrivalPool = [
    { id: 'lakshmi', name: 'Lakshmi (WC)', side: 'bride', familyId: null, elder: false, wantsWarm: false, wheelchair: true, woman: true },
  ];

  const arrivalParties = [
    { label: 'Lakshmi (Wheelchair)', guests: arrivalPool },
  ];

  return {
    planId: 'demo-case-3-tables',
    title: 'Demo Case (3 Tables)',
    hall: { width: 14, depth: 13 },
    tables,
    guests,
    initialAssignments,
    arrivalPool,
    arrivalParties,
    waveSize: 1,
    lateFamily,
    rules: { feuds: [['uncle1', 'uncle2']] },
  };
}

export function createShaadi400Preset() {
  const rand = mulberry32(20261220);

  // 50 identical round tables x 8 chairs = 400 seats in a symmetric 60.5m x 99m banquet hall (2.75x GLB)
  // Clean uniform grid: 5 rows x 5 columns per wing (25 left + 25 right = 50 tables)
  // Exact spacing: 5.35m X column pitch, 10.5m Z row pitch, wide 10.2m central carpet aisle
  const tables = [];
  const cols = [-26.5, -21.15, -15.8, -10.45, -5.1, 5.1, 10.45, 15.8, 21.15, 26.5];
  const rows = [-19.0, -8.5, 2.0, 12.5, 23.0];
  let idx = 0;

  for (let rz = 0; rz < rows.length; rz++) {
    for (let cx = 0; cx < cols.length; cx++) {
      idx++;
      const x = cols[cx];
      const z = rows[rz];
      const warm = rz === 0; // Front row nearest Mandap heaters: 10 warm tables (80 seats)
      const accessible = !warm && rz >= 1 && rz <= 3 && Math.abs(x) === 5.1; // Inner aisle: 6 ramp tables (48 seats)
      const nearDraught = !warm && rz >= 1 && rz <= 3 && Math.abs(x) === 26.5; // Outer side walls: 6 draught tables
      const nearSpeaker = rz === 4; // Rear row near porch/speakers: 10 speaker tables
      tables.push({
        id: `T${String(idx).padStart(2, '0')}`,
        label: accessible
          ? `Ramp Table ${idx}`
          : warm
          ? `Heater Table ${idx}`
          : nearSpeaker
          ? `Speaker Table ${idx}`
          : nearDraught
          ? `Draught Table ${idx}`
          : `Dining Table ${idx}`,
        capacity: 8,
        x,
        z,
        seatRadius: 1.26,
        accessible,
        warm,
        nearDraught,
        nearSpeaker,
        builtInGlb: false,
      });
    }
  }

  // Generate 392-guest roster, split into:
  // - initialGuests (300 already seated so empty tables auto-collapse & space is clear!)
  // - arrivalPool (92 arriving guests in waves of +46)
  const allGuests = [];
  const sides = ['bride', 'groom', 'friends'];
  let gCounter = 1;

  const makeGuest = (opts = {}) => {
    const id = `G${String(gCounter++).padStart(3, '0')}`;
    const woman = opts.woman ?? rand() > 0.5;
    const fname = woman
      ? FIRST_F[Math.floor(rand() * FIRST_F.length)]
      : FIRST_M[Math.floor(rand() * FIRST_M.length)];
    const surname = opts.surname || SURNAMES[Math.floor(rand() * SURNAMES.length)];
    return {
      id,
      name: opts.name || `${fname} ${surname}`,
      side: opts.side || sides[Math.floor(rand() * sides.length)],
      familyId: opts.familyId || null,
      elder: Boolean(opts.elder),
      wantsWarm: Boolean(opts.elder || opts.wantsWarm),
      wheelchair: Boolean(opts.wheelchair),
      helperForId: opts.helperForId || null,
      woman,
    };
  };

  // 10 wheelchair guests
  for (let i = 0; i < 10; i++) {
    allGuests.push(makeGuest({ wheelchair: true, side: i % 2 === 0 ? 'bride' : 'groom' }));
  }

  // 20 grandparent + helper pairs (40 guests)
  for (let i = 0; i < 20; i++) {
    const surname = SURNAMES[i % SURNAMES.length];
    const side = i % 2 === 0 ? 'bride' : 'groom';
    const fam = `FAM_GP_${i + 1}`;
    const elder = makeGuest({
      elder: true,
      surname,
      side,
      familyId: fam,
      name: `${i % 2 === 0 ? 'Dadi' : 'Nana'} ${surname}`,
      woman: i % 2 === 0,
    });
    const helper = makeGuest({
      surname,
      side,
      familyId: fam,
      helperForId: elder.id,
      wantsWarm: true,
    });
    allGuests.push(elder, helper);
  }

  // Families competing for warm tables
  let famNum = 1;
  while (allGuests.length < 280) {
    const size = 3 + Math.floor(rand() * 4);
    const surname = SURNAMES[famNum % SURNAMES.length];
    const side = sides[famNum % 3];
    const familyId = `FAM_${famNum++}`;
    const famWantsWarm = famNum % 2 === 0;
    for (let k = 0; k < size && allGuests.length < 280; k++) {
      allGuests.push(makeGuest({ surname, side, familyId, elder: false, wantsWarm: famWantsWarm }));
    }
  }

  while (allGuests.length < 392) {
    if (rand() > 0.45 && allGuests.length <= 390) {
      const surname = SURNAMES[famNum % SURNAMES.length];
      const familyId = `FAM_${famNum++}`;
      const side = sides[famNum % 3];
      allGuests.push(makeGuest({ surname, side, familyId, woman: false, wantsWarm: rand() > 0.5 }));
      allGuests.push(makeGuest({ surname, side, familyId, woman: true, wantsWarm: rand() > 0.5 }));
    } else {
      allGuests.push(makeGuest({ wantsWarm: rand() > 0.6 }));
    }
  }

  // Feuds across guests (including named non-helper uncles)
  const assistedIds = new Set(allGuests.map((g) => g.helperForId).filter(Boolean));
  const feuds = [];
  const uncleA = allGuests.find((g) => !g.wheelchair && !g.elder && !g.helperForId && !assistedIds.has(g.id));
  const uncleB = allGuests.find(
    (g, i) =>
      i > 60 &&
      !g.wheelchair &&
      !g.elder &&
      !g.helperForId &&
      !assistedIds.has(g.id) &&
      g.familyId !== uncleA?.familyId
  );
  if (uncleA && uncleB) {
    uncleA.name = 'Ramesh Uncle';
    uncleB.name = 'Suresh Uncle';
    feuds.push({ a: uncleA.id, b: uncleB.id, level: 'far-apart' });
  }
  for (let i = 0; i < 22; i++) {
    const ga = allGuests[Math.floor(rand() * allGuests.length)];
    const gb = allGuests[Math.floor(rand() * allGuests.length)];
    if (ga.id !== gb.id && (!ga.familyId || ga.familyId !== gb.familyId)) {
      feuds.push([ga.id, gb.id]);
    }
  }

  // Start near-final at 376/400 guests (with empty reserve tables clearly visible in bare slate)
  // Group remaining 16 guests into natural small arriving parties (2-4 per family/party)
  const initialGuests = allGuests.slice(0, 376);
  const tail = allGuests.slice(376);
  const arrivalParties = [];
  const byFam = new Map();
  tail.forEach((g) => {
    const key = g.familyId || g.id;
    if (!byFam.has(key)) byFam.set(key, []);
    byFam.get(key).push(g);
  });
  for (const [k, members] of byFam.entries()) {
    arrivalParties.push({
      label: members.length > 1 ? `${members[0].name.split(' ')[1] || k} Family (${members.length})` : members[0].name,
      guests: members,
    });
  }

  // Divorced parents scenario (separate close-family head tables with remarried spouses + equal Mandap sightlines)
  const divorcedParentsGuests = [
    { id: 'DP_MOM', name: 'Bride Mom (Meenakshi)', side: 'bride', familyId: 'FAM_BRIDE_MOM', elder: false, wantsWarm: true, wheelchair: false, woman: true },
    { id: 'DP_MOM_SP', name: 'Step-Dad (Sanjay)', side: 'bride', familyId: 'FAM_BRIDE_MOM', elder: false, wantsWarm: true, wheelchair: false, woman: false },
    { id: 'DP_DAD', name: 'Bride Dad (Harish)', side: 'bride', familyId: 'FAM_BRIDE_DAD', elder: false, wantsWarm: true, wheelchair: false, woman: false },
    { id: 'DP_DAD_SP', name: 'Step-Mom (Rekha)', side: 'bride', familyId: 'FAM_BRIDE_DAD', elder: false, wantsWarm: true, wheelchair: false, woman: true },
  ];

  // Late 4-person Bansal family RSVP (392 base + 4 late + 4 divorced parents = exact 400/400)
  const lateFamily = [
    { id: 'G901', name: 'Bansal Dada', side: 'groom', familyId: 'FAM_LATE_BANSAL', elder: true, wantsWarm: true, wheelchair: false, woman: false },
    { id: 'G902', name: 'Bansal Dadi', side: 'groom', familyId: 'FAM_LATE_BANSAL', elder: true, wantsWarm: true, wheelchair: false, woman: true },
    { id: 'G903', name: 'Lakshmi Bua', side: 'groom', familyId: 'FAM_LATE_BANSAL', elder: false, wantsWarm: false, wheelchair: true, woman: true },
    { id: 'G904', name: 'Riya Bansal', side: 'groom', familyId: 'FAM_LATE_BANSAL', elder: false, wantsWarm: true, wheelchair: false, woman: true },
  ];

  return {
    planId: 'winter-shaadi-400',
    title: '400-Seat Winter Hall',
    hall: { width: 60.5, depth: 99 },
    tables,
    guests: initialGuests,
    arrivalPool: tail,
    arrivalParties,
    waveSize: 4,
    lateFamily,
    divorcedParentsGuests,
    rules: { feuds },
  };
}
