// Concept animation v2 (target scenario, standalone for concept.html — original concept3d.js untouched).
// World uses ROS axes (x forward, y left, z up) inside `root`.
// Additions over v1:
//   - Timed visual overlays (no permanent orange circles under people):
//       1) Static Nav2 inflation zones around tables/bins + subtle MPPI trajectory fan at trip start (~3 s).
//       2) Dual-arm shared middle strip highlight (MID = 0.12 m) when an arm enters the shared zone.
//       3) Highlight ring on the newly dropped bottle at Table A during re-scan.
//       4) Re-timed pedestrian p2 crossing directly into the car's nominal corridor path, triggering
//          2D LiDAR rays, dynamic local_costmap inflation zone, blocked nominal path marker,
//          MPPI-style candidate arcs, slowdown, and a visible 1.05 m detour around the person.
//       5) Bin rim highlight + outward-swing note at the recycling stations (S1-S3).
//   - Optional playback controls (#cxctrl). No text inside the 3D view (HUD pill / overlay labels are switched off).
(function () {
  var wrap = document.getElementById('cx3d');
  if (!wrap || !window.THREE || !window.TM12) return;
  var K = window.TM12;
  var W = wrap.clientWidth || 1420, H = wrap.clientHeight || 560;
  var renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setSize(W, H); renderer.setClearColor(0xf3f6f4);
  wrap.insertBefore(renderer.domElement, wrap.firstChild);
  var scene = new THREE.Scene(); scene.fog = new THREE.Fog(0xf3f6f4, 12, 30);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8f9895, 0.8));
  var sun = new THREE.DirectionalLight(0xffffff, 0.6); sun.position.set(-3, 7, 4); scene.add(sun);
  var view = new THREE.PerspectiveCamera(34, W / H, 0.05, 80);
  var root = new THREE.Group(); root.rotation.x = -Math.PI / 2; scene.add(root);

  // ---------- helpers ----------
  var C = { plastic: 0x3d8fd6, metal: 0xd9453b, paper: 0xe0812b }, NAME = { plastic: '塑膠', metal: '金屬', paper: '紙類' };
  var hex = function (c) { return '#' + c.toString(16).padStart(6, '0'); };
  var V = function (x, y, z) { return new THREE.Vector3(x, y, z); };
  function lam(c, o) { var m = new THREE.MeshLambertMaterial({ color: c }); if (o != null) { m.transparent = true; m.opacity = o; } return m; }
  function mesh(g, c, o) { return new THREE.Mesh(g, lam(c, o)); }
  function box(w, d, h, c, o) { return mesh(new THREE.BoxGeometry(w, d, h), c, o); }
  function cylZ(r1, r2, h, c, o) { var g = new THREE.CylinderGeometry(r1, r2, h, 28); g.rotateX(Math.PI / 2); return mesh(g, c, o); }
  function at(m, x, y, z) { m.position.set(x, y, z); return m; }
  function edges(m, c, o) { m.add(new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 30), new THREE.LineBasicMaterial({ color: c || 0x1d2421, transparent: true, opacity: o == null ? 0.3 : o }))); return m; }
  function shadow(r, o) { return at(new THREE.Mesh(new THREE.CircleGeometry(r, 32), new THREE.MeshBasicMaterial({ color: 0, transparent: true, opacity: o, depthWrite: false })), 0, 0, 0.004); }
  function label(text, color, size) {
    var cv = document.createElement('canvas'), s = 2; cv.width = 512 * s; cv.height = 128 * s;
    var g = cv.getContext('2d'); g.font = '900 ' + 64 * s + 'px "Noto Sans TC","Microsoft JhengHei",sans-serif';
    var w = g.measureText(text).width + 48 * s, x0 = (cv.width - w) / 2; g.fillStyle = 'rgba(255,255,255,.92)';
    g.beginPath(); if (g.roundRect) g.roundRect(x0, 16 * s, w, 96 * s, 48 * s); else g.rect(x0, 16 * s, w, 96 * s); g.fill();
    g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, cv.width / 2, 66 * s);
    var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), depthTest: false, transparent: true }));
    sp.scale.set(size * 4, size, 1); sp.renderOrder = 10; return sp;
  }
  function roundedRectShape(hx, hy, r) {
    var s = new THREE.Shape();
    s.moveTo(-hx + r, -hy);
    s.lineTo(hx - r, -hy); s.quadraticCurveTo(hx, -hy, hx, -hy + r);
    s.lineTo(hx, hy - r); s.quadraticCurveTo(hx, hy, hx - r, hy);
    s.lineTo(-hx + r, hy); s.quadraticCurveTo(-hx, hy, -hx, hy - r);
    s.lineTo(-hx, -hy + r); s.quadraticCurveTo(-hx, -hy, -hx + r, -hy);
    return s;
  }
  function roundPad(hx, hy, r, col, z) {
    var geo = new THREE.ShapeGeometry(roundedRectShape(hx + r, hy + r, r), 12);
    var mat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0, depthWrite: false });
    var m = new THREE.Mesh(geo, mat); m.position.z = z;
    var edgePts = roundedRectShape(hx + r, hy + r, r).getPoints(36).map(function (p) { return V(p.x, p.y, 0.002); });
    var eMat = new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0, depthWrite: false });
    var line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(edgePts), eMat);
    m.add(line);
    m.userData = { mat: mat, eMat: eMat };
    return m;
  }
  var ease = function (u) { u = Math.max(0, Math.min(1, u)); return u * u * (3 - 2 * u); };
  function windowFade(t, t0, t1, fadeIn, fadeOut) {
    if (t <= t0 || t >= t1) return 0;
    var fi = fadeIn == null ? 0.35 : fadeIn, fo = fadeOut == null ? 0.45 : fadeOut;
    var a = fi > 0 ? ease((t - t0) / fi) : 1;
    var b = fo > 0 ? ease((t1 - t) / fo) : 1;
    return Math.min(a, b);
  }
  var wrapA = function (a) { return Math.atan2(Math.sin(a), Math.cos(a)); };
  function M4(a) { var m = new THREE.Matrix4(); m.set.apply(m, a); return m; }
  function poseM(x, y, yaw) { return new THREE.Matrix4().makeRotationZ(yaw).setPosition(x, y, 0); }
  var rng = (function () { var s = 7; return function () { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; })();
  function ry3(a) { var c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; }
  function m3(a, b) { var r = []; for (var i = 0; i < 3; i++) for (var j = 0; j < 3; j++) { var s = 0; for (var k = 0; k < 3; k++) s += a[i * 3 + k] * b[k * 3 + j]; r.push(s); } return r; }

  // ---------- floor ----------
  root.add(mesh(new THREE.PlaneGeometry(60, 60), 0xe6e9e7));
  var grid = new THREE.GridHelper(18, 36, 0xcfd5d2, 0xd9dedb); grid.rotation.x = Math.PI / 2; grid.position.z = 0.002; root.add(grid);

  // ---------- car ----------
  var DECK = 0.45, TOOL = 0.17, OPEN = 0.085;
  var car = new THREE.Group(); root.add(car);
  car.add(shadow(0.66, 0.16));
  car.add(at(edges(box(0.9, 0.7, 0.36, 0xc3c8cb)), 0, 0, 0.24));
  car.add(at(box(0.86, 0.66, 0.07, 0x2c3130), 0, 0, 0.045));
  car.add(at(edges(box(0.92, 0.72, 0.03, 0x9ea4a7)), 0, 0, DECK - 0.015));
  car.add(at(box(0.04, 0.6, 0.12, 0x2c3130), 0.46, 0, 0.17));
  var LIDAR_POS = V(0.47, -0.277, 0.33);
  car.add(at(cylZ(0.05, 0.05, 0.07, 0x1d2421), LIDAR_POS.x, LIDAR_POS.y, LIDAR_POS.z));
  car.add(at(box(0.03, 0.09, 0.025, 0xf2f4f3), 0.475, -0.09, 0.33));

  // ---------- arms ----------
  var DK = 0x2c3130, LINKCOL = [0x5d6468, 0x6b7378, 0xdfe2e3, 0xdfe2e3, 0x6b7378, 0x6b7378, 0x5d6468];
  var GEO = (window.TM12_MESH || []).map(function (m) {
    var raw = atob(m.b64), u8 = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) u8[i] = raw.charCodeAt(i);
    var q = new Int16Array(u8.buffer), p = new Float32Array(q.length);
    for (var k = 0; k < q.length; k++) { var j = k % 3; p[k] = m.min[j] + (q[k] + 32768) / 65535 * (m.max[j] - m.min[j]); }
    var g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.computeVertexNormals(); return g;
  });
  var CAM_TCP = [0.0455, -0.0615, -0.124];
  function makeArm(name, x, yawDeg) {
    var a = { name: name, mount: K.xyzrpy(x, 0.17, DECK, 0, 0, yawDeg * Math.PI / 180), links: [], segs: [], gsegs: [], t: 0, g: OPEN };
    for (var i = 0; i < 7; i++) {
      var g = new THREE.Group(); g.matrixAutoUpdate = false; car.add(g); a.links.push(g);
      if (GEO[i]) g.add(new THREE.Mesh(GEO[i], lam(LINKCOL[i])));
    }
    var L6 = a.links[6];
    L6.add(at(cylZ(0.0375, 0.0375, 0.014, DK), 0, 0, 0.007));
    L6.add(at(edges(box(0.09, 0.065, 0.09, DK), 0x000000, 0.25), 0, 0, 0.059));
    a.f1 = box(0.018, 0.024, 0.062, 0x15181a); a.f2 = box(0.018, 0.024, 0.062, 0x15181a); L6.add(a.f1); L6.add(a.f2);
    a.f1.position.z = a.f2.position.z = TOOL - 0.027;
    a.cam = new THREE.Group(); a.cam.position.set(CAM_TCP[0], CAM_TCP[1], TOOL + CAM_TCP[2]); a.cam.rotation.z = Math.PI; L6.add(a.cam);
    // CAM_TCP is the depth origin (left IR imager); the D4xx body centre is 17.5 mm from it along the baseline
    a.cam.add(at(edges(box(0.09, 0.025, 0.025, 0xa9b0b3), 0x000000, 0.3), -0.0175, 0, 0));
    a.cam.add(at(cylZ(0.006, 0.006, 0.004, 0x15181a), 0, 0, 0.0135));   // lens at the depth origin, looking along +z
    var br = Math.hypot(CAM_TCP[0], CAM_TCP[1]), bracket = box(br, 0.02, 0.008, 0x3b4441);   // bracket from the flange to the camera
    bracket.position.set(CAM_TCP[0] / 2, CAM_TCP[1] / 2, TOOL + CAM_TCP[2] - 0.0165); bracket.rotation.z = Math.atan2(CAM_TCP[1], CAM_TCP[0]); L6.add(bracket);
    return a;
  }
  var F = makeArm('F', 0.25, 166.9), B = makeArm('B', -0.25, 13.1), ARMS = [F, B];

  // ---------- basket shelf & buckets ----------
  var BY = { plastic: -0.43, metal: -0.545, paper: -0.66 }, BX = 0.33, BKL = 0.24, BKW = 0.1, BKH = 0.13, BKZ = 0.42, HB = 0.2;
  car.add(at(edges(box(0.92, 0.38, 0.025, 0x9ea4a7)), 0, -0.545, BKZ - 0.0125));
  [-0.42, 0, 0.42].forEach(function (x) { car.add(at(box(0.03, 0.36, 0.03, 0x6f777a), x, -0.54, BKZ - 0.04)); });
  var BK = { F: {}, B: {} };
  ['F', 'B'].forEach(function (an) { var s = an === 'F' ? 1 : -1; Object.keys(BY).forEach(function (k) {
    var g = new THREE.Group(); g.matrixAutoUpdate = false; car.add(g);
    var wm = lam(0xf4f6f5), cm = lam(C[k]);
    function part(w, d, h, x, y, z, m, e) { var p = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), m); p.position.set(x, y, z); g.add(e ? edges(p, 0x1d2421, 0.25) : p); }
    part(BKL, BKW, 0.01, 0, 0, 0.005, lam(0xdfe3e1));
    part(BKL, 0.006, BKH, 0, BKW / 2, BKH / 2, wm, 1); part(BKL, 0.006, BKH, 0, -BKW / 2, BKH / 2, wm, 1);
    part(0.006, BKW, BKH, BKL / 2, 0, BKH / 2, wm, 1); part(0.006, BKW, BKH, -BKL / 2, 0, BKH / 2, wm, 1);
    part(BKL + 0.008, 0.01, 0.016, 0, BKW / 2, BKH, cm); part(BKL + 0.008, 0.01, 0.016, 0, -BKW / 2, BKH, cm);
    part(0.008, BKW + 0.008, 0.016, BKL / 2, 0, BKH, cm); part(0.008, BKW + 0.008, 0.016, -BKL / 2, 0, BKH, cm);
    part(0.016, BKW, 0.016, 0, 0, HB, lam(DK)); [-1, 1].forEach(function (q) { part(0.01, 0.01, HB - BKH, 0, q * BKW / 2, (HB + BKH) / 2, lam(DK)); });
    var home = new THREE.Matrix4().makeTranslation(s * BX, BY[k], BKZ);
    BK[an][k] = { g: g, home: home, n: 0, carry: [] };
  }); });
  function bkMat(b, t, fr) {
    for (var i = 0; i < b.carry.length; i++) { var c = b.carry[i]; if (t >= c.t0 && t < c.t1) return M4((fr || K.fk(qAt(c.arm, t), c.arm.mount, TOOL))[7]).multiply(c.H); }
    return b.home;
  }

  // ---------- stops ----------
  var STOP = {
    dock: { x: -4.6, y: -2.0, yaw: 0, name: '充電座' },
    A: { x: -3.0, y: 1.3, yaw: 0, name: 'A' }, B: { x: 0.7, y: 1.9, yaw: 0, name: 'B' }, C: { x: 4.1, y: 0.1, yaw: Math.PI / 2, name: 'C' },
    S1: { x: -0.6, y: -3.4, yaw: 0 }, S2: { x: 0.9, y: -3.4, yaw: 0 }, S3: { x: 2.4, y: -3.4, yaw: 0 }
  };
  Object.keys(STOP).forEach(function (k) { STOP[k].M = poseM(STOP[k].x, STOP[k].y, STOP[k].yaw); });
  function marker(st, text, h) {
    var ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.61, 48), new THREE.MeshBasicMaterial({ color: 0x1f7a55, transparent: true, opacity: 0.45, depthWrite: false }));
    root.add(at(ring, st.x, st.y, 0.006));
    var lb = label(text, '#1f7a55', 0.26); root.add(at(lb, st.x + (st === STOP.dock ? -1.15 : 0), st.y, h)); st.lb = lb;
  }
  ['dock', 'A', 'B', 'C'].forEach(function (k) { marker(STOP[k], STOP[k].name, k === 'dock' ? 0.6 : 1.75); });

  // simplified charging dock behind STOP.dock (car back is at x = -5.05 when docked)
  var dockG = new THREE.Group(); dockG.position.set(STOP.dock.x, STOP.dock.y, 0); root.add(dockG);
  var bayMat = new THREE.LineBasicMaterial({ color: 0x1f7a55, transparent: true, opacity: 0.55 });
  var bayPts = [V(-0.66, -0.82, 0.009), V(0.58, -0.82, 0.009), V(0.58, 0.48, 0.009), V(-0.66, 0.48, 0.009), V(-0.66, -0.82, 0.009)];
  dockG.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(bayPts), bayMat));
  // low floor dock, about 20 cm tall; contacts at bumper height facing the car's back
  dockG.add(at(box(0.30, 0.66, 0.02, 0x4b5652), -0.70, 0, 0.01));                    // base plate
  dockG.add(at(edges(box(0.16, 0.50, 0.18, 0x3b4441), 0x1d2421, 0.3), -0.72, 0, 0.11)); // body
  dockG.add(at(box(0.04, 0.08, 0.05, 0x9ea4a7), -0.62, -0.13, 0.12));               // contact pad L
  dockG.add(at(box(0.04, 0.08, 0.05, 0x9ea4a7), -0.62, 0.13, 0.12));                // contact pad R
  var chargeLedMat = new THREE.MeshBasicMaterial({ color: 0x26c281 });
  dockG.add(at(new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.26, 0.025), chargeLedMat), -0.636, 0, 0.17));
  var chargeRingMat = new THREE.MeshBasicMaterial({ color: 0x26c281, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
  var chargeRing = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.72, 48), chargeRingMat);
  chargeRing.position.set(0, 0, 0.01); dockG.add(chargeRing);

  // ---------- static inflation zones (global_costmap inflation_radius ≈ 0.5 m; shown briefly at trip start) ----------
  var STATIC_INF = [];
  var TOP = 0.76, TBY = 0.95;
  var MID = 0.12;
  var SHARED_STRIP = {};
  function table(st) {
    var g = new THREE.Group(); g.applyMatrix4(st.M.clone().multiply(new THREE.Matrix4().makeTranslation(0, TBY, 0))); root.add(g);
    g.add(at(edges(box(1.3, 0.62, 0.04, 0x2f3432)), 0, 0, TOP - 0.02));
    g.add(at(box(1.32, 0.64, 0.3, 0x2f3432), 0, 0, TOP - 0.19));
    [[-0.6, -0.26], [0.6, -0.26], [-0.6, 0.26], [0.6, 0.26]].forEach(function (q) { g.add(at(box(0.04, 0.04, TOP - 0.34, 0x5b615e), q[0], q[1], (TOP - 0.34) / 2)); });
    g.add(shadow(0.8, 0.08));
    var inf = roundPad(0.66, 0.32, 0.45, 0xe0812b, 0.007); g.add(inf); STATIC_INF.push(inf);
    // timed shared-zone overlay strip on table top
    var strip = new THREE.Group();
    var sm = new THREE.MeshBasicMaterial({ color: 0xe0812b, transparent: true, opacity: 0, depthWrite: false });
    var sf = new THREE.Mesh(new THREE.PlaneGeometry(MID * 2, 0.62), sm); sf.position.z = TOP + 0.005; strip.add(sf);
    var bm = new THREE.LineBasicMaterial({ color: 0xe0812b, transparent: true, opacity: 0, depthWrite: false });
    var bp = [V(-MID, -0.31, TOP + 0.007), V(MID, -0.31, TOP + 0.007), V(MID, 0.31, TOP + 0.007), V(-MID, 0.31, TOP + 0.007), V(-MID, -0.31, TOP + 0.007)];
    strip.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(bp), bm));
    var slb = label('共享區・輪流夾取', '#c26518', 0.14); slb.position.set(0, 0, TOP + 0.42); slb.material.opacity = 0; slb.visible = false;
    g.add(strip);
    SHARED_STRIP[st.name] = { g: strip, sm: sm, bm: bm, lb: slb };
  }
  table(STOP.A); table(STOP.B); table(STOP.C);

  // recycling bins on the car's left at S1..S3
  var BIN = {}, BINY = 0.8, BH = 0.5;
  [['plastic', 'S1'], ['metal', 'S2'], ['paper', 'S3']].forEach(function (e) {
    var k = e[0], st = STOP[e[1]], g = new THREE.Group();
    g.applyMatrix4(st.M.clone().multiply(new THREE.Matrix4().makeTranslation(0, BINY, 0))); root.add(g);
    var m = lam(C[k]);
    [[1.3, 0.02, BH, 0, 0.23, BH / 2], [1.3, 0.02, BH, 0, -0.23, BH / 2], [0.02, 0.48, BH, 0.64, 0, BH / 2], [0.02, 0.48, BH, -0.64, 0, BH / 2], [1.3, 0.48, 0.02, 0, 0, 0.01]].forEach(function (s) {
      var w = new THREE.Mesh(new THREE.BoxGeometry(s[0], s[1], s[2]), m); w.position.set(s[3], s[4], s[5]); g.add(edges(w, 0x1d2421, 0.22));
    });
    g.add(shadow(0.6, 0.08));
    g.add(at(label(NAME[k], hex(C[k]), 0.16), 0, 0.15, BH + 0.22));
    var inf = roundPad(0.65, 0.24, 0.45, 0xe0812b, 0.007); g.add(inf); STATIC_INF.push(inf);
    // timed bin rim highlight while dumping into this bin
    var rimPts = [V(-0.67, -0.26, BH + 0.015), V(0.67, -0.26, BH + 0.015), V(0.67, 0.26, BH + 0.015), V(-0.67, 0.26, BH + 0.015), V(-0.67, -0.26, BH + 0.015)];
    var rimMat = new THREE.LineBasicMaterial({ color: C[k], transparent: true, opacity: 0, depthWrite: false });
    var rim = new THREE.Line(new THREE.BufferGeometry().setFromPoints(rimPts), rimMat); g.add(rim);
    BIN[k] = { g: g, n: 0, rimMat: rimMat };
  });
  var stLb = label('回收站', '#1f7a55', 0.26); root.add(at(stLb, STOP.S2.x, STOP.S2.y + 1.5, 1.5)); STOP.S2.lb = stLb;

  // ---------- items ----------
  var KIND = {
    bottle: { type: 'plastic', r: 0.034, h: 0.2, col: 0xbfe0f2, op: 0.85 },
    cup: { type: 'plastic', r: 0.042, r2: 0.03, h: 0.11, col: 0xeef4f8, op: 0.92 },
    can: { type: 'metal', r: 0.033, h: 0.122, col: 0xd9453b },
    can2: { type: 'metal', r: 0.033, h: 0.122, col: 0xc9ced1 },
    carton: { type: 'paper', box: [0.05, 0.07, 0.13], col: 0xf2b46b },
    carton2: { type: 'paper', box: [0.05, 0.07, 0.13], col: 0xf6e7b5 },
    pcup: { type: 'paper', r: 0.04, r2: 0.028, h: 0.09, col: 0xfff3e0 }
  };
  function itemMesh(kd) {
    var g = new THREE.Group(); g.matrixAutoUpdate = false;
    if (kd.box) g.add(edges(box(kd.box[0], kd.box[1], kd.box[2], kd.col), 0x1d2421, 0.3));
    else {
      g.add(cylZ(kd.r, kd.r2 || kd.r, kd.h, kd.col, kd.op));
      if (kd === KIND.bottle) g.add(at(cylZ(0.016, 0.016, 0.025, 0xe0812b), 0, 0, 0.11));
      if (kd.type === 'metal') g.add(at(cylZ(0.03, 0.03, 0.006, 0xb6bcbf), 0, 0, 0.063));
      if (kd === KIND.pcup) g.add(at(cylZ(0.037, 0.034, 0.025, 0xe0812b), 0, 0, 0.01));
    }
    root.add(g); return g;
  }
  function halfT(kd) { return kd.box ? kd.box[0] / 2 : kd.r; }
  var ITEMS = [];
  function place(st, specs, extra) {
    var list = [];
    specs.forEach(function (s) {
      var kd = KIND[s[0]], it = { kd: kd, type: kd.type, st: st, m: itemMesh(kd) };
      var base = s[5] != null ? list[s[5]] : null, z0 = base ? base.top : TOP, ht = kd.box ? kd.box[2] : kd.h;
      var R = new THREE.Matrix4().makeRotationZ(s[3]);
      if (s[4]) R.multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2));
      var zc = s[4] ? z0 + halfT(kd) : z0 + ht / 2;
      it.top = s[4] ? z0 + 2 * halfT(kd) : z0 + ht;
      it.Tcar = R.clone().setPosition(s[1], s[2], zc);
      it.grip = V(s[1], s[2], s[4] ? zc : it.top - 0.035);
      it.gw = s[4] ? (kd.box ? kd.box[1] : 2 * kd.r) : (kd.box ? kd.box[0] : 2 * kd.r);
      it.gyaw = s[4] ? s[3] : (kd.box ? s[3] + Math.PI / 2 : null);
      it.hang = s[4] ? halfT(kd) : ht - 0.035;
      if (base) base.cover = it;
      it.Tw0 = st.M.clone().multiply(it.Tcar);
      for (var k in extra || {}) it[k] = extra[k];
      list.push(it); ITEMS.push(it);
    });
    return list;
  }
  var itA = place(STOP.A, [['bottle', 0.33, 0.86, 0.5, 1], ['can', 0.46, 1.0, 0, 0], ['carton', -0.02, 0.84, -0.45, 1], ['cup', -0.31, 0.95, 2.1, 1], ['carton2', 0.31, 0.87, 1.9, 1, 0], ['pcup', -0.47, 0.82, 0, 0]]);
  var itB = place(STOP.B, [['can', 0.2, 0.8, 1.2, 1], ['bottle', 0.42, 0.96, 0, 0], ['pcup', -0.2, 0.86, 0, 0], ['can2', -0.41, 0.97, -0.8, 1], ['bottle', -0.4, 0.95, 2.5, 1, 3], ['carton', 0.03, 0.98, 0.3, 0]]);
  var itC = place(STOP.C, [['carton2', 0.36, 0.84, 0.3, 1], ['cup', 0.15, 0.97, 0, 0], ['can', -0.06, 0.86, 0, 0], ['bottle', -0.34, 0.88, -1.1, 1], ['carton', -0.40, 0.95, 0.9, 0], ['can2', 0.44, 1.0, 2.2, 1]]);
  var itA2 = place(STOP.A, [['bottle', 0.06, 0.9, 0.9, 1]], { dropped: true });

  // highlight ring for newly dropped bottle left on Table A for the next patrol round
  var newRingMat = new THREE.MeshBasicMaterial({ color: 0x1f7a55, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
  var newRing = new THREE.Mesh(new THREE.RingGeometry(0.10, 0.135, 36), newRingMat);
  var newPosW = V(0.06, 0.9, TOP + 0.008).applyMatrix4(STOP.A.M);
  newRing.position.copy(newPosW);
  root.add(newRing);
  var newLb = label('新投放・待下輪收回', '#1f7a55', 0.15);
  newLb.position.set(newPosW.x, newPosW.y, TOP + 0.36);
  newLb.material.opacity = 0;

  // ---------- arm planning ----------
  function tcp(a, q) { return K.fk(q, a.mount, TOOL)[7]; }
  var BAD = [];
  var CAPS = [[0, [0, 0, 0.02], [0, 0, 0.12], 0.09], [1, [0, 0, 0], [0, 0, 0], 0.1], [2, [0, 0, -0.18], [0.636, 0, -0.18], 0.078],
              [3, [0, 0, -0.06], [0.532, 0, -0.06], 0.06], [4, [0, 0.03, 0], [0, -0.06, 0], 0.055], [5, [0, 0.03, 0], [0, -0.06, 0], 0.055],
              [6, [0, 0, -0.03], [0, 0, TOOL - 0.035], 0.05]];
  var SELF = [[6, 0], [6, 1], [6, 2], [5, 0], [5, 1], [5, 2], [4, 0], [4, 1], [3, 0]];
  var CTX = null;
  function xf(T, v) { return [T[0] * v[0] + T[1] * v[1] + T[2] * v[2] + T[3], T[4] * v[0] + T[5] * v[1] + T[6] * v[2] + T[7], T[8] * v[0] + T[9] * v[1] + T[10] * v[2] + T[11]]; }
  function caps(fr) { return CAPS.map(function (c) { return { a: xf(fr[c[0]], c[1]), b: xf(fr[c[0]], c[2]), r: c[3] }; }); }
  function segSeg(p1, q1, p2, q2) {
    var d1 = [q1[0] - p1[0], q1[1] - p1[1], q1[2] - p1[2]], d2 = [q2[0] - p2[0], q2[1] - p2[1], q2[2] - p2[2]], r = [p1[0] - p2[0], p1[1] - p2[1], p1[2] - p2[2]];
    var dot = function (u, v) { return u[0] * v[0] + u[1] * v[1] + u[2] * v[2]; };
    var a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r), s1, t1, cl = function (x) { return Math.max(0, Math.min(1, x)); };
    if (a < 1e-9 && e < 1e-9) { s1 = t1 = 0; }
    else if (a < 1e-9) { s1 = 0; t1 = cl(f / e); }
    else { var c = dot(d1, r); if (e < 1e-9) { t1 = 0; s1 = cl(-c / a); } else { var b = dot(d1, d2), den = a * e - b * b; s1 = den > 1e-12 ? cl((b * f - c * e) / den) : 0; t1 = (b * s1 + f) / e; if (t1 < 0) { t1 = 0; s1 = cl(-c / a); } else if (t1 > 1) { t1 = 1; s1 = cl((b - c) / a); } } }
    var x = p1[0] + d1[0] * s1 - p2[0] - d2[0] * t1, y = p1[1] + d1[1] * s1 - p2[1] - d2[1] * t1, z = p1[2] + d1[2] * s1 - p2[2] - d2[2] * t1;
    return Math.sqrt(x * x + y * y + z * z);
  }
  function segBox(p, q, B) {
    var best = 9;
    for (var i = 0; i <= 10; i++) {
      var u = i / 10, x = p[0] + (q[0] - p[0]) * u, y = p[1] + (q[1] - p[1]) * u, z = p[2] + (q[2] - p[2]) * u;
      var dx = Math.max(B[0] - x, 0, x - B[1]), dy = Math.max(B[2] - y, 0, y - B[3]), dz = Math.max(B[4] - z, 0, z - B[5]);
      best = Math.min(best, Math.sqrt(dx * dx + dy * dy + dz * dz));
    }
    return best;
  }
  function envBoxes(ctx) {
    var L = [[-0.46, 0.46, -0.36, 0.36, 0, DECK], [-0.47, 0.47, -0.74, -0.36, BKZ - 0.06, BKZ + BKH]];
    if (ctx === 'table') L.push([-0.66, 0.66, TBY - 0.32, TBY + 0.32, TOP - 0.34, TOP]);
    if (ctx === 'bin') L.push([-0.65, 0.65, BINY - 0.24, BINY + 0.24, 0, BH]);
    return L;
  }
  function collide(a, q, ctx) {
    var C = caps(K.fk(q, a.mount, TOOL)), pen = 0, why = '';
    SELF.forEach(function (pr) { var x = C[pr[0]], y = C[pr[1]], d = x.r + y.r - segSeg(x.a, x.b, y.a, y.b); if (d > pen) { pen = d; why = 'self ' + pr.join('-'); } });
    envBoxes(ctx).forEach(function (B, bi) { for (var i = 2; i < 7; i++) { var d = C[i].r - segBox(C[i].a, C[i].b, B); if (d > pen) { pen = d; why = 'env' + bi + ' L' + i; } } });
    collide.why = why; return pen;
  }
  function armGap(qf, qb) {
    var A = caps(K.fk(qf, F.mount, TOOL)), Bc = caps(K.fk(qb, B.mount, TOOL)), g = 9;
    for (var i = 2; i < 7; i++) for (var j = 2; j < 7; j++) g = Math.min(g, segSeg(A[i].a, A[i].b, Bc[j].a, Bc[j].b) - A[i].r - Bc[j].r);
    return g;
  }
  function ikOK(r) { return r.pos < 2e-3 && r.rot < 2e-2; }
  function closeTo(q, ref) {
    q = q.slice(); [0, 5].forEach(function (j) { while (q[j] - ref[j] > Math.PI && q[j] - 2 * Math.PI > -4.7) q[j] -= 2 * Math.PI; while (ref[j] - q[j] > Math.PI && q[j] + 2 * Math.PI < 4.7) q[j] += 2 * Math.PI; }); return q;
  }
  function score(a, q, ref) {
    var fr = K.fk(q, a.mount, TOOL), sgn = a === F ? 1 : -1, d = 0, lean = 0;
    for (var j = 0; j < 6; j++) d += Math.abs(q[j] - ref[j]);
    [3, 4, 5].forEach(function (i) { lean += Math.max(0, 0.03 - sgn * fr[i][3]); });
    var br = PHOTO[a.name] ? Math.max(0, Math.abs(wrapA(q[0] - PHOTO[a.name][0])) - 1.2) : 0;
    return -3 * fr[3][11] + 0.15 * d + 30 * lean + 2 * br + 200 * collide(a, q, CTX);
  }
  function flipZ(R) { return [-R[0], -R[1], R[2], -R[3], -R[4], R[5], -R[6], -R[7], R[8]]; }
  var NIK = 0;
  function solve(a, p, R, seed, free) {
    seed = seed || a.q;
    var P = [p.x, p.y, p.z], r = K.ik(P, R, seed, a.mount, TOOL, 250), best = null; NIK++;
    if (ikOK(r)) { if (!free) return closeTo(r.q, seed); best = { q: closeTo(r.q, seed) }; best.s = score(a, best.q, seed); }
    var lp = p.clone().applyMatrix4(M4(a.mount).invert()), phi = Math.atan2(lp.y, lp.x);
    var seeds = [];
    if (PHOTO[a.name]) [-0.5, 0, 0.5].forEach(function (d1) { [0.4, -0.4].forEach(function (d2) { var s0 = PHOTO[a.name].slice(); s0[0] += d1; s0[1] += d2; seeds.push(s0); }); });
    [-0.5, 0, 0.5, Math.PI].forEach(function (d1) { [1.5, -1.5].forEach(function (s3) { [1.5, -1.5].forEach(function (s5) { seeds.push([phi + d1, 0, s3, 0, s5, 0]); }); }); });
    (free ? [R, flipZ(R)] : [R]).forEach(function (Rk) {
      seeds.forEach(function (s0) {
        var r2 = K.ik(P, Rk, s0, a.mount, TOOL, 200); NIK++;
        if (!ikOK(r2)) return; var q = closeTo(r2.q, seed), sc = score(a, q, seed);
        if (!best || sc < best.s) best = { q: q, s: sc };
      });
    });
    if (!best) { BAD.push(a.name + ' ' + p.x.toFixed(2) + ',' + p.y.toFixed(2) + ',' + p.z.toFixed(2) + ' e=' + r.pos.toFixed(3)); return r.q; }
    return best.q;
  }
  function DN(y) { return K.down(y + Math.PI / 2); }
  function curYaw(a) { var T = tcp(a, a.q); return Math.atan2(T[4], T[0]) - Math.PI / 2; }
  function nearYaw(a, y) { if (y == null) return curYaw(a); var c = curYaw(a), d = wrapA(y - c); if (Math.abs(d) > Math.PI / 2) d = wrapA(d + Math.PI); return c + d; }
  function seg(a, dur, qs) { a.segs.push({ t0: a.t, t1: a.t + dur, qs: qs, ctx: CTX }); a.t += dur; a.q = qs[qs.length - 1].slice(); }
  var J1BAD = { F: Math.PI + 0.27 - 166.9 * Math.PI / 180, B: 0.27 - 13.1 * Math.PI / 180 };
  function sweepOK(a, j0, j1) { for (var k = -2; k <= 2; k++) { var f = J1BAD[a.name] + 2 * Math.PI * k; if ((f - j0) * (f - j1) < 0) return false; } return true; }
  function moveJ(a, p, yaw, dur) {
    var q = solve(a, p, DN(yaw), a.q, true), best = null;
    [-2 * Math.PI, 0, 2 * Math.PI].forEach(function (s) { var j = q[0] + s; if (Math.abs(j) <= 4.72 && sweepOK(a, a.q[0], j) && (best == null || Math.abs(j - a.q[0]) < Math.abs(best - a.q[0]))) best = j; });
    if (best == null) BAD.push(a.name + ' sweep'); else q[0] = best;
    if (pathPen(a, a.q, q) > 0.003 && PHOTO[a.name]) {
      var via = PHOTO[a.name].slice(); via[0] = a.q[0] + wrapA(via[0] - a.q[0]);
      seg(a, dur * 0.55, [a.q.slice(), via]); dur *= 0.6;
      if (pathPen(a, via, q) > 0.003) BAD.push(a.name + ' path ' + collide.why);
    }
    seg(a, dur, [a.q.slice(), q]);
  }
  function swing(a, p, yaw, dur) {
    var Mi = M4(a.mount).invert(), T0 = tcp(a, a.q), c = V(T0[3], T0[7], T0[11]).applyMatrix4(Mi), d = p.clone().applyMatrix4(Mi);
    var dj = wrapA(Math.atan2(d.y, d.x) - Math.atan2(c.y, c.x)), seed = a.q.slice();
    var sg = a === F ? 1 : -1, best = null;
    [dj, dj - 2 * Math.PI * Math.sign(dj)].forEach(function (dd) {
      if (Math.abs(a.q[0] + dd) > 4.71) return;
      var m = 9; for (var k = 1; k < 8; k++) { var qq = a.q.slice(); qq[0] += dd * k / 8; var fr = K.fk(qq, a.mount, TOOL); [3, 5, 7].forEach(function (i) { m = Math.min(m, sg * fr[i][3]); }); }
      if (best == null || m > best.m) best = { d: dd, m: m };
    });
    if (best) dj = best.d;
    seed[0] += dj;
    var r = K.ik([p.x, p.y, p.z], DN(yaw), seed, a.mount, TOOL, 300); NIK++;
    if (!ikOK(r)) r = K.ik([p.x, p.y, p.z], flipZ(DN(yaw)), seed, a.mount, TOOL, 300);
    if (!ikOK(r) || pathPen(a, a.q, r.q) > 0.003) { moveJ(a, p, yaw, dur); return; }
    var q = r.q.slice(); q[0] = a.q[0] + dj + wrapA(q[0] - (a.q[0] + dj));
    seg(a, dur, [a.q.slice(), q]);
  }
  function pathPen(a, q0, q1) { var m = 0; for (var i = 1; i < 10; i++) { var u = i / 10; m = Math.max(m, collide(a, q0.map(function (v, j) { return v + (q1[j] - v) * u; }), CTX)); } return m; }
  function moveL(a, p, yaw, dur, n) {
    var T = tcp(a, a.q), p0 = V(T[3], T[7], T[11]), y0 = Math.atan2(T[4], T[0]) - Math.PI / 2, qs = [a.q.slice()], q = a.q;
    var dy = wrapA(yaw - y0); if (Math.abs(dy) > Math.PI / 2) dy = wrapA(dy + Math.PI);
    for (var i = 1; i <= n; i++) { var u = i / n; q = solve(a, p0.clone().lerp(p, u), DN(y0 + dy * u), q); qs.push(q); }
    seg(a, dur, qs);
  }
  function moveR(a, fn, dur, n) { var qs = [a.q.slice()], q = a.q; for (var i = 1; i <= n; i++) { var P = fn(i / n); q = solve(a, P.p, P.R, q); qs.push(q); } seg(a, dur, qs); }
  function wait(a, d) { if (d > 1e-6) seg(a, d, [a.q.slice(), a.q.slice()]); }
  function waitUntil(a, t) { wait(a, t - a.t); }
  function grip(a, g, d) { a.gsegs.push({ t0: a.t, t1: a.t + d, g0: a.g, g1: g }); a.g = g; wait(a, d); }
  function sync(t) { ARMS.forEach(function (a) { waitUntil(a, t); }); }
  var HOME = { F: [1.8, 0.7854, -2.3562, 1.5708, -1.5708, 0], B: [-1.8, 0.7854, -2.3562, 1.5708, -1.5708, 0] };
  var CAPTURE = { F: [0.1078, -0.5598, 0.60, 3.14159, 0, 0.11482], B: [0.15, 0.55, 0.60, 3.14159, 0, 2.8] };
  var PHOTO = {};
  ARMS.forEach(function (a) {
    a.q = HOME[a.name].slice(); a.q0 = a.q.slice();
    var c = CAPTURE[a.name], T = K.mul(a.mount, K.xyzrpy(c[0], c[1], c[2], c[3], c[4], c[5]));
    var r = K.ik([T[3], T[7], T[11]], [T[0], T[1], T[2], T[4], T[5], T[6], T[8], T[9], T[10]], HOME[a.name], a.mount, TOOL, 400);
    if (!ikOK(r)) BAD.push(a.name + ' photo e=' + r.pos.toFixed(3));
    PHOTO[a.name] = closeTo(r.q, HOME[a.name]);
  });
  function moveQ(a, q, dur) { seg(a, dur, [a.q.slice(), q.slice()]); }

  var T = 0, carPlan = [], phases = [], scans = [], routes = [], focus = [], sharedWins = [], dumpWins = [], emptyCheckWin = null, tDockReturn = 0;
  var cur = { x: STOP.dock.x, y: STOP.dock.y, yaw: 0 };
  function hold(d) { carPlan.push({ t0: T, t1: T + d, type: 'hold', x: cur.x, y: cur.y, yaw: cur.yaw }); T += d; }
  function turnTo(yaw) {
    var dy = wrapA(yaw - cur.yaw); if (Math.abs(dy) < 0.03) { cur.yaw = yaw; return; }
    var d = 0.4 + Math.abs(dy) * 0.5; carPlan.push({ t0: T, t1: T + d, type: 'turn', x: cur.x, y: cur.y, y0: cur.yaw, y1: cur.yaw + dy }); T += d; cur.yaw = yaw;
  }
  var NS = 500;
  function drive(pts, st, avoid) {
    var curve = new THREE.CatmullRomCurve3([V(cur.x, cur.y, 0)].concat(pts.map(function (p) { return V(p[0], p[1], 0); })).concat([V(st.x, st.y, 0)]), false, 'centripetal');
    if (avoid && avoid.at) {
      var bu = 0, bd = 9;
      for (var k = 0; k <= 400; k++) {
        var q = curve.getPointAt(k / 400), dd = Math.hypot(q.x - avoid.at.x, q.y - avoid.at.y);
        if (dd < bd) { bd = dd; bu = k / 400; }
      }
      avoid.u = bu;
    }
    var tg0 = curve.getTangentAt(0); turnTo(Math.atan2(tg0.y, tg0.x));
    var P = [], Pnom = [], ts = [0], L = curve.getLength(), vmax = 1.15, s = 0;
    var sigma = (avoid && avoid.sigma) || 0.095;
    for (var i = 0; i <= NS; i++) {
      var u = i / NS, p = curve.getPointAt(u), tg = curve.getTangentAt(u), off = 0;
      Pnom.push(V(p.x, p.y, 0));
      if (avoid) off = avoid.amp * avoid.side * Math.exp(-Math.pow((u - avoid.u) / sigma, 2));
      P.push(V(p.x - tg.y * off, p.y + tg.x * off, 0));
    }
    for (var j = 1; j <= NS; j++) {
      var ds = P[j].distanceTo(P[j - 1]); s += ds;
      var v = vmax * (0.22 + 0.78 * Math.min(1, s / 0.8, (L - s) / 0.8 + 0.05));
      if (avoid) {
        // stronger visible slowdown slightly ahead of the obstacle (as LiDAR detects p2 and replans)
        var du = j / NS - (avoid.u - 0.04);
        v *= 1 - 0.72 * Math.exp(-Math.pow(du / 0.09, 2));
      }
      ts.push(ts[j - 1] + ds / Math.max(0.14, v));
    }
    var Y = [];
    for (var yi = 0; yi <= NS; yi++) {
      var j0 = Math.max(0, yi - 4), j1 = Math.min(NS, yi + 4);
      var a = Math.atan2(P[j1].y - P[j0].y, P[j1].x - P[j0].x);
      if (yi > 0) a = Y[yi - 1] + wrapA(a - Y[yi - 1]);
      Y.push(a);
    }
    var r = { t0: T, t1: T + ts[NS], type: 'drive', P: P, Pnom: Pnom, Y: Y, ts: ts.map(function (x) { return x + T; }), avoid: avoid || null };
    carPlan.push(r);
    // Static route line shows the *nominal* path (so the dynamic detour around p2 stands out cleanly!)
    routes.push(avoid ? Pnom : P);
    if (avoid) {
      avoid.tAt = r.ts[Math.round(avoid.u * NS)];
      avoid.tDetect = avoid.tAt - 4.7;
      avoid.tClear = avoid.tAt + 2.4;
      avoid.P = P; avoid.Pnom = Pnom; avoid.ts = r.ts;
    }
    T = r.t1; var e = P[NS].clone().sub(P[NS - 1]); cur.x = st.x; cur.y = st.y; cur.yaw = Math.atan2(e.y, e.x);
    turnTo(st.yaw); return r;
  }

  function slotFor(it, a) {
    var b = BK[a.name][it.type], n = b.n++;
    var kd = it.kd, L = kd.box ? kd.box[2] : kd.h, mn = -L / 2, mx = L / 2 + (kd === KIND.bottle ? 0.025 : 0), w = BKL / 2 - 0.008;
    var lo = -w - mn, hi = w - mx, x = lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, n % 2 ? 0.055 : -0.055));
    return { b: b, x: x, z: 0.012 + halfT(kd) + 0.06 * Math.floor(n / 2), spin: rng() * 3 };
  }
  function pickPlace(a, it) {
    var side = a === F ? 1 : -1, y = nearYaw(a, it.gyaw), above = it.grip.clone().add(V(0, 0, 0.15));
    moveJ(a, above, y, 0.85); moveL(a, it.grip, y, 0.42, 4);
    grip(a, Math.max(0.01, it.gw - 0.004), 0.22); it.tPick = a.t; it.arm = a;
    it.rel = M4(tcp(a, a.q)).invert().multiply(it.Tcar);
    moveL(a, above.clone().add(V(0, 0, 0.05)), y, 0.4, 4); it.tLift = a.t;
    it.slot = slotFor(it, a);
    moveJ(a, V(side * BX + it.slot.x, BY[it.type], BKZ + BKH + 0.1 + it.hang), nearYaw(a, 0), 0.85);
    it.tRel = a.t; it.relTcp = tcp(a, a.q); grip(a, OPEN, 0.18); it.tLand = it.tRel + 0.38;
  }
  function work(st, items, confirmEmpty) {
    sync(T); var f0 = T; CTX = 'table';
    ARMS.forEach(function (a) { moveQ(a, PHOTO[a.name], 0.9); });
    var t1 = Math.max(F.t, B.t); scans.push({ t0: t1, t1: t1 + 1.0, st: st }); sync(t1 + 1.0);
    var left = items.slice(), resEnd = { F: 0, B: 0 }, nearEnd = { F: 0, B: 0 }, done = { F: false, B: false }, guard = 0;
    function eligible(a, it) { var x = it.grip.x; return Math.abs(x) < MID || (a === F ? x > 0 : x < 0); }
    while (left.length && guard++ < 100) {
      var a = done.F ? B : done.B ? F : (F.t <= B.t ? F : B), o = a === F ? B : F;
      var cand = left.filter(function (it) { return eligible(a, it) && !(it.cover && left.indexOf(it.cover) >= 0); });
      cand.sort(function (p, q) { return ((Math.abs(p.grip.x) < MID) - (Math.abs(q.grip.x) < MID)) || (q.top - p.top); });
      var it = cand[0];
      if (!it) { done[a.name] = true; if (done.F && done.B) break; continue; }
      if (it.cover && it.cover.tLift > a.t) waitUntil(a, it.cover.tLift);
      var mid = Math.abs(it.grip.x) < MID, near = Math.abs(it.grip.x) < 0.3;
      if (mid) waitUntil(a, Math.max(resEnd[o.name], nearEnd[o.name]));
      else if (near) waitUntil(a, resEnd[o.name]);
      left.splice(left.indexOf(it), 1);
      var tStartPick = a.t;
      pickPlace(a, it);
      if (mid) {
        resEnd[a.name] = it.tLift + 0.6;
        // Record timed shared-zone highlight (skip duplicate on the single-item rescan)
        if (!it.dropped) sharedWins.push({ st: st.name, t0: Math.max(f0, tStartPick - 0.15), t1: it.tLift + 0.55 });
      } else if (near) nearEnd[a.name] = it.tLift + 0.6;
    }
    if (confirmEmpty) {
      // Final empty-table check scan before moving on to the next zone
      ARMS.forEach(function (a) { moveQ(a, PHOTO[a.name], 0.75); });
      var tc0 = Math.max(F.t, B.t);
      scans.push({ t0: tc0, t1: tc0 + 0.85, st: st });
      sync(tc0 + 0.85);
      emptyCheckWin = { st: st.name, t0: tc0, t1: tc0 + 1.2 };
    }
    ARMS.forEach(function (a) { moveQ(a, HOME[a.name], 0.9); });
    T = Math.max(F.t, B.t) + 0.15; sync(T); CTX = null; focus.push({ t0: f0, t1: T, mode: 'table' });
  }

  var DLAG = 0;
  function dump(k) {
    sync(T); CTX = 'bin';
    var d0 = T;
    ARMS.forEach(function (a) {
      var s = a === F ? 1 : -1, b = BK[a.name][k], gy = s * Math.PI / 2, G = V(s * BX, BY[k], BKZ + HB - 0.004), over = V(s * 0.6, 0.68, 1.05);
      if (a === B) wait(a, DLAG);
      moveJ(a, G.clone().add(V(0, 0, 0.12)), gy, 0.8); moveL(a, G, gy, 0.35, 3); grip(a, 0.012, 0.2);
      var c = { arm: a, t0: a.t, H: M4(tcp(a, a.q)).invert().multiply(b.home) }; b.carry.push(c);
      moveL(a, G.clone().add(V(0, 0, 0.25)), gy, 0.45, 4); swing(a, over, gy, 1.2);
      var T0 = tcp(a, a.q), R0 = [T0[0], T0[1], T0[2], T0[4], T0[5], T0[6], T0[8], T0[9], T0[10]];
      moveR(a, function (u) { return { p: over, R: m3(ry3(s * 1.92 * u), R0) }; }, 0.8, 12); b.tSpill = a.t - 0.25;
      wait(a, 0.5);
      moveR(a, function (u) { return { p: over, R: m3(ry3(s * 1.92 * (1 - u)), R0) }; }, 0.6, 10);
      swing(a, G.clone().add(V(0, 0, 0.25)), gy, 1.2); moveL(a, G, gy, 0.45, 4); c.t1 = a.t + 0.09; grip(a, OPEN, 0.18);
      moveL(a, G.clone().add(V(0, 0, 0.12)), gy, 0.3, 3); moveQ(a, HOME[a.name], 0.8);
    });
    T = Math.max(F.t, B.t) + 0.1; sync(T); CTX = null;
    dumpWins.push({ type: k, t0: d0, t1: T });
  }

  // ---------- people (no permanent orange circle under feet!) ----------
  var PEOPLE = [];
  function person(col, withDynamicZone) {
    var g = new THREE.Group(); root.add(g);
    var legs = [-0.09, 0.09].map(function (y) { var p = new THREE.Group(); p.position.set(0, y, 0.85); p.add(at(box(0.1, 0.1, 0.82, 0x3c4450), 0, 0, -0.41)); g.add(p); return p; });
    g.add(at(edges(cylZ(0.17, 0.19, 0.6, col), 0x1d2421, 0.15), 0, 0, 1.15));
    g.add(at(new THREE.Mesh(new THREE.SphereGeometry(0.11, 20, 14), lam(0xe9cfb4)), 0, 0, 1.6));
    var arms = [-0.22, 0.22].map(function (y) { var p = new THREE.Group(); p.position.set(0, y, 1.4); p.add(at(box(0.08, 0.08, 0.55, col), 0, 0, -0.27)); g.add(p); return p; });
    var dynZone = null;
    if (withDynamicZone) {
      dynZone = new THREE.Group();
      // outer local_costmap inflation ring (0.8 m radius matching controller.yaml)
      var outerMat = new THREE.MeshBasicMaterial({ color: 0xe0812b, transparent: true, opacity: 0, depthWrite: false });
      var outer = new THREE.Mesh(new THREE.CircleGeometry(0.80, 48), outerMat); outer.position.z = 0.008; dynZone.add(outer);
      var outerRingMat = new THREE.LineBasicMaterial({ color: 0xd96b1f, transparent: true, opacity: 0, depthWrite: false });
      var ringPts = []; for (var i = 0; i <= 48; i++) { var ang = i / 48 * Math.PI * 2; ringPts.push(V(Math.cos(ang) * 0.80, Math.sin(ang) * 0.80, 0.011)); }
      dynZone.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(ringPts), outerRingMat));
      // inner lethal core (0.30 m radius)
      var innerMat = new THREE.MeshBasicMaterial({ color: 0xd9453b, transparent: true, opacity: 0, depthWrite: false });
      var inner = new THREE.Mesh(new THREE.CircleGeometry(0.30, 32), innerMat); inner.position.z = 0.01; dynZone.add(inner);
      var lb = label('膨脹區', '#c44b19', 0.14); lb.position.set(0, -0.95, 0.3); lb.material.opacity = 0;
      dynZone.userData = { outerMat: outerMat, outerRingMat: outerRingMat, innerMat: innerMat, lb: lb };
      g.add(dynZone);
    }
    var pp = { g: g, legs: legs, arms: arms, keys: [], yaw: 0, dynZone: dynZone }; PEOPLE.push(pp); return pp;
  }
  function segYaw(k, i) {
    if (i < 1) return k[0].face || 0;
    var a = k[i - 1], b = k[i]; if (Math.hypot(b.x - a.x, b.y - a.y) > 0.01) return Math.atan2(b.y - a.y, b.x - a.x);
    return b.face != null ? b.face : segYaw(k, i - 1);
  }
  function personAt(pp, t) {
    var k = pp.keys; if (t <= k[0].t || t >= k[k.length - 1].t) { pp.g.visible = false; return; }
    pp.g.visible = true;
    for (var i = 1; i < k.length; i++) if (t < k[i].t) {
      var a = k[i - 1], b = k[i], u = (t - a.t) / (b.t - a.t), x = a.x + (b.x - a.x) * u, y = a.y + (b.y - a.y) * u;
      var moving = Math.hypot(b.x - a.x, b.y - a.y) > 0.01, y0 = i > 1 ? segYaw(k, i - 1) : segYaw(k, 1), y1 = segYaw(k, i);
      pp.yaw = y0 + wrapA(y1 - y0) * ease((t - a.t) / 0.5);
      pp.g.position.set(x, y, 0); pp.g.rotation.set(0, 0, pp.yaw);
      var sw = moving ? Math.sin(t * 7.5) * 0.45 : 0;
      pp.legs[0].rotation.y = sw; pp.legs[1].rotation.y = -sw; pp.arms[1].rotation.y = -sw * 0.8;
      pp.arms[0].rotation.y = b.reach ? -1.25 * Math.sin(Math.PI * u) : sw * 0.8;
      return;
    }
  }
  function handM(pp) {
    return poseM(pp.g.position.x, pp.g.position.y, pp.yaw).multiply(new THREE.Matrix4().makeTranslation(0, -0.22, 1.4))
      .multiply(new THREE.Matrix4().makeRotationY(pp.arms[0].rotation.y)).multiply(new THREE.Matrix4().makeTranslation(0, 0, -0.6));
  }

  // ---------- timeline ----------
  var T0plan = performance.now();
  hold(0.7);
  var tNavIntroStart = T;
  phases.push({ t: T, i: 0 });
  var dDockA = drive([[-3.6, -1.5], [-4.1, 0.2], [-3.7, 1.25]], STOP.A);
  work(STOP.A, itA, true);

  // Car confirms Table A is empty and drives off to Table B; AFTER it leaves, p1 drops a new bottle
  // on Table A (left there until the next patrol round — showing continuous multi-zone patrol).
  var tLeaveA = T;
  phases.push({ t: T, i: 1 }); drive([[-1.6, 1.0], [-0.4, 1.8]], STOP.B);
  var p1 = person(0x7b8fa8, false), sp = V(0.06, TBY + 0.62, 0).applyMatrix4(STOP.A.M), tArr = tLeaveA + 2.3;
  p1.keys = [
    { t: tArr - 3.0, x: sp.x - 2.6, y: sp.y + 2.2 },
    { t: tArr, x: sp.x, y: sp.y },
    { t: tArr + 0.9, x: sp.x, y: sp.y, face: -Math.PI / 2, reach: 1 },
    { t: tArr + 1.4, x: sp.x, y: sp.y, face: -Math.PI / 2 },
    { t: tArr + 4.8, x: sp.x - 2.8, y: sp.y + 2.4 }
  ];
  itA2[0].tDrop = tArr + 0.45; itA2[0].person = p1; itA2[0].tSpawn = p1.keys[0].t;
  work(STOP.B, itB, true);
  phases.push({ t: T, i: 2 }); drive([[2.0, 1.4], [2.2, -0.5], [2.8, -1.25], [3.8, -1.1]], STOP.C); work(STOP.C, itC, true);
  phases.push({ t: T, i: 3 });

  // p2 walks right into the car's nominal corridor path (x=0.55, y=-1.5) and pauses while the car approaches,
  // triggers the dynamic inflation zone + LiDAR rays + visible slowdown + 1.05 m detour to the north side,
  // then continues walking away north after the car passes!
  var avoid = { at: V(0.55, -1.5, 0), side: -1, amp: 1.05, sigma: 0.082 };
  var dCS = drive([[4.1, 1.5], [4.9, 0.8], [4.65, -0.9], [3.6, -1.5], [0.3, -1.5], [-1.6, -1.6], [-2.1, -2.6], [-1.6, -3.4]], STOP.S1, avoid);
  var p2 = person(0x8d7b9e, true), tc = avoid.tAt, cp = avoid.at;
  p2.keys = [
    { t: tc - 6.8, x: -2.0, y: -1.88 },                  // enter smoothly from west aisle (clear of S1/S2 bins)
    { t: tc - 4.0, x: cp.x, y: cp.y, face: 0 },          // arrive RIGHT on the nominal corridor path before car turns
    { t: tc + 2.0, x: cp.x, y: cp.y, face: 0.35 },       // stay put while car detects, slows, and bends completely clear
    { t: tc + 5.2, x: cp.x - 0.15, y: 0.9 }              // safely continue north after car clears
  ];
  var fS = T; dump('plastic'); drive([], STOP.S2); dump('metal'); drive([], STOP.S3); dump('paper'); focus.push({ t0: fS, t1: T, mode: 'table' });
  phases.push({ t: T, i: 4 }); drive([[3.5, -3.3], [3.95, -2.3], [3.4, -1.68], [1.0, -1.6], [-2.0, -1.65], [-3.7, -1.85]], STOP.dock);
  tDockReturn = T;
  hold(2.4);
  phases.push({ t: T, i: 5 });
  var TOTAL = T; sync(TOTAL); var planMs = performance.now() - T0plan;

  // resting poses inside the bins (skip items never picked in this round, e.g. itA2[0])
  ITEMS.forEach(function (it) {
    if (it.tPick == null) return;
    var b = BIN[it.type], n = b.n++;
    var lp = new THREE.Matrix4().makeRotationZ(rng() * Math.PI).multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2));
    lp.setPosition((it.arm === B ? -1 : 1) * (0.46 + rng() * 0.12), -0.12 + (Math.floor(n / 6) % 3) * 0.11 + rng() * 0.03, 0.03 + halfT(it.kd) + Math.floor(n / 12) * 0.07);
    it.Tbin = b.g.matrix.clone().multiply(lp);
  });
  ITEMS.forEach(function (it, i) { it.lag = (i % 5) * 0.06; });

  // ---------- dynamic visual overlays ----------
  // 1) Static dashed nominal routes
  var routeMat = new THREE.LineDashedMaterial({ color: 0x1f7a55, dashSize: 0.14, gapSize: 0.09, transparent: true, opacity: 0.36 });
  routes.forEach(function (P) {
    var l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(P.filter(function (_, i) { return i % 3 === 0; }).map(function (p) { return V(p.x, p.y, 0.01); })), routeMat);
    l.computeLineDistances(); root.add(l);
  });

  // 2) Active local plan line ahead of car
  var planMat = new THREE.LineBasicMaterial({ color: 0x1f7a55, transparent: true, opacity: 0.9 });
  var plan = new THREE.Line(new THREE.BufferGeometry(), planMat);
  plan.geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(3 * 45), 3));
  root.add(plan);

  // 3) Blocked nominal path segment + bright replanned detour curve during p2 encounter
  var detourPts = [], blockedPts = [];
  for (var di = Math.round((avoid.u - 0.20) * NS); di <= Math.round((avoid.u + 0.20) * NS); di += 2) {
    var idx = Math.max(0, Math.min(NS, di));
    detourPts.push(V(avoid.P[idx].x, avoid.P[idx].y, 0.025));
  }
  for (var bi = Math.round((avoid.u - 0.12) * NS); bi <= Math.round((avoid.u + 0.12) * NS); bi += 2) {
    var bidx = Math.max(0, Math.min(NS, bi));
    blockedPts.push(V(avoid.Pnom[bidx].x, avoid.Pnom[bidx].y, 0.018));
  }
  var detourMat = new THREE.LineBasicMaterial({ color: 0x1f9a62, transparent: true, opacity: 0 });
  var detourLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(detourPts), detourMat);
  root.add(detourLine);
  var blockedMat = new THREE.LineDashedMaterial({ color: 0xd9453b, dashSize: 0.12, gapSize: 0.08, transparent: true, opacity: 0 });
  var blockedLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(blockedPts), blockedMat);
  blockedLine.computeLineDistances(); root.add(blockedLine);

  // 4) MPPI-style candidate fan arcs (shown briefly at trip start and during p2 avoidance)
  var NFAN = 9, NFSEG = 14;
  var fanLines = [];
  for (var fi = 0; fi < NFAN; fi++) {
    var fm = new THREE.LineBasicMaterial({ color: 0x8a948f, transparent: true, opacity: 0, depthWrite: false });
    var fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(NFSEG * 3), 3));
    var fl = new THREE.Line(fg, fm); root.add(fl);
    fanLines.push({ line: fl, mat: fm, curv: (fi - (NFAN - 1) / 2) * 0.28 });
  }

  // 5) 2D LiDAR scan rays toward p2 during dynamic avoidance
  var lidarMat = new THREE.LineBasicMaterial({ color: 0x1f9a62, transparent: true, opacity: 0, depthWrite: false });
  var lidarGeo = new THREE.BufferGeometry();
  lidarGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(2 * 11 * 3), 3));
  var lidarRays = new THREE.LineSegments(lidarGeo, lidarMat); root.add(lidarRays);

  // 6) Scan rays from wrist cameras to table
  var scanLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x1f7a55, transparent: true, opacity: 0.6 }));
  scanLines.geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(48), 3)); root.add(scanLines);

  // ---------- evaluation ----------
  function carAt(t) {
    var s = carPlan[0]; for (var i = 0; i < carPlan.length; i++) if (carPlan[i].t0 <= t) s = carPlan[i];
    if (s.type === 'hold') return { x: s.x, y: s.y, yaw: s.yaw, drive: null };
    if (s.type === 'turn') { var u = ease((t - s.t0) / (s.t1 - s.t0)); return { x: s.x, y: s.y, yaw: s.y0 + (s.y1 - s.y0) * u, drive: null }; }
    var ts = s.ts, lo = 0, hi = ts.length - 1;
    if (t >= s.t1) lo = hi - 1; else while (hi - lo > 1) { var m = (lo + hi) >> 1; if (ts[m] <= t) lo = m; else hi = m; }
    var f = Math.max(0, Math.min(1, (t - ts[lo]) / (ts[lo + 1] - ts[lo]))), a = s.P[lo], b = s.P[lo + 1];
    var yaw = s.Y[lo] + (s.Y[lo + 1] - s.Y[lo]) * f;
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, yaw: yaw, drive: s, i: lo };
  }
  function carMAt(t) { var c = carAt(t); return poseM(c.x, c.y, c.yaw); }
  function qAt(a, t) {
    var sg = a.segs, s = sg[0]; if (!s || t <= s.t0) return s ? s.qs[0] : a.q0;
    for (var i = 0; i < sg.length; i++) if (sg[i].t0 <= t) s = sg[i]; else break;
    if (s.qs.length === 1) return s.qs[0];
    var u = ease((t - s.t0) / (s.t1 - s.t0)) * (s.qs.length - 1), k = Math.min(s.qs.length - 2, Math.floor(u)), f = u - k;
    var A = s.qs[k], Bq = s.qs[k + 1]; return A.map(function (v, j) { return v + (Bq[j] - v) * f; });
  }
  function gAt(a, t) { var g = OPEN; a.gsegs.forEach(function (s) { if (t >= s.t0) g = s.g0 + (s.g1 - s.g0) * ease((t - s.t0) / (s.t1 - s.t0)); }); return g; }
  var pA = V(0, 0, 0), qA = new THREE.Quaternion(), sA = V(1, 1, 1), pB = V(0, 0, 0), qB = new THREE.Quaternion();
  function blend(M0, M1, u, drop) {
    u = Math.max(0, Math.min(1, u)); M0.decompose(pA, qA, sA); M1.decompose(pB, qB, sA);
    var p = pA.clone().lerp(pB, u); if (drop) p.z = pA.z + (pB.z - pA.z) * u * u;
    return new THREE.Matrix4().compose(p, qA.clone().slerp(qB, Math.min(1, u * 1.3)), V(1, 1, 1));
  }
  var carM = new THREE.Matrix4(), ARMF = {};
  function inBucket(it) { return new THREE.Matrix4().makeRotationY(Math.PI / 2).multiply(new THREE.Matrix4().makeRotationZ(it.slot.spin)).setPosition(it.slot.x, 0, it.slot.z); }
  function evalAll(t) {
    var c = carAt(t); car.position.set(c.x, c.y, 0); car.rotation.set(0, 0, c.yaw); car.updateMatrix(); carM.copy(car.matrix);
    ARMS.forEach(function (a) {
      var fr = K.fk(qAt(a, t), a.mount, TOOL); ARMF[a.name] = fr;
      for (var i = 0; i < 7; i++) a.links[i].matrix.copy(M4(fr[i]));
      var g = gAt(a, t); a.f1.position.x = -(g / 2 + 0.009); a.f2.position.x = g / 2 + 0.009;
    });
    ARMS.forEach(function (a) { Object.keys(BK[a.name]).forEach(function (k) { var b = BK[a.name][k]; b.M = bkMat(b, t, null); b.g.matrix.copy(b.M); }); });
    var basket = { plastic: 0, metal: 0, paper: 0 };
    ITEMS.forEach(function (it) {
      var M;
      if (it.dropped && t < it.tSpawn) { it.m.visible = false; return; }
      it.m.visible = true;
      if (it.dropped && t < it.tDrop + 0.4) {
        if (t < it.tDrop) M = handM(it.person);
        else { if (!it.hold) { personAt(it.person, it.tDrop); it.hold = handM(it.person); personAt(it.person, t); } M = blend(it.hold, it.Tw0, (t - it.tDrop) / 0.4, true); }
      } else if (it.tPick == null || t < it.tPick) M = it.Tw0;
      else if (t < it.tRel) M = carM.clone().multiply(M4(ARMF[it.arm.name][7])).multiply(it.rel);
      else {
        var b = it.slot.b, Mt = carM.clone().multiply(b.M).multiply(inBucket(it));
        var spills = b.tSpill != null && b.tSpill > it.tLand, ts = spills ? b.tSpill + it.lag : 0;
        if (t < it.tLand) M = blend(carM.clone().multiply(M4(it.relTcp)).multiply(it.rel), Mt, (t - it.tRel) / (it.tLand - it.tRel), true);
        else if (!spills || t < ts) { M = Mt; basket[it.type]++; }
        else {
          if (!it.Mspill) it.Mspill = carMAt(ts).multiply(bkMat(b, ts)).multiply(inBucket(it));
          M = blend(it.Mspill, it.Tbin, (t - ts) / 0.55, true);
        }
      }
      it.m.matrix.copy(M);
    });
    return { c: c, basket: basket };
  }

  function evalScan(t) {
    var s = null; scans.forEach(function (x) { if (t >= x.t0 && t < x.t1) s = x; }); scanLines.visible = !!s; if (!s) return;
    var arr = scanLines.geometry.attributes.position.array, k = 0;
    ARMS.forEach(function (a) {
      var cw = V(0, 0, 0); a.cam.getWorldPosition(cw); root.worldToLocal(cw);
      var x0 = a === F ? -0.02 : -0.62, x1 = a === F ? 0.62 : 0.02;
      [[x0, 0.66], [x1, 0.66], [x1, 1.24], [x0, 1.24]].forEach(function (q) {
        var w = V(q[0], q[1], TOP + 0.003).applyMatrix4(carM);
        arr[k++] = cw.x; arr[k++] = cw.y; arr[k++] = cw.z; arr[k++] = w.x; arr[k++] = w.y; arr[k++] = w.z;
      });
    });
    scanLines.geometry.attributes.position.needsUpdate = true;
    scanLines.material.opacity = 0.7 * Math.sin(Math.PI * (t - s.t0) / (s.t1 - s.t0));
  }

  function evalPlan(c) {
    plan.visible = !!c.drive; if (!c.drive) return;
    var arr = plan.geometry.attributes.position.array, P = c.drive.P;
    for (var i = 0; i < 45; i++) { var p = P[Math.min(P.length - 1, c.i + i * 4)]; arr[i * 3] = p.x; arr[i * 3 + 1] = p.y; arr[i * 3 + 2] = 0.02; }
    plan.geometry.attributes.position.needsUpdate = true;
  }

  // Timed storytelling overlays
  var hudEl = document.getElementById('cxhud');
  var navIntroEnd = tNavIntroStart + 3.2;
  var dropStart = itA2[0].tDrop - 0.1, dropEnd = itA2[0].tDrop + 3.6;
  var dumpIntroStart = dumpWins[0].t0, dumpIntroEnd = dumpWins[0].t0 + 4.5;

  function evalOverlays(c, t) {
    // 1) Static Nav2 inflation zones around tables/bins (~3.2 s at trip start)
    var infW = windowFade(t, tNavIntroStart + 0.2, navIntroEnd, 0.4, 0.6);
    STATIC_INF.forEach(function (p) {
      p.visible = infW > 0.005;
      p.userData.mat.opacity = 0.18 * infW;
      p.userData.eMat.opacity = 0.45 * infW;
    });

    // 2) Pedestrian p2 dynamic inflation zone + LiDAR rays + blocked nominal path + detour curve
    var avW = windowFade(t, avoid.tDetect, avoid.tClear, 0.35, 0.65);
    if (p2.dynZone) {
      var u = p2.dynZone.userData, pulse = 1 + 0.08 * Math.sin(t * 7);
      p2.dynZone.visible = avW > 0.005 && p2.g.visible;
      u.outerMat.opacity = 0.20 * avW * pulse;
      u.outerRingMat.opacity = 0.65 * avW;
      u.innerMat.opacity = 0.28 * avW;
      u.lb.material.opacity = avW;
    }
    detourLine.visible = avW > 0.005; detourMat.opacity = 0.88 * avW;
    blockedLine.visible = avW > 0.005; blockedMat.opacity = 0.65 * avW;

    // 2D LiDAR rays sweeping toward p2
    lidarRays.visible = avW > 0.005 && p2.g.visible;
    if (lidarRays.visible) {
      var lo = LIDAR_POS.clone().applyMatrix4(carM);
      var pp = p2.g.position, baseAng = Math.atan2(pp.y - lo.y, pp.x - lo.x), distP = Math.hypot(pp.x - lo.x, pp.y - lo.y);
      var larr = lidarGeo.attributes.position.array, lk = 0;
      for (var ri = -5; ri <= 5; ri++) {
        var ang = baseAng + ri * 0.095;
        var hit = Math.abs(ri) <= 2 ? Math.max(0.4, distP - 0.18) : Math.min(2.6, distP + 0.55);
        larr[lk++] = lo.x; larr[lk++] = lo.y; larr[lk++] = 0.24;
        larr[lk++] = lo.x + Math.cos(ang) * hit; larr[lk++] = lo.y + Math.sin(ang) * hit; larr[lk++] = 0.16;
      }
      lidarGeo.attributes.position.needsUpdate = true;
      lidarMat.opacity = 0.42 * avW;
    }

    // 3) MPPI candidate trajectory fan ahead of car (during trip start or dynamic avoidance)
    var fanW = c.drive ? Math.max(infW * 0.85, avW) : 0;
    var showFan = fanW > 0.005 && c.drive;
    if (showFan) {
      var fwd = V(Math.cos(c.yaw), Math.sin(c.yaw), 0), lft = V(-Math.sin(c.yaw), Math.cos(c.yaw), 0);
      var nose = V(c.x + fwd.x * 0.46, c.y + fwd.y * 0.46, 0.03);
      var p2p = p2.g.position;
      fanLines.forEach(function (fl) {
        fl.line.visible = true;
        var arr = fl.line.geometry.attributes.position.array, hitsObs = false;
        for (var si = 0; si < NFSEG; si++) {
          var ds = (si / (NFSEG - 1)) * 1.9;
          var lat = 0.5 * fl.curv * ds * ds * 0.55;
          var wx = nose.x + fwd.x * ds + lft.x * lat, wy = nose.y + fwd.y * ds + lft.y * lat;
          arr[si * 3] = wx; arr[si * 3 + 1] = wy; arr[si * 3 + 2] = 0.03;
          if (avW > 0.1 && Math.hypot(wx - p2p.x, wy - p2p.y) < 0.78) hitsObs = true;
        }
        fl.line.geometry.attributes.position.needsUpdate = true;
        fl.mat.color.setHex(hitsObs ? 0xd9453b : 0x6f7b77);
        fl.mat.opacity = (hitsObs ? 0.5 : 0.34) * fanW;
      });
    } else {
      fanLines.forEach(function (fl) { fl.line.visible = false; });
    }

    // 4) Dual-arm shared middle strip highlight
    Object.keys(SHARED_STRIP).forEach(function (k) {
      var s = SHARED_STRIP[k]; s.g.visible = false;
    });
    sharedWins.forEach(function (sw) {
      var w = windowFade(t, sw.t0, sw.t1, 0.25, 0.4);
      if (w > 0.005 && SHARED_STRIP[sw.st]) {
        var s = SHARED_STRIP[sw.st]; s.g.visible = true;
        s.sm.opacity = 0.22 * w; s.bm.opacity = 0.75 * w; s.lb.material.opacity = w;
      }
    });

    // 5) Newly dropped bottle left on Table A (next patrol round will pick it up)
    var rw = windowFade(t, dropStart, dropEnd, 0.3, 0.55);
    newRing.visible = rw > 0.005;
    if (newRing.visible) {
      var sc = 0.92 + 0.16 * (0.5 + 0.5 * Math.sin(t * 7));
      newRing.scale.set(sc, sc, 1);
      newRingMat.opacity = 0.85 * rw;
    }

    // 6) Active bin rim highlight during dump
    Object.keys(BIN).forEach(function (k) { BIN[k].rimMat.opacity = 0; });
    dumpWins.forEach(function (dw) {
      var w = windowFade(t, dw.t0, dw.t1, 0.35, 0.5);
      if (w > 0.005) BIN[dw.type].rimMat.opacity = (0.55 + 0.35 * Math.sin(t * 5)) * w;
    });

    // 6.5) Charging dock gentle green pulse while docked (start & return)
    var docked = t < 0.7 || t >= tDockReturn - 0.2;
    chargeRingMat.opacity = docked ? 0.30 + 0.22 * (0.5 + 0.5 * Math.sin(t * 4.5)) : 0;
    var dockW = windowFade(t, tDockReturn - 0.1, TOTAL, 0.35, 0.25);

    // 7) Lightweight timed floating HUD pill (single concise line, auto-hidden between events)
    if (hudEl) {
      var txt = '', col = '#1f7a55', alpha = 0;
      if (infW > alpha) { txt = 'Nav2 導航規劃｜膨脹區避開障礙物'; col = '#e0812b'; alpha = infW; }
      if (emptyCheckWin) {
        var ew = windowFade(t, emptyCheckWin.t0, emptyCheckWin.t1, 0.2, 0.35);
        if (ew > alpha) { txt = 'A 桌確認已清空｜前往下一區'; col = '#1f7a55'; alpha = ew; }
      }
      if (avW > alpha) { txt = '偵測到行人 → 膨脹區與局部繞行'; col = '#d9453b'; alpha = avW; }
      sharedWins.forEach(function (sw) {
        var w = windowFade(t, sw.t0, sw.t1, 0.25, 0.4);
        if (w > alpha) { txt = '雙臂共享區｜輪流夾取避免碰撞'; col = '#e0812b'; alpha = w; }
      });
      if (rw > alpha) { txt = 'A 桌有新投放｜下輪巡邏收回'; col = '#1f7a55'; alpha = rw; }
      var dwIntro = windowFade(t, dumpIntroStart, dumpIntroEnd, 0.35, 0.55);
      if (dwIntro > alpha) { txt = '回收站｜兩臂由外側迴轉倒料'; col = '#1f7a55'; alpha = dwIntro; }
      if (dockW > alpha) { txt = '返回充電座待命'; col = '#26c281'; alpha = dockW; }
      if (alpha > 0.03) {
        hudEl.style.opacity = alpha.toFixed(2);
        hudEl.style.transform = 'translateY(' + ((1 - alpha) * -6).toFixed(1) + 'px)';
        hudEl.innerHTML = '<i style="background:' + col + '"></i>' + txt;
      } else {
        hudEl.style.opacity = '0';
      }
    }
  }

  // ---------- camera ----------
  var camP = V(0, 0, 0), camT = V(0, 0, 0);
  var camQ = /[?&]cam=([-\d.,]+)/.exec(location.search), camFix = camQ ? camQ[1].split(',').map(Number) : null;
  function camGoal(c, t) {
    if (camFix) return { p: V(camFix[0], camFix[1], camFix[2]), t: V(camFix[3], camFix[4], camFix[5]) };
    // Frame the pedestrian encounter clearly from a slightly higher corridor overview
    if (t >= avoid.tDetect - 0.6 && t <= avoid.tClear + 0.4) {
      return { p: V(0.9, -5.8, 5.2), t: V(0.45, -1.15, 0.35) };
    }
    var f = null; focus.forEach(function (x) { if (t >= x.t0 - 0.3 && t < x.t1 + 0.2) f = x; });
    var m = poseM(c.x, c.y, c.yaw);
    if (f && f.mode === 'table') return { p: V(2.6, -1.85, 2.85).applyMatrix4(m), t: V(-0.1, 0.35, 0.78).applyMatrix4(m) };
    if (f) return { p: V(-1.9, 2.5, 2.7).applyMatrix4(m), t: V(0.1, -0.45, 0.6).applyMatrix4(m) };
    var tg = V(c.x, c.y, 0.3), az = -1.2, el = 0.8, d = 7.6;
    return { p: tg.clone().add(V(Math.cos(el) * Math.cos(az) * d, Math.cos(el) * Math.sin(az) * d, Math.sin(el) * d)), t: tg };
  }
  function placeCam(c, t, dt, snap) {
    var g = camGoal(c, t), k = snap ? 1 : 1 - Math.exp(-dt * 2.0);
    camP.lerp(g.p, k); camT.lerp(g.t, k);
    view.position.set(camP.x, camP.z, -camP.y); view.lookAt(camT.x, camT.z, -camT.y);
    var op = Math.max(0, Math.min(1, (camP.distanceTo(camT) - 4.2) / 1.5));
    if (t >= avoid.tDetect - 1.2 && t <= avoid.tClear + 1.0) op = 0;
    ['dock', 'A', 'B', 'C', 'S2'].forEach(function (k2) { STOP[k2].lb.material.opacity = op; });
  }

  // ---------- chapters & UI ----------
  var CHAPTERS = [
    { name: '規劃與膨脹區', t: tNavIntroStart },
    { name: 'A 桌共享區', t: Math.max(0, (sharedWins[0] ? sharedWins[0].t0 - 0.6 : phases[0].t)) },
    { name: '新投放待收', t: Math.max(0, itA2[0].tDrop - 0.8) },
    { name: '行人避障', t: Math.max(0, avoid.tDetect - 0.8) },
    { name: '回收倒料', t: Math.max(0, dumpWins[0].t0 - 0.6) }
  ];
  var chips = document.getElementById('cxphase'), cnt = document.getElementById('cxcount');
  var PH = ['A 點', 'B 點', 'C 點', '回收站', '返回'];
  if (chips) { chips.innerHTML = ''; PH.forEach(function (n, i) { if (i) { var s = document.createElement('span'); s.className = 'sep'; s.textContent = '›'; chips.appendChild(s); } var b = document.createElement('b'); b.textContent = n; chips.appendChild(b); }); }
  function ui(t, basket) {
    var ph = -1; phases.forEach(function (p) { if (t >= p.t) ph = p.i; });
    if (chips) [].forEach.call(chips.querySelectorAll('b'), function (b, i) { b.className = i < ph ? 'done' : i === ph ? 'on' : ''; });
    if (cnt) cnt.innerHTML = '車上籃子　' + ['plastic', 'metal', 'paper'].map(function (k) { return '<i style="background:' + hex(C[k]) + '"></i>' + NAME[k] + ' <b>' + basket[k] + '</b>'; }).join('　');
  }

  // ---------- self-check ----------
  var qm = /[?&]t=([\d.]+)/.exec(location.search), fixed = qm ? parseFloat(qm[1]) : null;
  if (/[?&](t|check)=/.test(location.search)) {
    var minD = 9, minT = 0, minElbow = 9, nColl = 0, worst = { p: 0 }, collT = [];
    for (var tt = 0; tt < TOTAL; tt += 0.1) {
      var ff = K.fk(qAt(F, tt), F.mount, TOOL), fb = K.fk(qAt(B, tt), B.mount, TOOL);
      if (Math.min(ff[3][11], fb[3][11]) < minElbow) { minElbow = Math.min(ff[3][11], fb[3][11]); var minET = tt; }
      var gp = armGap(qAt(F, tt), qAt(B, tt)); if (gp < minD) { minD = gp; minT = tt; }
      ARMS.forEach(function (a) {
        var s0 = null; a.segs.forEach(function (sg) { if (sg.t0 <= tt) s0 = sg; });
        var pn = collide(a, qAt(a, tt), s0 ? s0.ctx : null);
        if (pn > 0.003) { nColl++; if (pn > worst.p) worst = { p: +pn.toFixed(3), t: +tt.toFixed(1), a: a.name, why: collide.why }; if (!collT.length || tt - collT[collT.length - 1][0] > 0.5) collT.push([+tt.toFixed(1), a.name, collide.why]); }
      });
    }
    var OBS = [];
    ['A', 'B', 'C'].forEach(function (k) { OBS.push({ n: 'table' + k, M: STOP[k].M.clone().multiply(new THREE.Matrix4().makeTranslation(0, TBY, 0)), hx: 0.66, hy: 0.32 }); });
    [['bin1', 'S1'], ['bin2', 'S2'], ['bin3', 'S3']].forEach(function (e) { OBS.push({ n: e[0], M: STOP[e[1]].M.clone().multiply(new THREE.Matrix4().makeTranslation(0, BINY, 0)), hx: 0.65, hy: 0.24 }); });
    OBS.forEach(function (o) { o.inv = o.M.clone().invert(); });
    var ptRect = function (p, o) { var l = p.clone().applyMatrix4(o.inv), dx = Math.max(0, Math.abs(l.x) - o.hx), dy = Math.max(0, Math.abs(l.y) - o.hy); return Math.hypot(dx, dy); };
    var perim = function (cx, cy, hx, hy) { var pts = []; for (var u = -1; u <= 1.001; u += 0.1) { pts.push([cx + u * hx, cy - hy], [cx + u * hx, cy + hy], [cx - hx, cy + u * hy], [cx + hx, cy + u * hy]); } return pts; };
    var CARP = perim(0, -0.19, 0.46, 0.55), floorMin = {};
    for (var t2 = 0; t2 < TOTAL; t2 += 0.1) {
      var cm2 = carMAt(t2);
      OBS.forEach(function (o) {
        var d = 9; CARP.forEach(function (q) { d = Math.min(d, ptRect(V(q[0], q[1], 0).applyMatrix4(cm2), o)); });
        var key = 'car-' + o.n; if (!floorMin[key] || d < floorMin[key][0]) floorMin[key] = [+d.toFixed(2), +t2.toFixed(1)];
      });
      PEOPLE.forEach(function (pp, pi) {
        var k = pp.keys; if (t2 <= k[0].t || t2 >= k[k.length - 1].t) return; personAt(pp, t2);
        OBS.forEach(function (o) { var d = ptRect(pp.g.position.clone(), o) - 0.25, key = 'p' + (pi + 1) + '-' + o.n; if (!floorMin[key] || d < floorMin[key][0]) floorMin[key] = [+d.toFixed(2), +t2.toFixed(1)]; });
        var dc = ptRect(pp.g.position.clone(), { inv: cm2.clone().multiply(new THREE.Matrix4().makeTranslation(0, -0.19, 0)).invert(), hx: 0.46, hy: 0.55 }) - 0.25, kc = 'p' + (pi + 1) + '-car'; if (!floorMin[kc] || dc < floorMin[kc][0]) floorMin[kc] = [+dc.toFixed(2), +t2.toFixed(1)];
      });
    }
    console.log('CXF ' + JSON.stringify(floorMin));
    console.log('CX ' + JSON.stringify({ planMs: Math.round(planMs), nik: NIK, total: +TOTAL.toFixed(1), phases: phases.map(function (p) { return +p.t.toFixed(1); }), armGap: +minD.toFixed(3), coll: nColl, worst: worst, collAt: collT.slice(0, 12), at: +minT.toFixed(1), minElbowZ: +minElbow.toFixed(2), dCS: [+dCS.t0.toFixed(1), +dCS.t1.toFixed(1)], avoid: { tDetect: +avoid.tDetect.toFixed(1), tAt: +avoid.tAt.toFixed(1), tClear: +avoid.tClear.toFixed(1) }, sharedWins: sharedWins.map(function (w) { return [w.st, +w.t0.toFixed(1), +w.t1.toFixed(1)]; }), chapters: CHAPTERS.map(function (c) { return [c.name, +c.t.toFixed(1)]; }), ikBad: BAD.length, badEx: BAD.slice(0, 4) }));
  }

  // ---------- playback & controls ----------
  var simT = 0, playing = true, speed = 1, last = 0, wasActive = false;
  var ctrlEl = document.getElementById('cxctrl');
  var btnPlay = null, btnSpd = null, scrub = null, timeLb = null, chBtns = [];
  function fmtT(x) { x = Math.max(0, Math.floor(x)); return Math.floor(x / 60) + ':' + String(x % 60).padStart(2, '0'); }
  function seek(t, snapCam) {
    simT = Math.max(0, Math.min(TOTAL, t));
    draw(simT, 0.05, !!snapCam);
    syncCtrl();
  }
  function syncCtrl() {
    if (!ctrlEl) return;
    if (btnPlay) btnPlay.textContent = playing ? '暫停' : '播放';
    if (btnSpd) btnSpd.textContent = speed + 'x';
    if (scrub) scrub.value = (simT / TOTAL * 1000).toFixed(0);
    if (timeLb) timeLb.textContent = fmtT(simT) + ' / ' + fmtT(TOTAL);
  }
  if (ctrlEl) {
    ctrlEl.innerHTML = '';
    var row1 = document.createElement('div'); row1.className = 'cxrow';
    btnPlay = document.createElement('button'); btnPlay.className = 'cxbtn primary'; btnPlay.textContent = '暫停';
    btnPlay.addEventListener('click', function () { playing = !playing; syncCtrl(); });
    var btnRst = document.createElement('button'); btnRst.className = 'cxbtn'; btnRst.textContent = '重播';
    btnRst.addEventListener('click', function () { playing = true; seek(0, true); });
    btnSpd = document.createElement('button'); btnSpd.className = 'cxbtn'; btnSpd.textContent = '1x';
    btnSpd.addEventListener('click', function () { speed = speed === 1 ? 2 : speed === 2 ? 3 : 1; syncCtrl(); });
    scrub = document.createElement('input'); scrub.type = 'range'; scrub.min = '0'; scrub.max = '1000'; scrub.value = '0'; scrub.className = 'cxscrub';
    scrub.addEventListener('input', function () { seek(parseFloat(scrub.value) / 1000 * TOTAL, true); });
    timeLb = document.createElement('span'); timeLb.className = 'cxtime'; timeLb.textContent = '0:00 / ' + fmtT(TOTAL);
    row1.appendChild(btnPlay); row1.appendChild(btnRst); row1.appendChild(btnSpd); row1.appendChild(scrub); row1.appendChild(timeLb);
    ctrlEl.appendChild(row1);
  }

  // ---------- loop ----------
  function draw(t, dt, snap) {
    PEOPLE.forEach(function (p) { personAt(p, t); });
    var r = evalAll(t); root.updateMatrixWorld(true);
    evalScan(t); evalPlan(r.c); evalOverlays(r.c, t); placeCam(r.c, t, dt, snap); ui(t, r.basket);
    renderer.render(scene, view);
  }
  function frame(now) {
    requestAnimationFrame(frame);
    var sl = wrap.closest('.slide'), active = !sl || sl.classList.contains('active');
    if (!active) { wasActive = false; return; }
    if (fixed != null) return;
    if (!wasActive) { simT = 0; wasActive = true; draw(0, 0, true); last = now; syncCtrl(); return; }
    var dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (playing) {
      simT += dt * speed;
      if (simT > TOTAL + 1.0) simT = 0;
    }
    draw(Math.min(TOTAL, simT), dt, false);
    syncCtrl();
  }
  if (fixed != null) { for (var i = 0; i <= 30; i++) draw(Math.max(0, fixed - 3 + 3 * i / 30), 0.1, i === 0); }
  requestAnimationFrame(frame);
  window.Concept3D = { total: TOTAL, chapters: CHAPTERS, seek: seek, carAt: carAt, personAt: personAt, PEOPLE: PEOPLE, avoid: avoid };
})();
