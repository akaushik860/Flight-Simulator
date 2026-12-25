// Graphics levels. The player chooses; before the first choice the device decides.
// `dots` is the most screen dots per point, `shade` the shadow picture's size and `reach` how far around the
// aircraft shadows fall in metres. `clouds` of `puffs` each are spread over `span` metres. `split` is how
// early sharper ground pictures load: higher means more to download. `fine` is the detail of paving and airports,
// 0 to 2, and `grass` how far tufts of grass grow around the camera in metres.
export const GRAPHICS = {
  low: { name: 'Low', dots: [1.25, 1.5], shade: [1024, 2048], reach: 70, clouds: 46, puffs: 9, span: 36000, split: [1.5, 1.8], cirrus: 0, sun: 1, fill: 1, glow: 0, fine: 0, grass: 0,
    note: 'Smoothest flying. Uses the least battery and internet.' },
  medium: { name: 'Medium', dots: [1.5, 2], shade: [2048, 2048], reach: 80, clouds: 90, puffs: 16, span: 50000, split: [1.5, 1.8], cirrus: 1, sun: 1.12, fill: 0.86, glow: 0, fine: 1, grass: 38,
    note: 'Fuller clouds, high thin cloud and stronger light. Uses a little more battery.' },
  high: { name: 'High', dots: [2, 2], shade: [2048, 4096], reach: 130, clouds: 150, puffs: 24, span: 62000, split: [1.8, 2.3], cirrus: 1, sun: 1.12, fill: 0.86, glow: 1, fine: 2, grass: 62,
    note: 'The best picture, with sharper ground and glowing light. Needs faster internet and a strong device. It may get hot, use more battery or run slowly.' },
};

// `gpu` is the graphics chip's name, which some browsers keep to themselves.
export function firstPick(gpu, cores, phone) {
  if (/swiftshader|llvmpipe|software|basic render/i.test(gpu)) return 'low';
  if (phone) return cores >= 6 ? 'medium' : 'low';
  if (/apple m\d|\brtx|\bgtx 1[06]|radeon (rx|pro)/i.test(gpu)) return 'high';
  return cores >= 4 ? 'medium' : 'low';
}

export function gpuName(gl) {
  const more = gl.getExtension('WEBGL_debug_renderer_info');
  return String(gl.getParameter(more ? more.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
}

// The level in use, read by the scenery. Pairs are for phones and computers.
export const gfx = { level: 'low', ...GRAPHICS.low };
export function useGraphics(level, phone) {
  const g = GRAPHICS[level], one = (pair) => pair[phone ? 0 : 1];
  return Object.assign(gfx, g, { level, dots: one(g.dots), shade: one(g.shade), split: one(g.split) });
}
