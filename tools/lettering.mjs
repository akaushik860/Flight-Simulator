// The studio's own letters, drawn as round strokes, so the name looks the same on every device.
// Baseline 78, small letters start at 40. Each letter gives its path, its width and an optional dot.
const ring = (x) => `M${x} 59a19 19 0 1 0 38 0a19 19 0 1 0-38 0`;
const LETTERS = {
  a: (x) => [`${ring(x)}M${x + 38} 40V78`, 38],
  d: (x) => [`${ring(x)}M${x + 38} 14V78`, 38],
  e: (x) => [`M${x} 59H${x + 38}A19 19 0 1 0 ${x + 32} 72.500`, 38],
  f: (x) => [`M${x + 9} 78V30a14 14 0 0 1 14-14h2M${x} 40H${x + 22}`, 22],
  g: (x) => [`${ring(x)}M${x + 38} 40V80a17 17 0 0 1-17 17h-10`, 38],
  i: (x) => [`M${x} 40V78`, 0, [x, 19]],
  m: (x) => [`M${x} 40V78M${x} 54a14 14 0 0 1 28 0V78M${x + 28} 54a14 14 0 0 1 28 0V78`, 56],
  n: (x) => [`M${x} 40V78M${x} 57a17 17 0 0 1 34 0V78`, 34],
  o: (x) => [ring(x), 38],
  p: (x) => [`${ring(x)}M${x} 40V99`, 38],
  s: (x) => [`M${x + 28} 46C${x + 22} 37 ${x + 2} 37 ${x + 2} 49C${x + 2} 61 ${x + 29} 56 ${x + 29} 68.500C${x + 29} 81 ${x + 6} 81 ${x} 71`, 29],
  t: (x) => [`M${x + 10} 21V67a11 11 0 0 0 11 11M${x} 40H${x + 21}`, 21],
  u: (x) => [`M${x} 40V61a17 17 0 0 0 34 0V40M${x + 34} 40V78`, 34],
  v: (x) => [`M${x} 40L${x + 17} 78L${x + 34} 40`, 34],
  y: (x) => [`M${x} 40V57a17 17 0 0 0 34 0V40M${x + 34} 57V80a17 17 0 0 1-17 17h-8`, 34],
  '?': (x) => [`M${x} 31a15 15 0 1 1 22 13c-5 3-7 6-7 12`, 30, [x + 15, 77]],
};
export function lettering(text, { ink = 'currentColor', dot = '#ff4f5e' } = {}) {
  let x = 0, d = '', dots = '';
  for (const c of text) {
    if (c === ' ') { x += 17; continue; }
    const [path, width, at] = LETTERS[c](x);
    d += path;
    if (at) dots += `<circle cx="${at[0]}" cy="${at[1]}" r="8.500" fill="${dot}"/>`;
    x += width + 22;
  }
  const top = 6, bottom = /[gpy]/.test(text) ? 106 : 85.5;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-8.500 ${top} ${x - 22 + 17} ${bottom - top}" aria-hidden="true"><path d="${d}" fill="none" stroke="${ink}" stroke-width="13" stroke-linecap="round" stroke-linejoin="round"/>${dots}</svg>`;
}
