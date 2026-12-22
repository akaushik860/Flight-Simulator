// Aircraft types and paint schemes. Sizes in metres, speeds in knots.
// Shapes are original approximations of each size class, not manufacturer models.
export const TYPES = {
  a320: {
    name: 'A320 class', note: '180 seats, twin jet',
    mass: 62000, wing: 123, thrust: 245000, vr: 138, vref: 138, roll: 28, pitch: 7,
    length: 37.6, span: 34.1, radius: 1.99, noseGear: 5.1, mainGear: 17.7, track: 7.6, belly: 1.75,
    wingAt: 11.6, root: 6.9, kink: 3.9, tip: 1.6, sweep: 0.5, dihedral: 0.09, tipStyle: 'sharklet',
    engine: { r: 1.18, len: 4.4, x: 5.75, drop: 1.55, ahead: 3.3 },
    fin: { h: 5.9, root: 5.9, tip: 2.1 }, stab: { span: 6.2, root: 3.6, tip: 1.4 }, bogie: 1,
  },
  b737: {
    name: '737 class', note: '189 seats, twin jet',
    mass: 65000, wing: 127, thrust: 250000, vr: 141, vref: 142, roll: 27, pitch: 7,
    length: 39.5, span: 34.3, radius: 1.92, noseGear: 4.2, mainGear: 19.2, track: 5.7, belly: 1.35,
    wingAt: 13, root: 7.4, kink: 4, tip: 1.5, sweep: 0.5, dihedral: 0.11, tipStyle: 'split',
    engine: { r: 1.13, len: 4.5, x: 4.9, drop: 1.2, ahead: 3.9 },
    fin: { h: 6.6, root: 6.1, tip: 1.9 }, stab: { span: 7, root: 3.9, tip: 1.2 }, bogie: 1,
  },
  b787: {
    name: '787 class', note: '290 seats, long-haul twin jet',
    mass: 185000, wing: 377, thrust: 690000, vr: 146, vref: 144, roll: 20, pitch: 5.5,
    length: 62.8, span: 58, radius: 2.92, noseGear: 5.9, mainGear: 30.6, track: 9.8, belly: 2.1,
    wingAt: 19.5, root: 12.6, kink: 6.8, tip: 2, sweep: 0.62, dihedral: 0.11, tipStyle: 'raked',
    engine: { r: 1.82, len: 6.6, x: 9.9, drop: 2.3, ahead: 5.2 },
    fin: { h: 9.1, root: 8.9, tip: 3 }, stab: { span: 9.6, root: 5.6, tip: 1.9 }, bogie: 2,
  },
};

// Paint in each airline's colours with its name in plain lettering. No logos are copied.
export const LIVERIES = {
  airindia: { name: 'Air India', title: 'AIR INDIA', font: '700 {s}px "Avenir Next", Futura, sans-serif', ink: '#c8102e', body: '#fbf8f3', belly: '#c8102e', bellyLine: -0.62,
    tail: '#4a1237', bands: ['#c8102e', '#d9a441', '#c8102e'], engine: '#4a1237', tip: '#c8102e', windowBand: null },
  indigo: { name: 'IndiGo', title: 'IndiGo', font: '700 {s}px "Avenir Next", Futura, sans-serif', ink: '#10218b', body: '#fafbfd', belly: '#10218b', bellyLine: -0.7,
    tail: '#10218b', bands: ['#2f7fe0'], engine: '#10218b', tip: '#10218b', windowBand: null },
  akasa: { name: 'Akasa Air', title: 'Akasa Air', font: '700 {s}px "Avenir Next", Futura, sans-serif', ink: '#5b1f8c', body: '#fdfcfb', belly: '#fdfcfb', bellyLine: -2,
    tail: '#ff6a13', bands: ['#5b1f8c', '#ff9a4d'], engine: '#5b1f8c', tip: '#ff6a13', windowBand: null, sweepColor: '#ff6a13' },
  spicejet: { name: 'SpiceJet', title: 'SpiceJet', font: 'italic 700 {s}px "Avenir Next", Futura, sans-serif', ink: '#d81f26', body: '#fcfaf7', belly: '#d81f26', bellyLine: -0.75,
    tail: '#d81f26', bands: ['#ffb81c'], engine: '#d81f26', tip: '#d81f26', windowBand: null, sweepColor: '#d81f26' },
  clearfield: { name: 'Clearfield', title: 'CLEARFIELD', font: '600 {s}px "Avenir Next", Futura, sans-serif', ink: '#0f5f63', body: '#f5f7f7', belly: '#c3ccd0', bellyLine: -0.7,
    tail: '#0f6f73', bands: ['#f08a24'], engine: '#0f6f73', tip: '#f08a24', windowBand: '#f08a24' },
  // Paint for other traffic only: invented and untitled.
  teal: { hidden: true, name: '', title: '', font: '600 {s}px sans-serif', ink: '#134a5a', body: '#f6f8f9', belly: '#d5dde1', bellyLine: -0.7,
    tail: '#1c7c86', bands: ['#e9f3f4'], engine: '#f0f2f3', tip: '#1c7c86', windowBand: null },
  ember: { hidden: true, name: '', title: '', font: '600 {s}px sans-serif', ink: '#7a1f1f', body: '#fbfaf8', belly: '#fbfaf8', bellyLine: -2,
    tail: '#a3262b', bands: ['#f3efe9'], engine: '#a3262b', tip: '#fbfaf8', windowBand: '#a3262b' },
};
