// Automated tests for the memory hierarchy engine.
// Run from the project folder with:  node tests/test.js
const path = require('path');
const dir = process.argv[2] || path.join(__dirname, '..');
const M = require(path.join(dir, 'js/engine.js'));
const PRESETS = require(path.join(dir, 'js/programs.js'));

let failures = 0;
const check = (name, cond, info) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info !== undefined ? '  ' + info : ''}`);
  if (!cond) failures += 1;
};

function runPreset(id, override = {}) {
  const p = PRESETS.find(x => x.id === id);
  const t = M.parseTrace(p.trace);
  if (t.errors.length) console.log(id, t.errors);
  const { config, errors } = M.checkConfig({ ...M.DEFAULT_CONFIG, ...p.config, ...override });
  if (errors.length) console.log(id, errors);
  const sys = new M.MemorySystem(config, t.accesses);
  return { sys, s: sys.run(), accesses: t.accesses };
}

// Page replacement with the lecture reference string
{
  const pages = [1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5];
  const f = M.compareFrames(pages, 5);
  check('FIFO 3 frames = 9 faults', f.FIFO[2] === 9, f.FIFO.join(','));
  check('FIFO 4 frames = 10 faults (Belady)', f.FIFO[3] === 10);
  check('LRU 3 frames = 10 faults', f.LRU[2] === 10, f.LRU.join(','));
  check('LRU 4 frames = 8 faults', f.LRU[3] === 8);
  check('OPT 3 frames = 7 faults', f.OPT[2] === 7, f.OPT.join(','));
  check('OPT 4 frames = 6 faults', f.OPT[3] === 6);
  const steps = M.simulatePages(pages, 3, 'FIFO').steps;
  check('FIFO frames after reference 7 = 5,1,2', steps[6].frames.join(',') === '5,1,2', steps[6].frames.join(','));
}

// The full system gives the same page faults as the page-only simulation
for (const policy of ['FIFO', 'LRU', 'OPT']) {
  for (const frames of [3, 4]) {
    const { s } = runPreset('belady', { pagePolicy: policy, frames, cacheSize: 64 });
    const expected = M.simulatePages([1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5], frames, policy).faults;
    check(`system ${policy} ${frames} frames faults = ${expected}`, s.pageFaults === expected, s.pageFaults);
  }
}

// Locality
{
  const { s } = runPreset('loop');
  check('loop: 32 accesses, 8 misses, 75%', s.n === 32 && s.cacheMisses === 8 && s.cacheHitRatio === 0.75, `${s.n} ${s.cacheMisses} ${s.cacheHitRatio}`);
  check('loop: 1 page fault, 1 TLB miss', s.pageFaults === 1 && s.tlbMisses === 1, `${s.pageFaults} ${s.tlbMisses}`);
}
{
  const a = runPreset('conflict').s;
  const b = runPreset('conflict', { ways: 2 }).s;
  check('conflict: direct mapped 16 misses', a.cacheMisses === 16, a.cacheMisses);
  check('conflict: 2-way 2 misses', b.cacheMisses === 2, b.cacheMisses);
}
{
  const r = runPreset('rows').s;
  const c = runPreset('cols').s;
  check('matrix rows 50%', r.cacheHitRatio === 0.5, r.cacheHitRatio);
  check('matrix cols 0%', c.cacheHitRatio === 0, c.cacheHitRatio);
  const full = runPreset('cols', { ways: 0 }).s;
  console.log('      cols fully associative hit ratio', full.cacheHitRatio);
}
{
  const wb = runPreset('writes', { writePolicy: 'write-back' }).s;
  const wt = runPreset('writes', { writePolicy: 'write-through' }).s;
  check('writes: write-back 8 memory writes', wb.memoryWrites === 8, wb.memoryWrites);
  check('writes: write-through 16 memory writes', wt.memoryWrites === 16, wt.memoryWrites);
}

// AMAT formula equals the measured average
for (const p of PRESETS) {
  for (const tlb of [0, 4]) {
    const { s } = runPreset(p.id, { tlbEntries: tlb });
    const formula = s.translationTime + s.dataTime;
    check(`AMAT ${p.id} tlb ${tlb}`, Math.abs(formula - s.averageTime) < 1e-6, `${s.averageTime.toFixed(3)} vs ${formula.toFixed(3)}`);
  }
}

// Lecture 18 example: tc = 160, tm = 960, h = 0.9 → T = 256 ns, efficiency 0.625
{
  const hC = 0.9, tc = 160, tm = 960;
  const T = hC * tc + (1 - hC) * (tc + tm);
  const eta = 1 / (1 + (tm / tc) * (1 - hC));
  check('lecture 18 example T = 256 ns', Math.abs(T - 256) < 1e-9, T);
  check('lecture 18 example efficiency = 0.625', Math.abs(eta - 0.625) < 1e-9, eta);
}

// Address fields
{
  const { config } = M.checkConfig({ ...M.DEFAULT_CONFIG });
  const g = M.geometry(config);
  check('geometry 256 B pages: 4-bit VPN, 8-bit offset', g.vpnBits === 4 && g.offsetBits === 8, `${g.vpnBits} ${g.offsetBits}`);
  check('geometry 4 frames: 10-bit PA', g.paBits === 10, g.paBits);
  check('geometry 64 B direct cache, 8 B blocks: tag 4, index 3, offset 3', g.tagBits === 4 && g.indexBits === 3 && g.blockBits === 3, `${g.tagBits} ${g.indexBits} ${g.blockBits}`);
  const sys = new M.MemorySystem(config, [{ op: 'R', va: 0x1A4 }]);
  const ev = sys.step();
  check('VA 0x1A4: VPN 1, offset 0xA4, frame 0, PA 0x0A4', ev.vpn === 1 && ev.offset === 0xA4 && ev.frame === 0 && ev.pa === 0xA4, `${ev.vpn} ${ev.offset} ${ev.frame} ${ev.pa}`);
  check('PA 0x0A4: tag 2, set 4, block offset 4', ev.tag === 2 && ev.set === 4 && ev.blockOffset === 4, `${ev.tag} ${ev.set} ${ev.blockOffset}`);
}

// Page eviction invalidates cache blocks and TLB entries
{
  const accesses = [0x000, 0x100, 0x000, 0x200, 0x000].map(va => ({ op: 'R', va }));
  const { config } = M.checkConfig({ ...M.DEFAULT_CONFIG, frames: 2, pagePolicy: 'FIFO', cacheSize: 64, ways: 0 });
  const sys = new M.MemorySystem(config, accesses);
  const evs = [];
  while (!sys.done) evs.push(sys.step());
  // page 2 replaces page 0 (FIFO) in frame 0 → its block must be gone, then page 0 faults again
  check('eviction: page 2 replaces page 0', evs[3].victimPage === 0 && evs[3].invalidatedLines === 1, `${evs[3].victimPage} ${evs[3].invalidatedLines}`);
  check('eviction: page 0 faults again and misses the cache', evs[4].page === 'fault' && evs[4].cache === 'miss', `${evs[4].page} ${evs[4].cache}`);
}

// Errors
{
  const t = M.parseTrace('R 0x1A4\nX 12\nR 0x1000\nW zz');
  const msg = t.errors.map(e => e.message).join(' | ');
  check('trace errors reported', t.errors.length === 3, msg);
  const c = M.checkConfig({ ...M.DEFAULT_CONFIG, cacheSize: 512, frames: 1, pageSize: 256 });
  check('config error: cache larger than memory', c.errors.some(e => e.includes('cannot be larger than main memory')), c.errors.join(' | '));
}

// Mapping comparison
{
  const p = PRESETS.find(x => x.id === 'conflict');
  const cmp = M.compareMappings({ ...M.DEFAULT_CONFIG, ...p.config }, M.parseTrace(p.trace).accesses);
  check('compareMappings: direct, 2-way, 4-way, fully', cmp.map(c => c.name).join(', ') === 'Direct mapped, 2-way set associative, 4-way set associative, Fully associative', cmp.map(c => `${c.name} ${c.hitRatio}`).join(' | '));
}

// Page numbers typed by the user
{
  const r = M.pagesToTrace('1 2 3 4 5 2 4 1 7 9 5', 256);
  check('page numbers: 11 reads, first at 0x100', r.errors.length === 0 && r.pages.length === 11 && M.parseTrace(r.trace).accesses[0].va === 0x100, r.pages.join(' '));
  const commas = M.pagesToTrace('1, 2,3', 256);
  check('page numbers: commas also separate', commas.errors.length === 0 && commas.pages.join(' ') === '1 2 3', commas.pages.join(' '));
  const big = M.pagesToTrace('1 2 20', 256);
  check('page numbers: page 20 too large for 256-byte pages', big.errors.some(e => e.includes('0 to 15')), big.errors.join(' | '));
  const bad = M.pagesToTrace('1 x 3', 256);
  check('page numbers: a word is refused', bad.errors.some(e => e.includes('"x" is not a page number')), bad.errors.join(' | '));
  const faults = (text, frames, policy) => {
    const t = M.pagesToTrace(text, 256);
    const { config } = M.checkConfig({ ...M.DEFAULT_CONFIG, frames, pagePolicy: policy });
    return new M.MemorySystem(config, M.parseTrace(t.trace).accesses).run().pageFaults;
  };
  const a = ['FIFO', 'LRU', 'OPT'].map(p => faults('1 2 3 4 5 2 4 1 7 9 5', 3, p));
  check('string 1 2 3 4 5 2 4 1 7 9 5, 3 frames: FIFO 10, LRU 10, OPT 8 misses', a.join(',') === '10,10,8', a.join(','));
  const b = ['FIFO', 'LRU', 'OPT'].map(p => faults('7 0 1 2 0 3 0 4 2 3 0 3 2 1 2 0 1 7 0 1', 3, p));
  check('textbook string 7 0 1 2 0 3 ..., 3 frames: FIFO 15, LRU 12, OPT 9 misses', b.join(',') === '15,12,9', b.join(','));
}

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
