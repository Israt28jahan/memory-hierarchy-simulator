/* Sample address traces. Each one can also set the configuration that shows its point best. */
(function (root) {
  'use strict';

  const hex = n => '0x' + n.toString(16).toUpperCase().padStart(3, '0');
  const lines = (comment, items) => comment.map(c => '# ' + c).concat(items).join('\n');

  function belady() {
    const pages = [1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5];
    return lines(
      ['Page reference string from the lecture: 1 2 3 4 1 2 5 1 2 3 4 5', 'Page size 256 bytes, so page p starts at address p x 256.'],
      pages.map(p => `R ${hex(p * 256)}     # page ${p}`)
    );
  }

  function loopTwice() {
    const items = [];
    for (let pass = 1; pass <= 2; pass++) {
      for (let i = 0; i < 16; i++) items.push(`R ${hex(0x200 + 4 * i)}${i === 0 ? `     # pass ${pass}` : ''}`);
    }
    return lines(['Read a 16-word array (4 bytes per word) two times.', 'Pass 1 shows spatial locality, pass 2 shows temporal locality.'], items);
  }

  function conflict() {
    const items = [];
    for (let i = 0; i < 8; i++) items.push(`R 0x000`, `R 0x040`);
    return lines(['0x000 and 0x040 are 64 bytes apart: in a 64-byte direct-mapped cache they use the same set.', 'Change the mapping to 2-way to remove the conflict misses.'], items);
  }

  function matrix(byRows) {
    const items = [];
    for (let a = 0; a < 8; a++) {
      for (let b = 0; b < 8; b++) {
        const [r, c] = byRows ? [a, b] : [b, a];
        items.push(`R ${hex(0x400 + (r * 8 + c) * 4)}     # A[${r}][${c}]`);
      }
    }
    return lines([
      `Read an 8 x 8 matrix of 4-byte words stored row by row at 0x400, ${byRows ? 'row by row (stride 4 bytes)' : 'column by column (stride 32 bytes)'}.`,
    ], items);
  }

  function writes() {
    const items = [];
    for (let i = 0; i < 16; i++) items.push(`R ${hex(0x300 + 4 * i)}`, `W ${hex(0x300 + 4 * i)}`);
    for (let i = 0; i < 16; i += 2) items.push(`R ${hex(0x500 + 4 * i)}`);
    return lines([
      'Update every word of a 16-word array (read, then write), then read another array.',
      'The second array uses the same cache sets, so the changed blocks are replaced.',
      'Compare memory writes for write-back and write-through.',
    ], items);
  }

  function random() {
    let seed = 2026;
    const next = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed; };
    const items = [];
    for (let i = 0; i < 40; i++) {
      const addr = next() % 4096 & ~3;
      items.push(`${next() % 4 === 0 ? 'W' : 'R'} ${hex(addr)}`);
    }
    return lines(['40 random reads and writes across the whole 4 KB virtual address space.'], items);
  }

  const PRESETS = [
    {
      id: 'belady',
      name: "Lecture reference string (Belady's anomaly)",
      config: { pageSize: 256, frames: 3, pagePolicy: 'FIFO', tlbEntries: 4, cacheSize: 64, blockSize: 8, ways: 1 },
      expect: 'FIFO gives 9 page faults with 3 frames but 10 with 4 frames; LRU gives 10 and OPT gives 7 with 3 frames',
      trace: belady(),
    },
    {
      id: 'loop',
      name: 'Loop over an array twice (locality)',
      config: { pageSize: 256, frames: 4, pagePolicy: 'LRU', tlbEntries: 4, cacheSize: 64, blockSize: 8, ways: 1 },
      expect: 'cache hit ratio 75% (8 misses in 32 reads), 1 page fault',
      trace: loopTwice(),
    },
    {
      id: 'conflict',
      name: 'Two addresses in the same cache set (conflict misses)',
      config: { pageSize: 256, frames: 4, pagePolicy: 'LRU', tlbEntries: 4, cacheSize: 64, blockSize: 8, ways: 1 },
      expect: 'direct mapped: 16 misses (0% hits); 2-way: 2 misses (87.5% hits)',
      trace: conflict(),
    },
    {
      id: 'rows',
      name: 'Matrix read by rows',
      config: { pageSize: 256, frames: 4, pagePolicy: 'LRU', tlbEntries: 4, cacheSize: 64, blockSize: 8, ways: 1 },
      expect: 'cache hit ratio 50% (every block of 8 bytes gives 1 miss and 1 hit)',
      trace: matrix(true),
    },
    {
      id: 'cols',
      name: 'Matrix read by columns',
      config: { pageSize: 256, frames: 4, pagePolicy: 'LRU', tlbEntries: 4, cacheSize: 64, blockSize: 8, ways: 1 },
      expect: 'cache hit ratio 0% with direct mapping; compare with "Matrix read by rows"',
      trace: matrix(false),
    },
    {
      id: 'writes',
      name: 'Update an array (write-back vs write-through)',
      config: { pageSize: 256, frames: 4, pagePolicy: 'LRU', tlbEntries: 4, cacheSize: 64, blockSize: 8, ways: 1, writePolicy: 'write-back' },
      expect: 'write-back: 8 memory writes (one per changed block); write-through: 16 (one per write)',
      trace: writes(),
    },
    {
      id: 'random',
      name: 'Random accesses (many page faults)',
      config: { pageSize: 256, frames: 4, pagePolicy: 'LRU', tlbEntries: 4, cacheSize: 64, blockSize: 8, ways: 2 },
      expect: null,
      trace: random(),
    },
  ];

  if (typeof module !== 'undefined' && module.exports) module.exports = PRESETS;
  else root.MEMORY_PRESETS = PRESETS;
})(typeof window !== 'undefined' ? window : globalThis);
