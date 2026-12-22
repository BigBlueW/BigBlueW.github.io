// 3D walk-through of the top-surface grasp point: depth scan -> table plane -> height -> box center -> grasping there fails -> top surface -> grasp.
// Uses the global THREE (three.min.js r149, works from file://). Stage n is set from outside with Grasp3D.stage(n).
(function () {
  var wrap = document.getElementById('g3d');
  if (!wrap || !window.THREE) return;
  var W = 1420, H = 560;
  var renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setSize(W, H);
  renderer.setClearColor(0xf3f6f4);
  renderer.autoClear = false;
  wrap.insertBefore(renderer.domElement, wrap.firstChild);

  var scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x9aa3a0, 0.85));
  var sun = new THREE.DirectionalLight(0xffffff, 0.6); sun.position.set(-1, 2, 1.2); scene.add(sun);

  // ---- objects (metres): table top at y = 0, a flat box B, a carton A lying on top of B ----
  function box(w, h, d, color, x, y, z) {
    var m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color: color, transparent: true }));
    m.position.set(x, y, z); scene.add(m);
    var e = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry), new THREE.LineBasicMaterial({ color: 0x1d2421, transparent: true, opacity: 0.55 }));
    m.add(e); m.userData.edges = e; return m;
  }
  var table = box(1.0, 0.04, 0.62, 0x4a4f4c, -0.05, -0.02, 0.02);
  var B = box(0.30, 0.05, 0.22, 0xc69c6d, 0.0, 0.025, 0.02);
  var A = box(0.07, 0.24, 0.12, 0xe8f1ee, 0.03, 0.17, 0.03);   // a standing carton off the image centre, top at y = 0.23
  var objs = [table, B, A], A0y = A.position.y;
  scene.updateMatrixWorld(true);

  // ---- the depth camera on the arm: above and to the side, looking down at an angle ----
  // eye-in-hand: the camera sits on the gripper; at the photo pose the hand is above the table, camera pointing straight down
  var sensor = new THREE.PerspectiveCamera(58, 16 / 9, 0.05, 3);
  sensor.up.set(0, 0, -1); sensor.position.set(-0.20, 0.62, 0.03); sensor.lookAt(-0.20, 0, 0.03); sensor.updateMatrixWorld();
  var camOff = new THREE.Vector3(0, 0.10, 0.11);   // camera on the front of the gripper (fingers close along x, camera sits along z)
  var camBody = new THREE.Group();
  // frustum lines to the table
  var fr = new THREE.Group(); scene.add(fr);
  (function () {
    var rc = new THREE.Raycaster(), corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]], pts = [];
    corners.forEach(function (c) { rc.setFromCamera(new THREE.Vector2(c[0], c[1]), sensor); var h = rc.intersectObject(table)[0]; pts.push(h ? h.point : sensor.position.clone()); });
    var g = new THREE.BufferGeometry(), v = [];
    pts.forEach(function (p, i) { v.push(sensor.position.x, sensor.position.y, sensor.position.z, p.x, p.y, p.z); var q = pts[(i + 1) % 4]; v.push(p.x, p.y, p.z, q.x, q.y, q.z); });
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    fr.add(new THREE.LineSegments(g, new THREE.LineDashedMaterial({ color: 0x8a948f, dashSize: 0.015, gapSize: 0.01 })));
    fr.children[0].computeLineDistances();
  })();

  // ---- depth scan: one ray per pixel of a coarse depth image, column by column ----
  var NU = 192, NV = 108, rc = new THREE.Raycaster(), P = [], meta = [];
  for (var iu = 0; iu < NU; iu++) for (var iv = 0; iv < NV; iv++) {
    var nx = (iu + 0.5) / NU * 2 - 1, ny = 1 - (iv + 0.5) / NV * 2;
    rc.setFromCamera(new THREE.Vector2(nx, ny), sensor);
    var hit = rc.intersectObjects(objs, false)[0];
    if (!hit) continue;
    P.push(hit.point.x, hit.point.y, hit.point.z);
    meta.push({ u: iu, v: iv, obj: objs.indexOf(hit.object), p: hit.point.clone(), d: hit.distance });
  }
  var N = meta.length;
  var pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  var col = new Float32Array(N * 3); pg.setAttribute('color', new THREE.BufferAttribute(col, 3));
  var pts = new THREE.Points(pg, new THREE.PointsMaterial({ size: 0.0085, vertexColors: true }));
  scene.add(pts); pg.setDrawRange(0, 0);

  // YOLO box of A in the depth image (A's projected outline, top + visible side) and its centre
  var bb = { u0: 1e9, u1: -1e9, v0: 1e9, v1: -1e9 };
  A.geometry.computeBoundingBox();
  var bx = A.geometry.boundingBox;
  [bx.min.x, bx.max.x].forEach(function (x) { [bx.min.y, bx.max.y].forEach(function (y) { [bx.min.z, bx.max.z].forEach(function (z) {
    var p = new THREE.Vector3(x, y, z).add(A.position).project(sensor);
    var u = (p.x + 1) / 2 * NU, v = (1 - p.y) / 2 * NV;
    bb.u0 = Math.min(bb.u0, u); bb.u1 = Math.max(bb.u1, u); bb.v0 = Math.min(bb.v0, v); bb.v1 = Math.max(bb.v1, v);
  }); }); });
  var inBox = function (m) { return m.u >= bb.u0 && m.u <= bb.u1 && m.v >= bb.v0 && m.v <= bb.v1; };
  rc.setFromCamera(new THREE.Vector2(((bb.u0 + bb.u1) / 2) / NU * 2 - 1, 1 - ((bb.v0 + bb.v1) / 2) / NV * 2), sensor);
  var cHit = rc.intersectObjects(objs, false)[0].point;

  // top surface: points in the box within 25 mm of the highest point
  var top = -1; meta.forEach(function (m) { if (inBox(m)) top = Math.max(top, m.p.y); });
  var isTop = meta.map(function (m) { return inBox(m) && m.p.y > top - 0.025; });
  var g = new THREE.Vector3(), nt = 0;
  meta.forEach(function (m, i) { if (isTop[i]) { g.add(m.p); nt++; } }); g.divideScalar(nt);

  var orange = new THREE.Color(0xe0812b), green = new THREE.Color(0x1f9a62), grey = new THREE.Color(0xb7bfbb);
  function heightColor(y) { var t = Math.min(1, Math.max(0, y / 0.29)); return new THREE.Color().setHSL(0.62 - 0.58 * t, 0.85, 0.5); }
  function depthColor(d) { var t = Math.min(1, Math.max(0, (d - 0.55) / 0.45)); return new THREE.Color().setHSL(0.55, 0.15, 0.25 + 0.45 * t); }

  // markers
  function sphere(r, c) { var s = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), new THREE.MeshBasicMaterial({ color: c })); s.visible = false; scene.add(s); return s; }
  var mCenter = sphere(0.011, 0xe0812b), mGrasp = sphere(0.013, 0x1f7a55);
  mCenter.position.copy(cHit); mGrasp.position.copy(g);
  var ray = new THREE.Line(new THREE.BufferGeometry().setFromPoints([sensor.position, cHit]), new THREE.LineBasicMaterial({ color: 0xe0812b }));
  ray.visible = false; scene.add(ray);
  var plane = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.62), new THREE.MeshBasicMaterial({ color: 0x1f9a62, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
  plane.rotation.x = -Math.PI / 2; plane.position.set(-0.05, 0.002, 0.02); scene.add(plane);
  // gripper: palm + two fingers, closing along x (A's short side)
  var grip = new THREE.Group(), gm = new THREE.MeshLambertMaterial({ color: 0x3b4240 });
  var cb = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.03, 0.03), new THREE.MeshLambertMaterial({ color: 0x1d2421 }));
  cb.position.copy(camOff); grip.add(cb);
  var lens = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.006, 16), new THREE.MeshBasicMaterial({ color: 0x5ee9ff }));
  lens.position.set(camOff.x, camOff.y - 0.017, camOff.z); grip.add(lens);
  var arm = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, 0.11), gm); arm.position.set(0, 0.10, 0.055); grip.add(arm);
  var photoPose = sensor.position.clone().sub(camOff); grip.position.copy(photoPose);
  var palm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.03, 0.05), gm); palm.position.y = 0.09; grip.add(palm);
  var f1 = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.08, 0.04), gm), f2 = f1.clone();
  grip.add(f1); grip.add(f2); scene.add(grip);
  // what goes wrong with the box: its short side is the carton's long one, so the hand turns by 90 degrees
  // and both fingers come down on the carton, which is 0.12 long that way
  var OPEN = 0.0495, CLOSED = 0.042, fRed = new THREE.MeshLambertMaterial({ color: 0xe53935, emissive: 0x7a1512 });   // 85 mm between the pads when open (2F-85)
  var hitMark = new THREE.Group(), topY = A.position.y + 0.12;
  [-OPEN, OPEN].forEach(function (z) { var m = sphere(0.011, 0xe53935); m.visible = true; m.position.set(cHit.x + 0.01, topY, cHit.z + z); hitMark.add(m); });
  hitMark.visible = false; scene.add(hitMark);
  var NAIVE_YAW = (bb.u1 - bb.u0) / NU * 16 > (bb.v1 - bb.v0) / NV * 9 ? -Math.PI / 2 : 0, fromYaw = 0;   // close along the short side of the box
  var from = photoPose.clone(), ease = function (k) { k = Math.max(0, Math.min(1, k)); return k * k * (3 - 2 * k); };
  var stem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.14, 16), gm); stem.position.y = 0.17; grip.add(stem);

  // ---- views: main orbiting camera + inset "what the depth camera sees" ----
  var view = new THREE.PerspectiveCamera(36, W / H, 0.01, 10);
  var target = new THREE.Vector3(-0.06, 0.25, 0.03);
  var inset = document.getElementById('g3d-inset'), ictx = inset.getContext('2d'), lab = document.getElementById('g3il');
  var IW = 384, IH = 216;

  // drag to orbit, wheel to zoom; once dragged, the slow automatic sway stops
  var yaw = -1.3, pitch = 0.45, dist = 2.05, user = false, drag = null, moved = false;
  var el = renderer.domElement; el.style.cursor = 'grab'; el.style.touchAction = 'none';
  el.addEventListener('pointerdown', function (e) { drag = { x: e.clientX, y: e.clientY, yaw: yaw, pitch: pitch }; moved = false; el.setPointerCapture(e.pointerId); el.style.cursor = 'grabbing'; });
  el.addEventListener('pointermove', function (e) {
    if (!drag) return; var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) { moved = true; user = true; }
    yaw = drag.yaw + dx * 0.006; pitch = Math.max(0.08, Math.min(1.45, drag.pitch + dy * 0.005));
  });
  el.addEventListener('pointerup', function () { drag = null; el.style.cursor = 'grab'; });
  el.addEventListener('wheel', function (e) { e.preventDefault(); user = true; dist = Math.max(0.45, Math.min(2.6, dist * Math.exp(e.deltaY * 0.001))); }, { passive: false });

  var S = 0, t0 = performance.now(), last = -1, lifted = 0;
  function setStage(n) { from.copy(n > S ? grip.position : photoPose); fromYaw = n > S ? grip.rotation.y : 0; S = n; t0 = performance.now(); }   // going back starts over from the photo pose
  window.Grasp3D = { stage: setStage, steps: 7, dragged: function () { return moved; } };

  function colorPoints(t) {
    for (var i = 0; i < N; i++) {
      var m = meta[i], c;
      if (S <= 1) c = depthColor(m.d);
      else if (S === 2) c = m.obj === 0 ? grey : depthColor(m.d);
      else if (S >= 3 && S <= 5) c = m.obj === 0 ? grey : heightColor(m.p.y);
      else c = isTop[i] ? green : (m.obj === 0 ? grey : grey.clone().lerp(heightColor(m.p.y), 0.25));
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    pg.attributes.color.needsUpdate = true;
  }

  function frame(now) {
    requestAnimationFrame(frame);
    if (!wrap.closest('.slide').classList.contains('active')) return;
    var t = (now - t0) / 1000, a = now / 1000;
    var ang = user ? yaw : yaw + 0.22 * Math.sin(a * 0.25);
    view.position.set(target.x + dist * Math.cos(pitch) * Math.cos(ang), target.y + dist * Math.sin(pitch), target.z + dist * Math.cos(pitch) * Math.sin(ang));
    view.lookAt(target);

    var solid = S === 0 ? 1 : 0.12;
    objs.forEach(function (o) { o.material.opacity = o === table ? Math.max(solid, 0.35) : solid; o.material.depthWrite = solid > 0.5; o.userData.edges.material.opacity = S === 0 ? 0.55 : 0.18; });
    var reveal = S === 1 ? Math.min(1, t / 2.6) : (S === 0 ? 0 : 1);
    pg.setDrawRange(0, Math.floor(N * reveal));
    if (S !== last) { colorPoints(t); last = S; }
    plane.material.opacity = S === 2 ? 0.25 + 0.15 * Math.sin(t * 4) : 0;
    var showC = S >= 4; mCenter.visible = showC; ray.visible = S === 4;
    mGrasp.visible = S >= 6;
    var open = OPEN, lift = 0, touch = false;
    grip.rotation.y = fromYaw + ((S === 5 ? NAIVE_YAW : 0) - fromYaw) * ease(t / 1.1);
    if (S === 5) {          // the naive way: over the box center, straight down, turned to the box's short side, until the fingers land on the carton
      var over = new THREE.Vector3(cHit.x, topY + 0.12, cHit.z), stop = new THREE.Vector3(cHit.x, topY + 0.005, cHit.z);
      grip.position.copy(from).lerp(over, ease(t / 1.3)).lerp(stop, ease((t - 1.4) / 0.9));
      touch = t > 2.3;
    } else if (S >= 7) {    // over the grasp point, straight down, close until the pads touch (the carton is 0.07 wide), lift
      var above = new THREE.Vector3(g.x, g.y + 0.16, g.z), down = new THREE.Vector3(g.x, g.y - 0.035, g.z);
      grip.position.copy(from).lerp(above, ease(t / 1.3)).lerp(down, ease((t - 1.4) / 1.0));
      open = OPEN - (OPEN - CLOSED) * Math.max(0, Math.min(1, (t - 2.5) / 0.4));
      lift = 0.13 * ease((t - 3.1) / 1.2);
      grip.position.y += lift;
    } else grip.position.copy(from).lerp(photoPose, ease(t / 1.0));   // back to where the picture is taken
    f1.material = f2.material = touch ? fRed : gm; hitMark.visible = touch;
    A.position.y = A0y + lift;
    var pos = pg.attributes.position;
    if (lift !== lifted) { for (var i = 0; i < N; i++) if (meta[i].obj === 2) pos.array[i * 3 + 1] = meta[i].p.y + lift; pos.needsUpdate = true; lifted = lift; }
    mGrasp.position.set(g.x, g.y + lift, g.z);
    mCenter.position.set(cHit.x, cHit.y + lift, cHit.z);
    if (S === 5 || S >= 7) { A.material.opacity = 0.9; A.material.depthWrite = true; A.userData.edges.material.opacity = 0.55; }
    f1.position.set(-open, 0.035, 0); f2.position.set(open, 0.035, 0);
    fr.visible = grip.position.distanceToSquared(photoPose) < 1e-5;   // the view lines belong to the pose of the picture

    renderer.setViewport(0, 0, W, H); renderer.setScissorTest(false); renderer.clear();
    renderer.render(scene, view);
    // inset: the one picture taken at the photo pose, with the YOLO box drawn on top; it stays while the hand moves
    if (S >= 4) {
      var x = W - IW - 18, y = H - IH - 18;
      var saveP = pts.visible, saveF = fr.visible, saveC = camBody.visible, saveG = grip.visible, saveM = [mCenter.visible, mGrasp.visible, ray.visible], saveH = hitMark.visible, saveY = A.position.y;
      pts.visible = false; fr.visible = false; camBody.visible = false; grip.visible = false; mCenter.visible = mGrasp.visible = ray.visible = hitMark.visible = false; A.position.y = A0y;
      objs.forEach(function (o) { o.material.opacity = 1; o.material.depthWrite = true; o.userData.edges.material.opacity = 0.55; });
      renderer.setScissorTest(true); renderer.setScissor(x, y, IW, IH); renderer.setViewport(x, y, IW, IH); renderer.setClearColor(0xf3f6f4); renderer.clear();
      renderer.render(scene, sensor); renderer.setScissorTest(false);
      pts.visible = saveP; fr.visible = saveF; camBody.visible = saveC; grip.visible = saveG; mCenter.visible = saveM[0]; mGrasp.visible = saveM[1]; ray.visible = saveM[2]; hitMark.visible = saveH; A.position.y = saveY;
      inset.style.display = 'block'; lab.textContent = '拍照時的相機畫面';
      ictx.clearRect(0, 0, IW, IH);
      var sx = IW / NU, sy = IH / NV;
      ictx.lineWidth = 3; ictx.strokeStyle = '#e0812b';
      ictx.strokeRect(bb.u0 * sx, bb.v0 * sy, (bb.u1 - bb.u0) * sx, (bb.v1 - bb.v0) * sy);
      var cx = (bb.u0 + bb.u1) / 2 * sx, cy = (bb.v0 + bb.v1) / 2 * sy;
      ictx.fillStyle = '#e0812b'; ictx.beginPath(); ictx.arc(cx, cy, 6, 0, 7); ictx.fill();
      if (S >= 6) { var q = g.clone().project(sensor); ictx.fillStyle = '#1f7a55'; ictx.beginPath(); ictx.arc((q.x + 1) / 2 * IW, (1 - q.y) / 2 * IH, 7, 0, 7); ictx.fill(); }
    } else { inset.style.display = 'none'; lab.textContent = ''; }
  }
  requestAnimationFrame(frame);
})();
