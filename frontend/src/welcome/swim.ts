// Image space runs from the nose (u=0) to the caudal fin (u=1).
// Each transverse strip follows the tangent of the flexible spine. The two
// outer bands fold towards/away from it near the pectoral and pelvic fins.
const strips = Array.from({ length: 44 }, (_, index) => {
  const u = (index + 0.5) / 44;
  return {
    u,
    index,
    envelope: 0.006 + 0.086 * u ** 2.8,
    gradient: 0.2408 * u ** 1.8,
    fin: Math.exp(-(((u - 0.33) / 0.12) ** 2)) + 0.45 * Math.exp(-(((u - 0.56) / 0.08) ** 2)),
  };
});

// The centre travels a broad, asymmetric figure eight in screen coordinates.
export function swimPose(width: number, height: number, seconds: number) {
  const phase = 2.96 + seconds * ((Math.PI * 2) / 100);
  const x = width * (0.5 + 0.395 * Math.sin(phase) + 0.023 * Math.sin(2 * phase));
  const y = height * (0.5 + 0.385 * Math.sin(2 * phase + 0.48) + 0.018 * Math.cos(phase - 0.3));
  const dx = width * (0.395 * Math.cos(phase) + 0.046 * Math.cos(2 * phase));
  const dy = height * (0.77 * Math.cos(2 * phase + 0.48) - 0.018 * Math.sin(phase - 0.3));
  return { x, y, heading: Math.atan2(-dy, -dx) };
}

export function drawKoi(
  ctx: CanvasRenderingContext2D,
  sprite: HTMLImageElement,
  w: number,
  h: number,
  time: number,
) {
  const scale = w / sprite.naturalWidth;
  const beat = time * 3.35 + 0.35 * Math.sin(time * 0.72);
  const slice = sprite.naturalWidth / strips.length;
  const mid = sprite.naturalHeight / 2;
  const core = Math.round(sprite.naturalHeight * 0.13);
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.scale(scale, scale);
  for (const { u, index, envelope, gradient, fin } of strips) {
    const angle = beat - u * 5.2;
    const offset = sprite.naturalWidth * envelope * Math.sin(angle);
    const slope = gradient * Math.sin(angle) - 5.2 * envelope * Math.cos(angle);
    const finBeat = 0.14 * Math.sin(beat * 0.62 - u * 3);
    const sourceX = index * slice;
    const seam = Math.min(1 / scale, slice * 0.18);
    const width = slice + seam;
    ctx.save();
    ctx.translate((u - 0.5) * sprite.naturalWidth, offset);
    // A shear keeps adjacent sampling strips watertight along both fin edges.
    ctx.transform(1, slope, 0, 1, 0, 0);
    for (const side of [-1, 1]) {
      const edge = mid - core;
      const reach = edge * (1 + fin * (finBeat + side * 0.025 * Math.sin(beat)));
      const sourceY = side < 0 ? 0 : mid + core;
      const targetY = side < 0 ? -core - reach : core;
      ctx.drawImage(sprite, sourceX, sourceY, slice, edge, -slice / 2, targetY, width, reach);
    }
    // Overdraw the opaque spine by a device pixel to avoid hairline seams after rotation.
    const band = core + seam;
    ctx.drawImage(sprite, sourceX, mid - band, slice, band * 2, -slice / 2, -band, width, band * 2);
    ctx.restore();
  }
  ctx.restore();
}
