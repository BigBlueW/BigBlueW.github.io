// TM12S kinematics from tm_description/xacro/macro.tm12s-nominal.urdf.xacro (joint origins + z axes).
// 4x4 matrices are row-major arrays of 16. ROS convention: x forward, y left, z up.
(function (root) {
  function mul(a, b) {
    var r = new Array(16);
    for (var i = 0; i < 4; i++) for (var j = 0; j < 4; j++) {
      var s = 0; for (var k = 0; k < 4; k++) s += a[i * 4 + k] * b[k * 4 + j]; r[i * 4 + j] = s;
    }
    return r;
  }
  function xyzrpy(x, y, z, R, P, Y) {   // URDF origin: Rz(Y) Ry(P) Rx(R)
    var cr = Math.cos(R), sr = Math.sin(R), cp = Math.cos(P), sp = Math.sin(P), cy = Math.cos(Y), sy = Math.sin(Y);
    return [cy * cp, cy * sp * sr - sy * cr, cy * sp * cr + sy * sr, x,
            sy * cp, sy * sp * sr + cy * cr, sy * sp * cr - cy * sr, y,
            -sp, cp * sr, cp * cr, z, 0, 0, 0, 1];
  }
  function rz(q) { var c = Math.cos(q), s = Math.sin(q); return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }
  var H = Math.PI / 2;
  var ORIG = [xyzrpy(0, 0, 0.1652, 0, 0, 0), xyzrpy(0, 0, 0, -H, -H, 0), xyzrpy(0.6361, 0, 0, 0, 0, 0),
              xyzrpy(0.5324, 0, -0.1818, 0, 0, H), xyzrpy(0, -0.1315, 0, H, 0, 0), xyzrpy(0, -0.13495, 0, H, 0, 0)];
  var LIM = [4.71, 3.14, 2.89, 3.14, 3.14, 4.71];
  function fk(q, mount, tool) {   // returns [link0, link1..link6, tcp]
    var T = mount, out = [T];
    for (var i = 0; i < 6; i++) { T = mul(mul(T, ORIG[i]), rz(q[i])); out.push(T); }
    out.push(mul(T, xyzrpy(0, 0, tool, 0, 0, 0)));
    return out;
  }
  function err(T, p, R) {   // 6-vector: position error, orientation error (world)
    var e = [p[0] - T[3], p[1] - T[7], p[2] - T[11], 0, 0, 0];
    for (var c = 0; c < 3; c++) {   // 0.5 * sum cross(cur_col, des_col)
      var a = [T[c], T[4 + c], T[8 + c]], b = [R[c], R[3 + c], R[6 + c]];
      e[3] += 0.5 * (a[1] * b[2] - a[2] * b[1]); e[4] += 0.5 * (a[2] * b[0] - a[0] * b[2]); e[5] += 0.5 * (a[0] * b[1] - a[1] * b[0]);
    }
    return e;
  }
  function solve(A, b) {   // Gaussian elimination, n x n
    var n = b.length, M = A.map(function (r, i) { return r.concat([b[i]]); });
    for (var c = 0; c < n; c++) {
      var piv = c; for (var r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      var t = M[c]; M[c] = M[piv]; M[piv] = t;
      for (var r2 = 0; r2 < n; r2++) if (r2 !== c) { var f = M[r2][c] / M[c][c]; for (var k = c; k <= n; k++) M[r2][k] -= f * M[c][k]; }
    }
    return M.map(function (r, i) { return r[n] / r[i]; });
  }
  // target: p [x,y,z], R row-major 3x3 (columns = tool axes in base/car frame)
  function ik(p, R, seed, mount, tool, iters) {
    var q = seed.slice(), lam = 0.03, h = 1e-5, wo = 0.5;
    for (var it = 0; it < (iters || 200); it++) {
      var T = fk(q, mount, tool)[7], e = err(T, p, R);
      for (var k = 3; k < 6; k++) e[k] *= wo;
      var en = Math.hypot.apply(null, e); if (en < 2e-5) break;
      var J = [];   // 6x6, J[r][c]
      for (var r = 0; r < 6; r++) J.push([0, 0, 0, 0, 0, 0]);
      for (var c = 0; c < 6; c++) {
        var q2 = q.slice(); q2[c] += h; var e2 = err(fk(q2, mount, tool)[7], p, R);
        for (var r3 = 0; r3 < 6; r3++) J[r3][c] = -(e2[r3] * (r3 >= 3 ? wo : 1) - e[r3]) / h;
      }
      var A = [], g = [];
      for (var i = 0; i < 6; i++) {
        A.push([]); var s = 0;
        for (var j = 0; j < 6; j++) { var v = 0; for (var k2 = 0; k2 < 6; k2++) v += J[k2][i] * J[k2][j]; A[i].push(v + (i === j ? lam * lam : 0)); }
        for (var k3 = 0; k3 < 6; k3++) s += J[k3][i] * e[k3]; g.push(s);
      }
      var dq = solve(A, g), mx = Math.max.apply(null, dq.map(Math.abs)), sc = mx > 0.3 ? 0.3 / mx : 1;
      for (var m = 0; m < 6; m++) q[m] = Math.max(-LIM[m], Math.min(LIM[m], q[m] + dq[m] * sc));
    }
    var Tf = fk(q, mount, tool)[7], ef = err(Tf, p, R), tr = 0;
    for (var c = 0; c < 3; c++) tr += Tf[c] * R[c] + Tf[4 + c] * R[3 + c] + Tf[8 + c] * R[6 + c];   // trace(Rcur^T Rdes)
    var ang = Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2)));   // the cross-product error is blind to 180° flips
    return { q: q, pos: Math.hypot(ef[0], ef[1], ef[2]), rot: ang };
  }
  // gripper pointing down, tool x along yaw a (so fingers close along tool y)
  function down(a) { var c = Math.cos(a), s = Math.sin(a); return [c, s, 0, s, -c, 0, 0, 0, -1]; }
  var api = { mul: mul, xyzrpy: xyzrpy, fk: fk, ik: ik, down: down, ORIG: ORIG };
  if (typeof module !== 'undefined') module.exports = api; else root.TM12 = api;
})(this);
