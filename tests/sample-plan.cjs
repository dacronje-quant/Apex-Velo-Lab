// A made-up plan of twelve weeks for the tests of js/velo-year-plan.js and the pages that show it. Real plans are
// personal and stay out of the repository (docs/YEAR-PLAN.md).
const START = '2027-01-04'; // a Monday
const add = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** `start`: the Monday it begins. */
function samplePlan(start = START) {
  const weeks = Array.from({ length: 12 }, (_, i) => {
    const n = i + 1, kind = n === 12 ? 'event' : n % 4 === 0 ? 'easy' : 'build', build = kind === 'build', up = Math.floor(i / 2) * 2.5;
    const s = [
      { d: 1, lift: build ? 'A' : 'light', role: 'liftA', main: [['Squat (Barbell)', build ? 3 : 2, 5, 80 + up]] },
      { d: 2, run: Math.min(5, 3 + i * 0.3) },
      { d: 3, ride: n === 4 ? 'test' : build ? `ss 3 ${8 + n}` : 'ss 2 10', ...(n === 4 ? { flag: 'FTP test' } : {}) },
      { d: 5, lift: build ? 'B' : 'light', role: 'liftB', main: [['Bench Press (Barbell)', build ? 3 : 2, 6, 60 + up]] },
      { d: 6, ride: `ez ${build ? 80 + n * 10 : 75}`, role: 'long' }
    ];
    if (n === 12) s.splice(3, 2, { d: 6, ride: 'ez 240', role: 'event', title: 'Lake ride, 100 km', flag: 'Lake ride 100 km', power: [62, 68], note: 'Eat 60 g of carbs an hour.' });
    return { start: add(start, 7 * i), block: n <= 6 ? 0 : 1, kind, s };
  });
  return {
    format: 'apex-plan', v: 1, id: 'sample', title: 'Spring', start, end: add(start, 83), about: 'Twelve weeks to a 100 km ride.',
    rules: { runCap: 150, runPace: 7 }, priority: ['long', 'liftA', 'key', 'liftB', 'run'],
    targets: [{ day: add(start, 24), ftp: [205, 215] }],
    blocks: [{ name: 'Base', why: 'Make a routine and ride mostly easily.' }, { name: 'Build', why: 'Raise the power you can hold.' }],
    lifts: {
      A: { title: 'Squat day', min: 60, heavyLegs: true, rir: [1, 2], rows: [['Seated Cable Row - V Grip (Cable)', 3, [8, 10], 50], ['Lateral Raise (Dumbbell)', 2, [12, 15], 8]], finish: 'Plank: 3 × 40 s.' },
      B: { title: 'Bench day', min: 55, rir: 2, rows: [['Lat Pulldown (Cable)', 3, [8, 10], 55], ['Hammer Curl (Dumbbell)', 2, [10, 12], null]] },
      light: { title: 'Light lift', min: 40, rir: 3, rows: [] }
    },
    tips: { [start]: 'Put your training days in your calendar.' },
    weeks
  };
}
module.exports = { samplePlan, START };
