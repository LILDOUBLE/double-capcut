const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round3 = (v) => Math.round(v * 1e3) / 1e3;
function colorWheelsActive(w) {
  if (!w) return false;
  for (const key of ["lift", "gamma", "gain"]) {
    const off = w[key];
    if (off && off.some((v) => Math.abs(v) > 1e-3)) return true;
  }
  return false;
}
function colorWheelsToFFmpeg(w) {
  if (!colorWheelsActive(w)) return [];
  const filters = [];
  const lift = w.lift ?? [0, 0, 0];
  const gain = w.gain ?? [0, 0, 0];
  const gamma = w.gamma ?? [0, 0, 0];
  const opts = [];
  const chMap = [["r", 0], ["g", 1], ["b", 2]];
  for (const [ch, i] of chMap) {
    const l = clamp(lift[i] ?? 0, -1, 1);
    if (l > 1e-3) opts.push(`${ch}omin=${round3(clamp(l * 0.4, 0, 0.8))}`);
    else if (l < -1e-3) opts.push(`${ch}imin=${round3(clamp(-l * 0.5, 0, 0.9))}`);
    const g = clamp(gain[i] ?? 0, -1, 1);
    if (g < -1e-3) opts.push(`${ch}omax=${round3(clamp(1 + g * 0.4, 0.2, 0.999))}`);
  }
  for (const [ch, i] of chMap) {
    const g = clamp(gain[i] ?? 0, -1, 1);
    if (g > 1e-3) opts.push(`${ch}imax=${round3(clamp(1 - g * 0.4, 0.2, 0.999))}`);
  }
  if (opts.length > 0) filters.push(`colorlevels=${opts.join(":")}`);
  const gmAvg = clamp(1 + (clamp(gamma[0] ?? 0, -1, 1) + clamp(gamma[1] ?? 0, -1, 1) + clamp(gamma[2] ?? 0, -1, 1)) / 3, 0.25, 3);
  if (Math.abs(gmAvg - 1) > 0.01) {
    const mid = Math.pow(0.5, 1 / gmAvg);
    filters.push(`curves=master='0/0 0.5/${round3(mid)} 1/1'`);
  }
  return filters;
}
function colorWheelsToCss(w) {
  if (!colorWheelsActive(w)) return { brightness: 1, contrast: 1 };
  const sum = (off) => off ? (off[0] + off[1] + off[2]) / 3 : 0;
  const lift = sum(w.lift);
  const gamma = sum(w.gamma);
  const gain = sum(w.gain);
  const brightness = clamp(1 + gamma * 0.25 + gain * 0.15 - lift * 0.1, 0.3, 2);
  const contrast = clamp(1 - gamma * 0.15 + lift * 0.2, 0.4, 2);
  return { brightness, contrast };
}
function parseColorWheels(raw) {
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw);
    return colorWheelsActive(obj) ? obj : null;
  } catch {
    return null;
  }
}
function serializeColorWheels(w) {
  return colorWheelsActive(w) ? JSON.stringify(w) : null;
}
function lutToFFmpeg(lutPath) {
  if (!lutPath || !/\.(cube|dat|3dl)$/i.test(lutPath)) return null;
  const esc = lutPath.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
  return `lut3d=file='${esc}'`;
}
export {
  colorWheelsActive,
  colorWheelsToCss,
  colorWheelsToFFmpeg,
  lutToFFmpeg,
  parseColorWheels,
  serializeColorWheels
};
