/*
 * Memory hierarchy engine: virtual address → TLB → page table (with page replacement)
 * → physical address → cache → main memory.
 * No user-interface code here, so the engine can be tested on its own with Node.js.
 */
(function (root) {
  'use strict';

  const VA_BITS = 12; // virtual addresses 0x000 to 0xFFF
  const VA_SIZE = 1 << VA_BITS;
  const MAX_ACCESSES = 2000;

  const OPTIONS = {
    pageSize: [32, 64, 128, 256, 512, 1024],
    frames: [1, 2, 3, 4, 5, 6, 7, 8, 12, 16],
    pagePolicy: ['FIFO', 'LRU', 'OPT'],
    tlbEntries: [0, 2, 4, 8, 16],
    cacheSize: [16, 32, 64, 128, 256, 512],
    blockSize: [2, 4, 8, 16, 32],
    ways: [1, 2, 4, 8, 0], // 0 = fully associative
    cachePolicy: ['LRU', 'FIFO'],
    writePolicy: ['write-back', 'write-through'],
  };

  const DEFAULT_CONFIG = {
    pageSize: 256,
    frames: 4,
    pagePolicy: 'LRU',
    tlbEntries: 4,
    cacheSize: 64,
    blockSize: 8,
    ways: 1,
    cachePolicy: 'LRU',
    writePolicy: 'write-back',
    tTLB: 1,
    tCache: 10,
    tMem: 100,
    tDisk: 5000000,
  };

  const log2 = n => Math.round(Math.log2(n));
  const isPow2 = n => Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
  const hex = (n, digits) => '0x' + n.toString(16).toUpperCase().padStart(digits || 1, '0');

  /* ------------------------------------------------------------------ */
  /* Configuration                                                       */
  /* ------------------------------------------------------------------ */

  function checkConfig(config) {
    const c = { ...DEFAULT_CONFIG, ...config };
    const errors = [];
    if (!isPow2(c.pageSize) || c.pageSize < 16 || c.pageSize > 2048) errors.push('Page size must be a power of two from 16 to 2048 bytes.');
    if (!Number.isInteger(c.frames) || c.frames < 1 || c.frames > 64) errors.push('Number of frames must be from 1 to 64.');
    if (!OPTIONS.pagePolicy.includes(c.pagePolicy)) errors.push('Page replacement must be FIFO, LRU or OPT.');
    if (!Number.isInteger(c.tlbEntries) || c.tlbEntries < 0 || c.tlbEntries > 64) errors.push('TLB entries must be from 0 to 64.');
    if (!isPow2(c.cacheSize)) errors.push('Cache size must be a power of two.');
    if (!isPow2(c.blockSize)) errors.push('Block size must be a power of two.');
    if (c.blockSize > c.cacheSize) errors.push('The block size cannot be larger than the cache.');
    if (c.blockSize > c.pageSize) errors.push('The block size cannot be larger than the page size.');
    const blocks = c.cacheSize / c.blockSize;
    const ways = c.ways === 0 ? blocks : c.ways;
    if (!isPow2(ways) || ways > blocks) errors.push(`A cache with ${blocks} blocks cannot be ${ways}-way set associative.`);
    if (c.cacheSize > c.frames * c.pageSize) errors.push(`The cache (${c.cacheSize} bytes) cannot be larger than main memory (${c.frames} frame${c.frames > 1 ? 's' : ''} × ${c.pageSize} bytes).`);
    if (!OPTIONS.cachePolicy.includes(c.cachePolicy)) errors.push('Cache replacement must be LRU or FIFO.');
    if (!OPTIONS.writePolicy.includes(c.writePolicy)) errors.push('Write policy must be write-back or write-through.');
    ['tTLB', 'tCache', 'tMem', 'tDisk'].forEach(k => {
      if (!(Number(c[k]) >= 0)) errors.push('Access times must be zero or more.');
    });
    return { config: c, errors: [...new Set(errors)] };
  }

  /** Bit widths of every address field for a configuration. */
  function geometry(c) {
    const offsetBits = log2(c.pageSize);
    const vpnBits = VA_BITS - offsetBits;
    const physSize = c.frames * c.pageSize;
    const paBits = Math.max(offsetBits, Math.ceil(Math.log2(physSize)));
    const blocks = c.cacheSize / c.blockSize;
    const ways = c.ways === 0 ? blocks : c.ways;
    const sets = blocks / ways;
    const blockBits = log2(c.blockSize);
    const indexBits = log2(sets);
    const tagBits = paBits - indexBits - blockBits;
    return {
      vaBits: VA_BITS, offsetBits, vpnBits, pages: VA_SIZE / c.pageSize,
      paBits, frameBits: paBits - offsetBits, physSize,
      blocks, ways, sets, blockBits, indexBits, tagBits,
      mappingName: ways === 1 ? 'Direct mapped' : ways === blocks ? 'Fully associative' : `${ways}-way set associative`,
    };
  }

  /* ------------------------------------------------------------------ */
  /* Address trace                                                       */
  /* ------------------------------------------------------------------ */

  function parseAddress(token) {
    const t = token.trim();
    if (/^0x[0-9a-f]+$/i.test(t)) return parseInt(t.slice(2), 16);
    if (/^[0-9a-f]+h$/i.test(t)) return parseInt(t.slice(0, -1), 16);
    if (/^\d+$/.test(t)) return Number(t);
    return null;
  }

  /** Lines like "R 0x1A4", "W 420", "0x1A4" (a read). "#" starts a comment. Commas also separate accesses. */
  function parseTrace(text) {
    const accesses = [];
    const errors = [];
    text.replace(/\r/g, '').split('\n').forEach((raw, i) => {
      const line = raw.replace(/#.*$/, '').trim();
      if (!line) return;
      line.split(',').map(s => s.trim()).filter(Boolean).forEach(item => {
        const m = /^(?:([RW])\s*[:\s]\s*)?(\S+)$/i.exec(item);
        if (!m) { errors.push({ line: i + 1, message: `"${item}" should look like R 0x1A4 or W 0x1A4.` }); return; }
        const va = parseAddress(m[2]);
        if (va === null) { errors.push({ line: i + 1, message: `"${m[2]}" is not an address. Use hexadecimal like 0x1A4 or a decimal number.` }); return; }
        if (va >= VA_SIZE) { errors.push({ line: i + 1, message: `${hex(va, 3)} is outside the ${VA_BITS}-bit virtual address space (0x000 to ${hex(VA_SIZE - 1, 3)}).` }); return; }
        accesses.push({ op: (m[1] || 'R').toUpperCase(), va, line: i + 1 });
      });
    });
    if (accesses.length > MAX_ACCESSES) errors.push({ line: 1, message: `The trace has ${accesses.length} accesses. The limit is ${MAX_ACCESSES}.` });
    if (!accesses.length && !errors.length) errors.push({ line: 1, message: 'The trace has no addresses.' });
    return { accesses, errors };
  }

  /**
   * A page reference string such as "1 2 3 4 5 2 4 1" becomes a trace that reads
   * the first byte of each page (address = page x page size).
   */
  function pagesToTrace(text, pageSize) {
    const pageCount = VA_SIZE / pageSize;
    const tokens = String(text).split(/[\s,]+/).filter(Boolean);
    const errors = [];
    const pages = [];
    tokens.forEach(tok => {
      if (!/^\d+$/.test(tok)) {
        errors.push(`"${tok}" is not a page number. Type whole numbers such as 1 2 3 4.`);
        return;
      }
      const p = Number(tok);
      if (p >= pageCount) {
        errors.push(`Page ${p} is too large: with ${pageSize}-byte pages the pages are 0 to ${pageCount - 1}. Choose a smaller page size in Settings.`);
        return;
      }
      pages.push(p);
    });
    if (!tokens.length) errors.push('Type at least one page number, such as 1 2 3 4.');
    if (pages.length > MAX_ACCESSES) errors.push(`There are ${pages.length} page numbers. The limit is ${MAX_ACCESSES}.`);
    const lines = [`# Page reference string: ${pages.join(' ')}`, `# Page p is read at address p x ${pageSize}.`]
      .concat(pages.map(p => `R ${hex(p * pageSize, 3)}     # page ${p}`));
    return { pages, trace: lines.join('\n'), errors: [...new Set(errors)] };
  }

  /* ------------------------------------------------------------------ */
  /* Page replacement on its own (for the comparison chart)              */
  /* ------------------------------------------------------------------ */

  /** Index of the frame to replace. `frames` holds { page, loadedAt, lastUsed }; `future` is the page string. */
  function chooseVictim(frames, policy, future, now) {
    if (policy === 'FIFO') return argMin(frames, f => f.loadedAt);
    if (policy === 'LRU') return argMin(frames, f => f.lastUsed);
    // OPT: replace the page used farthest in the future (or never again); ties go to the oldest page
    let best = -1;
    let bestNext = -1;
    frames.forEach((f, i) => {
      let next = Infinity;
      for (let k = now + 1; k < future.length; k++) if (future[k] === f.page) { next = k; break; }
      if (best === -1 || next > bestNext || (next === bestNext && f.loadedAt < frames[best].loadedAt)) {
        best = i;
        bestNext = next;
      }
    });
    return best;
  }

  function argMin(list, key) {
    let best = 0;
    list.forEach((item, i) => { if (key(item) < key(list[best])) best = i; });
    return best;
  }

  /** Runs a page reference string and returns the number of faults and the frame contents after each reference. */
  function simulatePages(pages, frameCount, policy) {
    const frames = [];
    const steps = [];
    let faults = 0;
    pages.forEach((page, t) => {
      let slot = frames.findIndex(f => f && f.page === page);
      let fault = false;
      let victim = null;
      if (slot === -1) {
        fault = true;
        faults += 1;
        if (frames.length < frameCount) {
          slot = frames.length;
          frames.push(null);
        } else {
          slot = chooseVictim(frames, policy, pages, t);
          victim = frames[slot].page;
        }
        frames[slot] = { page, loadedAt: t, lastUsed: t };
      } else {
        frames[slot].lastUsed = t;
      }
      steps.push({ page, fault, slot, victim, frames: frames.map(f => (f ? f.page : null)) });
    });
    return { faults, steps };
  }

  /* ------------------------------------------------------------------ */
  /* The memory system                                                   */
  /* ------------------------------------------------------------------ */

  class MemorySystem {
    constructor(config, accesses) {
      this.config = { ...DEFAULT_CONFIG, ...config };
      this.geo = geometry(this.config);
      this.accesses = accesses;
      this.pageString = accesses.map(a => a.va >> this.geo.offsetBits);
      this.reset();
    }

    reset() {
      const c = this.config;
      const g = this.geo;
      this.t = 0;
      this.pageTable = Array.from({ length: g.pages }, () => ({ valid: false, frame: null, loadedAt: null, lastUsed: null }));
      this.frames = Array.from({ length: c.frames }, () => ({ page: null, loadedAt: null, lastUsed: null }));
      this.tlb = Array.from({ length: c.tlbEntries }, () => null); // fully associative, fixed slots
      this.cache = Array.from({ length: g.sets }, () => Array.from({ length: g.ways }, () => ({ valid: false, tag: 0, dirty: false, loadedAt: 0, lastUsed: 0 })));
      this.history = [];
      this.stats = {
        accesses: 0, reads: 0, writes: 0,
        tlbHits: 0, tlbMisses: 0,
        pageFaults: 0,
        cacheHits: 0, cacheMisses: 0,
        writeBacks: 0, writeThroughs: 0,
        totalTime: 0,
      };
      this.done = this.accesses.length === 0;
    }

    /** Carries out the next access and returns an event that describes every step. */
    step() {
      if (this.done) return null;
      const c = this.config;
      const g = this.geo;
      const acc = this.accesses[this.t];
      const now = ++this.t; // 1-based time stamp
      const s = this.stats;
      s.accesses += 1;
      if (acc.op === 'W') s.writes += 1; else s.reads += 1;

      const vpn = acc.va >> g.offsetBits;
      const offset = acc.va & (c.pageSize - 1);
      const ev = {
        index: now, op: acc.op, va: acc.va, vpn, offset,
        tlb: c.tlbEntries ? 'miss' : 'off', tlbSlot: null,
        page: 'hit', frame: null, victimPage: null, freeFrame: false, invalidatedLines: 0,
        pa: 0, tag: 0, set: 0, blockOffset: 0, way: null,
        cache: 'miss', evicted: null, writeBack: false, memWrite: false,
        time: 0, timeParts: [],
      };

      // 1. TLB lookup
      let frame = null;
      if (c.tlbEntries) {
        ev.timeParts.push(['TLB', c.tTLB]);
        const slot = this.tlb.findIndex(e => e && e.vpn === vpn);
        if (slot !== -1) {
          ev.tlb = 'hit';
          ev.tlbSlot = slot;
          this.tlb[slot].lastUsed = now;
          frame = this.tlb[slot].frame;
          s.tlbHits += 1;
        } else {
          s.tlbMisses += 1;
        }
      }

      // 2. Page table (in main memory) on a TLB miss
      if (frame === null) {
        ev.timeParts.push(['Page table', c.tMem]);
        const pte = this.pageTable[vpn];
        if (pte.valid) {
          frame = pte.frame;
        } else {
          ev.page = 'fault';
          s.pageFaults += 1;
          ev.timeParts.push(['Disk', c.tDisk]);
          frame = this.frames.findIndex(f => f.page === null);
          if (frame !== -1) {
            ev.freeFrame = true;
          } else {
            frame = chooseVictim(this.frames, c.pagePolicy, this.pageString, now - 1);
            ev.victimPage = this.frames[frame].page;
            ev.invalidatedLines = this.evictPage(ev.victimPage, frame, ev);
          }
          this.frames[frame] = { page: vpn, loadedAt: now, lastUsed: now };
          Object.assign(pte, { valid: true, frame, loadedAt: now, lastUsed: now });
        }
        if (c.tlbEntries) {
          let slot = this.tlb.findIndex(e => !e);
          if (slot === -1) {
            slot = argMin(this.tlb, e => e.lastUsed); // LRU
            ev.tlbReplaced = this.tlb[slot].vpn;
          }
          this.tlb[slot] = { vpn, frame, lastUsed: now };
          ev.tlbSlot = slot;
        }
      }
      ev.frame = frame;
      this.frames[frame].lastUsed = now;
      this.pageTable[vpn].lastUsed = now;

      // 3. Physical address and cache fields
      const pa = frame * c.pageSize + offset;
      ev.pa = pa;
      ev.blockOffset = pa & (c.blockSize - 1);
      ev.set = (pa >> g.blockBits) & (g.sets - 1);
      ev.tag = pa >> (g.blockBits + g.indexBits);

      // 4. Cache lookup
      ev.timeParts.push(['Cache', c.tCache]);
      const set = this.cache[ev.set];
      let way = set.findIndex(l => l.valid && l.tag === ev.tag);
      if (way !== -1) {
        ev.cache = 'hit';
        s.cacheHits += 1;
      } else {
        s.cacheMisses += 1;
        ev.timeParts.push(['Main memory', c.tMem]);
        way = set.findIndex(l => !l.valid);
        if (way === -1) {
          way = c.cachePolicy === 'FIFO' ? argMin(set, l => l.loadedAt) : argMin(set, l => l.lastUsed);
          const old = set[way];
          ev.evicted = { tag: old.tag, dirty: old.dirty, base: this.blockBase(old.tag, ev.set) };
          if (old.dirty) { ev.writeBack = true; s.writeBacks += 1; }
        }
        set[way] = { valid: true, tag: ev.tag, dirty: false, loadedAt: now, lastUsed: now };
      }
      ev.way = way;
      set[way].lastUsed = now;
      if (acc.op === 'W') {
        if (c.writePolicy === 'write-back') set[way].dirty = true;
        else { ev.memWrite = true; s.writeThroughs += 1; }
      }

      ev.framesAfter = this.frames.map(f => f.page);
      ev.time = ev.timeParts.reduce((sum, p) => sum + p[1], 0);
      s.totalTime += ev.time;
      this.history.push(ev);
      if (this.t >= this.accesses.length) this.done = true;
      return ev;
    }

    blockBase(tag, setIndex) {
      const g = this.geo;
      return ((tag << g.indexBits) | setIndex) << g.blockBits;
    }

    /** A page leaves memory: remove it from the page table and TLB, and invalidate its cache blocks. */
    evictPage(page, frame, ev) {
      const pte = this.pageTable[page];
      Object.assign(pte, { valid: false, frame: null });
      const tlbSlot = this.tlb.findIndex(e => e && e.vpn === page);
      if (tlbSlot !== -1) this.tlb[tlbSlot] = null;
      const c = this.config;
      const low = frame * c.pageSize;
      const high = low + c.pageSize;
      let count = 0;
      this.cache.forEach((set, si) => set.forEach(line => {
        if (!line.valid) return;
        const base = this.blockBase(line.tag, si);
        if (base >= low && base < high) {
          if (line.dirty) { this.stats.writeBacks += 1; ev.pageWriteBacks = (ev.pageWriteBacks || 0) + 1; }
          line.valid = false;
          line.dirty = false;
          count += 1;
        }
      }));
      return count;
    }

    run() {
      while (!this.done) this.step();
      return this.summary();
    }

    summary() {
      const c = this.config;
      const s = this.stats;
      const n = s.accesses;
      const hC = n ? s.cacheHits / n : 0;
      const hT = n && c.tlbEntries ? s.tlbHits / n : 0;
      const pf = n ? s.pageFaults / n : 0;
      const gamma = c.tCache ? c.tMem / c.tCache : 0;
      const translation = c.tlbEntries ? c.tTLB + (1 - hT) * c.tMem : c.tMem;
      const data = c.tCache + (1 - hC) * c.tMem + pf * c.tDisk;
      return {
        n,
        cacheHitRatio: hC,
        tlbHitRatio: hT,
        pageFaultRate: pf,
        // Lecture 18, equation 5.7: T = h tc + (1 - h)(tc + tm)
        cacheOnlyTime: hC * c.tCache + (1 - hC) * (c.tCache + c.tMem),
        gamma,
        efficiency: c.tCache ? 1 / (1 + gamma * (1 - hC)) : 0,
        // Hierarchical: T = F(S0) t1 + F(S1) t2 + F(S2) t3 with F(S0) = 1, F(S1) = 1 - H(cache), F(S2) = page fault rate
        dataTime: data,
        translationTime: translation,
        averageTime: n ? s.totalTime / n : 0,
        memoryWrites: s.writeBacks + s.writeThroughs,
        ...s,
      };
    }
  }

  /** Cache hit ratio of the same trace for each kind of mapping (everything else unchanged). */
  function compareMappings(config, accesses) {
    const blocks = config.cacheSize / config.blockSize;
    const list = [1, 2, 4, 8, 0].filter(w => (w === 0 ? true : w < blocks)).filter((w, i, arr) => arr.indexOf(w) === i);
    return list.map(ways => {
      const sys = new MemorySystem({ ...config, ways }, accesses);
      const sum = sys.run();
      return { ways, name: sys.geo.mappingName, hitRatio: sum.cacheHitRatio, misses: sum.cacheMisses };
    });
  }

  /** Page faults of the trace's page string for 1 to maxFrames frames, for every policy. */
  function compareFrames(pageString, maxFrames) {
    const result = {};
    OPTIONS.pagePolicy.forEach(policy => {
      result[policy] = [];
      for (let f = 1; f <= maxFrames; f++) result[policy].push(simulatePages(pageString, f, policy).faults);
    });
    return result;
  }

  const api = {
    VA_BITS, VA_SIZE, MAX_ACCESSES, OPTIONS, DEFAULT_CONFIG,
    checkConfig, geometry, parseTrace, pagesToTrace, simulatePages, chooseVictim, MemorySystem, compareMappings, compareFrames, hex,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MemoryEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
