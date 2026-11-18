// Learning curve: one bar per practice run (metres), coloured by how it ended,
// plus a moving average line.
const END_COLOR = { timeout: "#38e8c6", offroad: "#ff5f6d", crash: "#ff5f6d", stuck: "#8f88ad" };

export function drawCurve(canvas, curve) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const g = canvas.getContext("2d");
  g.clearRect(0, 0, w, h);
  const pts = curve.slice(-60);
  const pad = 26 * dpr;
  g.font = `${15 * dpr}px "Segoe UI", sans-serif`;
  g.fillStyle = "#8f88ad";
  if (!pts.length) { g.fillText("Noch keine Fahrt", pad, h / 2); return; }
  const max = Math.max(50, ...pts.map((p) => p.dist));
  const bw = (w - pad) / Math.max(pts.length, 20);
  g.fillText(`${Math.round(max)} m`, 0, 14 * dpr);
  g.fillText("0", 0, h - 2 * dpr);
  pts.forEach((p, i) => {
    const bh = (Math.max(0, p.dist) / max) * (h - 8 * dpr);
    g.fillStyle = END_COLOR[p.end] || "#8f88ad";
    g.globalAlpha = 0.75;
    g.fillRect(pad + i * bw + 1, h - bh, Math.max(1, bw - 2), bh);
  });
  g.globalAlpha = 1;
  // moving average over 5 runs
  g.strokeStyle = "#ffd84a"; g.lineWidth = 3 * dpr; g.beginPath();
  pts.forEach((p, i) => {
    const win = pts.slice(Math.max(0, i - 4), i + 1);
    const avg = win.reduce((s, q) => s + q.dist, 0) / win.length;
    const x = pad + i * bw + bw / 2, y = h - (avg / max) * (h - 8 * dpr);
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  });
  g.stroke();
}
