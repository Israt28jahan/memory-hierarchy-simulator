/* User interface for the memory hierarchy simulator. All memory logic lives in engine.js. */
(function () {
  'use strict';

  const M = window.MemoryEngine;
  const PRESETS = window.MEMORY_PRESETS;
  const $ = id => document.getElementById(id);
  const hex = M.hex;
  const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
  const fmt = v => nf.format(v);
  const pct = x => `${(x * 100).toFixed(1)}%`;
  const PLURALS = { access: 'accesses', entry: 'entries', miss: 'misses' };
  const plural = (n, word) => `${n} ${n === 1 ? word : PLURALS[word] || word + 's'}`;

  const SELECTS = [
    ['cfgPageSize', 'pageSize', v => `${v} bytes`],
    ['cfgFrames', 'frames', v => `${v}`],
    ['cfgPagePolicy', 'pagePolicy', v => ({ FIFO: 'FIFO', LRU: 'LRU', OPT: 'Optimal (OPT)' }[v])],
    ['cfgTlb', 'tlbEntries', v => (v === 0 ? 'No TLB' : `${v} entries`)],
    ['cfgCacheSize', 'cacheSize', v => `${v} bytes`],
    ['cfgBlockSize', 'blockSize', v => `${v} bytes`],
    ['cfgWays', 'ways', v => (v === 0 ? 'Fully associative' : v === 1 ? 'Direct mapped' : `${v}-way set associative`)],
    ['cfgCachePolicy', 'cachePolicy', v => v],
    ['cfgWritePolicy', 'writePolicy', v => (v === 'write-back' ? 'Write-back' : 'Write-through')],
  ];
  const NUMBERS = [['cfgTTLB', 'tTLB'], ['cfgTCache', 'tCache'], ['cfgTMem', 'tMem'], ['cfgTDisk', 'tDisk']];
  const NUMERIC_KEYS = ['pageSize', 'frames', 'tlbEntries', 'cacheSize', 'blockSize', 'ways'];

  const state = { accesses: [], sys: null, ev: null, timer: null, preset: null, compare: null, traceDirty: false, pageMode: false };

  /* ------------------------------------------------------------------ */
  /* Settings form                                                       */
  /* ------------------------------------------------------------------ */

  function buildForm() {
    PRESETS.forEach(p => {
      const o = document.createElement('option');
      o.value = p.id;
      o.textContent = p.name;
      $('presetSelect').append(o);
    });
    const own = document.createElement('option');
    own.value = 'custom';
    own.textContent = 'Your own trace';
    $('presetSelect').append(own);
    SELECTS.forEach(([id, key, label]) => {
      const sel = $(id);
      M.OPTIONS[key].forEach(v => {
        const o = document.createElement('option');
        o.value = String(v);
        o.textContent = label(v);
        sel.append(o);
      });
    });
  }

  function writeConfig(config) {
    SELECTS.forEach(([id, key]) => { $(id).value = String(config[key]); });
    NUMBERS.forEach(([id, key]) => { $(id).value = String(config[key]); });
  }

  function readConfig() {
    const c = {};
    SELECTS.forEach(([id, key]) => {
      const v = $(id).value;
      c[key] = NUMERIC_KEYS.includes(key) ? Number(v) : v;
    });
    NUMBERS.forEach(([id, key]) => { c[key] = Number($(id).value); });
    return c;
  }

  /* ------------------------------------------------------------------ */
  /* Actions                                                             */
  /* ------------------------------------------------------------------ */

  function setStatus(text, kind) {
    const bar = $('statusBar');
    bar.textContent = text;
    bar.className = 'status' + (kind ? ' ' + kind : '');
  }

  function selectPreset(id) {
    if (id === 'custom') { loadTrace(); return; }
    state.pageMode = false;
    stopRun();
    state.preset = PRESETS.find(p => p.id === id) || PRESETS[0];
    $('presetSelect').value = state.preset.id;
    $('trace').value = state.preset.trace;
    writeConfig({ ...M.DEFAULT_CONFIG, ...state.preset.config });
    loadTrace();
  }

  function loadTrace() {
    stopRun();
    const parsed = M.parseTrace($('trace').value);
    renderTraceErrors(parsed.errors);
    state.traceDirty = false;
    if (parsed.errors.length) {
      state.accesses = [];
      state.sys = null;
      state.ev = null;
      setStatus(`The trace has ${plural(parsed.errors.length, 'error')}. Fix ${parsed.errors.length > 1 ? 'them' : 'it'}, then press Load trace.`, 'bad');
      render();
      return;
    }
    state.accesses = parsed.accesses;
    if (state.preset && $('trace').value.trim() !== state.preset.trace.trim()) state.preset = null;
    if (!state.preset) $('presetSelect').value = 'custom';
    if (build()) setStatus(`Loaded ${plural(state.accesses.length, 'access')}. Press Step one access to send the first address through the memory system.`);
  }

  /** Page numbers typed in the box become a trace, which is loaded and run to the end. */
  function usePages() {
    stopRun();
    const list = $('pagesErrors');
    list.innerHTML = '';
    const { config, errors: configErrors } = M.checkConfig(readConfig());
    if (configErrors.length) {
      renderConfigErrors(configErrors);
      setStatus('These settings cannot work together. Change the settings shown in red.', 'bad');
      return;
    }
    const result = M.pagesToTrace($('pagesInput').value, config.pageSize);
    if (result.errors.length) {
      result.errors.forEach(message => {
        const li = document.createElement('li');
        li.textContent = message;
        list.append(li);
      });
      setStatus('Fix the page numbers, then press Find hits and misses.', 'bad');
      return;
    }
    state.preset = null;
    state.pageMode = true;
    $('trace').value = result.trace;
    loadTrace();
    if (state.sys) runToEnd();
  }

  /** FIFO, LRU and OPT on the loaded page string with the current number of frames. */
  function hitMissRows(sys) {
    const frames = sys.config.frames;
    const n = sys.pageString.length;
    return SERIES.map(s => {
      const misses = M.simulatePages(sys.pageString, frames, s.key).faults;
      const current = s.key === sys.config.pagePolicy;
      return `<tr class="${current ? 'current' : ''}"><td>${s.key === 'OPT' ? 'OPT (optimal)' : s.key}${current ? ' (current)' : ''}</td>`
        + `<td class="num">${misses}</td><td class="num">${n - misses}</td><td class="num">${pct((n - misses) / n)}</td></tr>`;
    }).join('');
  }

  function renderPagesResult() {
    const box = $('pagesResult');
    const sys = state.sys;
    if (!state.pageMode || !sys) { box.innerHTML = ''; return; }
    box.innerHTML = `<p class="pages-result-title">Result with ${plural(sys.config.frames, 'frame')}</p>`
      + `<table class="grid hm"><thead><tr><th>Policy</th><th>Misses</th><th>Hits</th><th>Hit ratio</th></tr></thead>`
      + `<tbody>${hitMissRows(sys)}</tbody></table>`
      + `<p class="hint">Misses are page faults. Change Frames in Settings to try another number of frames.</p>`;
  }

  /** Creates a fresh memory system from the form and the loaded trace. Returns false when the settings are invalid. */
  function build() {
    stopRun();
    const { config, errors } = M.checkConfig(readConfig());
    renderConfigErrors(errors);
    state.ev = null;
    if (errors.length) {
      state.sys = null;
      state.compare = null;
      setStatus('These settings cannot work together. Change the settings shown in red.', 'bad');
      render();
      return false;
    }
    if (!state.accesses.length) {
      state.sys = null;
      render();
      return false;
    }
    state.sys = new M.MemorySystem(config, state.accesses);
    state.compare = {
      frames: M.compareFrames(state.sys.pageString, 8),
      mappings: M.compareMappings(config, state.accesses),
    };
    render();
    renderCompare();
    return true;
  }

  function applySettings() {
    if (build()) setStatus('Settings changed. The run starts again from the first access.');
  }

  function resetRun() {
    if (!state.sys) return;
    stopRun();
    state.sys.reset();
    state.ev = null;
    setStatus('Reset. Press Step one access to start again.');
    render();
  }

  function step() {
    const sys = state.sys;
    if (!sys || sys.done) { stopRun(); return; }
    state.ev = sys.step();
    if (sys.done) finish();
    render();
  }

  function runToEnd() {
    const sys = state.sys;
    if (!sys) return;
    stopRun();
    while (!sys.done) state.ev = sys.step();
    finish();
    render();
  }

  function presetUnchanged() {
    const p = state.preset;
    if (!p || $('trace').value.trim() !== p.trace.trim()) return false;
    const c = state.sys.config;
    return Object.keys(p.config).every(k => c[k] === p.config[k]);
  }

  function finish() {
    stopRun();
    const s = state.sys.summary();
    const c = state.sys.config;
    let text = `Finished ${plural(s.n, 'access')}. Pages (${c.pagePolicy}, ${plural(c.frames, 'frame')}): `
      + `${plural(s.n - s.pageFaults, 'hit')} and ${plural(s.pageFaults, 'miss')} (page faults). `
      + `${c.tlbEntries ? `TLB hit ratio ${pct(s.tlbHitRatio)}, ` : ''}cache hit ratio ${pct(s.cacheHitRatio)}, `
      + `average time ${fmt(s.averageTime)} ns per access.`;
    if (state.preset && state.preset.expect && presetUnchanged()) text += ` Expected: ${state.preset.expect}.`;
    setStatus(text, 'good');
  }

  function toggleRun() {
    if (state.timer) { stopRun(); return; }
    if (!state.sys || state.sys.done) return;
    state.timer = setInterval(step, 1000 / Number($('speedSelect').value));
    $('runBtn').textContent = 'Pause';
    $('runBtn').classList.add('running');
  }

  function stopRun() {
    if (state.timer) clearInterval(state.timer);
    state.timer = null;
    $('runBtn').textContent = 'Run';
    $('runBtn').classList.remove('running');
  }

  /* ------------------------------------------------------------------ */
  /* Rendering                                                           */
  /* ------------------------------------------------------------------ */

  function render() {
    const ready = Boolean(state.sys) && !state.sys.done;
    $('stepBtn').disabled = !ready;
    $('runBtn').disabled = !ready;
    $('finishBtn').disabled = !ready;
    $('resetBtn').disabled = !state.sys;
    renderStats();
    renderGeometry();
    renderPath();
    renderTlb();
    renderPageTable();
    renderCache();
    renderFrames();
    renderPerformance();
    renderHistory();
    renderPagesResult();
    if (!state.sys) $('compare').innerHTML = '<p class="hint">Load a trace with valid settings to compare policies.</p>';
  }

  function renderTraceErrors(errors) {
    const list = $('errorList');
    list.innerHTML = '';
    errors.forEach(e => {
      const li = document.createElement('li');
      li.textContent = `Line ${e.line}: ${e.message}`;
      list.append(li);
    });
  }

  function renderConfigErrors(errors) {
    const list = $('configErrors');
    list.innerHTML = '';
    errors.forEach(e => {
      const li = document.createElement('li');
      li.textContent = e;
      list.append(li);
    });
  }

  function shortTime(ns) {
    if (ns >= 1e6) return `${(ns / 1e6).toFixed(2)} ms`;
    if (ns >= 1e3) return `${(ns / 1e3).toFixed(2)} µs`;
    return `${ns.toFixed(1)} ns`;
  }

  function renderStats() {
    const sys = state.sys;
    const s = sys ? sys.summary() : null;
    $('statAccess').textContent = sys ? `${sys.t}/${sys.accesses.length}` : '0';
    $('statTlb').textContent = s && s.n ? (sys.config.tlbEntries ? pct(s.tlbHitRatio) : 'Off') : '–';
    $('statFaults').textContent = s ? s.pageFaults : 0;
    $('statCache').textContent = s && s.n ? pct(s.cacheHitRatio) : '–';
    $('statTime').textContent = s && s.n ? shortTime(s.averageTime) : '–';
  }

  function renderGeometry() {
    const { config, errors } = M.checkConfig(readConfig());
    if (errors.length) { $('geometry').innerHTML = ''; return; }
    const g = M.geometry(config);
    $('geometry').innerHTML = `
      <p><b>Virtual address</b>: ${g.vaBits} bits = ${g.vpnBits}-bit page number + ${g.offsetBits}-bit offset (${g.pages} pages of ${config.pageSize} bytes).</p>
      <p><b>Physical address</b>: ${g.paBits} bits = ${g.frameBits}-bit frame number + ${g.offsetBits}-bit offset (${plural(config.frames, 'frame')}, ${fmt(g.physSize)} bytes).</p>
      <p><b>Cache</b>: ${g.blocks} blocks of ${config.blockSize} bytes, ${g.mappingName.toLowerCase()} (${plural(g.sets, 'set')} × ${plural(g.ways, 'way')}). Tag ${g.tagBits} + set ${g.indexBits} + byte ${g.blockBits} bits.</p>`;
  }

  function bitsOf(value, width) {
    if (width <= 0) return '';
    return value.toString(2).padStart(width, '0').slice(-width);
  }

  function field(cls, value, width, name, sub) {
    const bits = bitsOf(value, width);
    if (!bits) return '';
    return `<div class="field ${cls}"><div class="bits">${[...bits].map(b => `<span class="bit">${b}</span>`).join('')}</div>`
      + `<span class="fname">${name}<small>${sub}</small></span></div>`;
  }

  function addr(label, detail, value, fields) {
    return `<div class="addr"><div class="addr-label"><span><b>${label}</b> ${detail}</span>${value ? `<code>${value}</code>` : ''}</div>`
      + `<div class="fields">${fields.join('')}</div></div>`;
  }

  const chip = (kind, text) => `<span class="chip ${kind}">${text}</span>`;

  function stepsList(items) {
    return `<ol class="steps">${items.map(([cls, title, badge, text]) => `<li class="${cls}"><b>${title}</b>${badge}${text}</li>`).join('')}</ol>`;
  }

  function renderPath() {
    const sys = state.sys;
    const ev = state.ev;
    const box = $('path');
    if (!sys) {
      $('pathLabel').textContent = 'No trace loaded';
      box.innerHTML = '<p class="path-empty">Load a trace to start.</p>';
      return;
    }
    if (!ev) {
      const first = sys.accesses[0];
      $('pathLabel').textContent = `0 of ${sys.accesses.length} accesses`;
      box.innerHTML = `<p class="path-empty">Press <b>Step one access</b>. The first address, <code>${first.op} ${hex(first.va, 3)}</code>, will be split into its bit fields here and followed through the TLB, the page table and the cache.</p>`;
      return;
    }
    const g = sys.geo;
    const c = sys.config;
    $('pathLabel').textContent = `Access ${ev.index} of ${sys.accesses.length}`;
    const opWord = ev.op === 'W' ? 'Write' : 'Read';
    let html = `<p class="path-access">${opWord} <code>${hex(ev.va, 3)}</code></p>`;

    html += addr('Virtual address', `(${g.vaBits} bits)`, hex(ev.va, 3), [
      field('f-page', ev.vpn, g.vpnBits, `Page ${ev.vpn}`, `${g.vpnBits} bits`),
      field('f-off', ev.offset, g.offsetBits, `Offset ${hex(ev.offset, 2)}`, `${g.offsetBits} bits`),
    ]);

    const tSteps = [];
    if (c.tlbEntries) {
      if (ev.tlb === 'hit') tSteps.push(['ok', 'TLB', chip('hit', 'Hit'), `Page ${ev.vpn} is in TLB slot ${ev.tlbSlot}, so frame ${ev.frame} is known at once.`]);
      else tSteps.push(['slow', 'TLB', chip('miss', 'Miss'), `Page ${ev.vpn} is not in the TLB, so the page table in main memory is read.`]);
    } else {
      tSteps.push(['', 'TLB', chip('off', 'Off'), 'There is no TLB, so every access reads the page table in main memory.']);
    }
    if (ev.tlb !== 'hit') {
      if (ev.page === 'hit') {
        tSteps.push(['ok', 'Page table', chip('hit', 'Valid'), `Page ${ev.vpn} is in frame ${ev.frame}.`]);
      } else {
        const why = { FIFO: 'the page loaded first', LRU: 'the least recently used page', OPT: 'the page used farthest in the future' }[c.pagePolicy];
        let t = `Page ${ev.vpn} is not in main memory. It is read from disk into frame ${ev.frame}`;
        t += ev.freeFrame ? ', which was free.' : `, replacing page ${ev.victimPage} (${c.pagePolicy}: ${why}).`;
        if (ev.invalidatedLines) {
          t += ` ${plural(ev.invalidatedLines, 'cache block')} of page ${ev.victimPage} ${ev.invalidatedLines === 1 ? 'is' : 'are'} removed from the cache`
            + `${ev.pageWriteBacks ? `, ${ev.pageWriteBacks} written back first` : ''}.`;
        }
        tSteps.push(['bad', 'Page table', chip('fault', 'Page fault'), t]);
      }
      if (c.tlbEntries) {
        tSteps.push(['', 'TLB update', '', `Page ${ev.vpn} → frame ${ev.frame} is saved in TLB slot ${ev.tlbSlot}${ev.tlbReplaced !== undefined ? `, replacing page ${ev.tlbReplaced} (least recently used)` : ''}.`]);
      }
    }
    html += stepsList(tSteps);

    html += addr('Physical address', `(${g.paBits} bits)`, hex(ev.pa, 3), [
      field('f-frame', ev.frame, g.frameBits, `Frame ${ev.frame}`, `${g.frameBits} bits`),
      field('f-off', ev.offset, g.offsetBits, `Offset ${hex(ev.offset, 2)}`, 'unchanged'),
    ]);

    html += addr('The same physical address, as the cache reads it', `(${g.mappingName.toLowerCase()})`, '', [
      field('f-tag', ev.tag, g.tagBits, `Tag ${hex(ev.tag)}`, `${g.tagBits} bits`),
      g.indexBits ? field('f-index', ev.set, g.indexBits, `Set ${ev.set}`, `${g.indexBits} bits`) : '',
      field('f-off', ev.blockOffset, g.blockBits, `Byte ${ev.blockOffset}`, `${g.blockBits} bits`),
    ]);

    const base = ev.pa - ev.blockOffset;
    const where = g.indexBits ? `Set ${ev.set}` : 'The cache';
    let writeNote = '';
    if (ev.op === 'W') {
      writeNote = c.writePolicy === 'write-back'
        ? ' The block is marked dirty (D): main memory is updated later, when the block is replaced.'
        : ' The new value is also written to main memory (write-through).';
    }
    const cSteps = [];
    if (ev.cache === 'hit') {
      cSteps.push(['ok', 'Cache', chip('hit', 'Hit'), `${where} holds tag ${hex(ev.tag)} in way ${ev.way}, so the ${opWord.toLowerCase()} is served by the cache.${writeNote}`]);
    } else {
      let t = `${where} does not hold tag ${hex(ev.tag)}. Block ${hex(base, 3)} to ${hex(base + c.blockSize - 1, 3)} is copied from main memory into way ${ev.way}`;
      t += ev.evicted
        ? `, replacing the block at ${hex(ev.evicted.base, 3)} (${c.cachePolicy})${ev.writeBack ? '. That block was changed, so it is written back to main memory first.' : '.'}`
        : '.';
      cSteps.push(['slow', 'Cache', chip('miss', 'Miss'), t + writeNote]);
    }
    html += stepsList(cSteps);

    html += `<p class="time-line">Time for this access: ${ev.timeParts.map(([n, v]) => `${n} ${fmt(v)}`).join(' + ')} = <b>${fmt(ev.time)} ns</b></p>`;
    box.innerHTML = html;
  }

  function renderTlb() {
    const sys = state.sys;
    const table = $('tlbTable');
    if (!sys) { table.innerHTML = ''; return; }
    if (!sys.config.tlbEntries) {
      $('tlbHint').textContent = 'Off';
      table.innerHTML = '<tbody><tr><td>No TLB. Every access reads the page table.</td></tr></tbody>';
      return;
    }
    $('tlbHint').textContent = `${plural(sys.config.tlbEntries, 'entry')}, fully associative, LRU`;
    const ev = state.ev;
    let html = '<thead><tr><th>Slot</th><th>Page</th><th>Frame</th><th>Last used</th></tr></thead><tbody>';
    sys.tlb.forEach((e, i) => {
      let cls = '';
      if (ev && ev.tlbSlot === i) cls = ev.tlb === 'hit' ? 'row-hit' : 'row-new';
      html += e
        ? `<tr class="${cls}"><td class="num">${i}</td><td class="num">${e.vpn}</td><td class="num">${e.frame}</td><td class="num">${e.lastUsed}</td></tr>`
        : `<tr class="row-invalid"><td class="num">${i}</td><td colspan="3">empty</td></tr>`;
    });
    table.innerHTML = html + '</tbody>';
  }

  function renderPageTable() {
    const sys = state.sys;
    const table = $('ptTable');
    if (!sys) { table.innerHTML = ''; $('ptHint').textContent = ''; return; }
    const ev = state.ev;
    $('ptHint').textContent = `${sys.geo.pages} pages of ${sys.config.pageSize} bytes`;
    let html = '<thead><tr><th>Page</th><th>Valid</th><th>Frame</th><th>Loaded</th><th>Used</th></tr></thead><tbody>';
    sys.pageTable.forEach((p, vpn) => {
      let cls = p.valid ? '' : 'row-invalid';
      if (ev && ev.vpn === vpn) cls = ev.page === 'fault' ? 'row-fault' : 'row-hit';
      html += `<tr class="${cls}" data-vpn="${vpn}"><td class="num">${vpn}</td><td class="num">${p.valid ? 1 : 0}</td>`
        + `<td class="num">${p.valid ? p.frame : '–'}</td><td class="num">${p.valid ? p.loadedAt : '–'}</td><td class="num">${p.valid ? p.lastUsed : '–'}</td></tr>`;
    });
    table.innerHTML = html + '</tbody>';
    if (ev) scrollIntoWrap($('ptWrap'), table.querySelector(`tr[data-vpn="${ev.vpn}"]`));
  }

  function renderCache() {
    const sys = state.sys;
    const box = $('cacheGrid');
    if (!sys) { box.innerHTML = ''; $('cacheHint').textContent = ''; return; }
    const g = sys.geo;
    const c = sys.config;
    const ev = state.ev;
    $('cacheHint').textContent = `${g.blocks} blocks of ${c.blockSize} bytes: ${g.mappingName.toLowerCase()}, ${plural(g.sets, 'set')} × ${plural(g.ways, 'way')}, ${c.cachePolicy}, ${c.writePolicy}`;
    let html = '';
    sys.cache.forEach((set, si) => {
      const current = ev && ev.set === si;
      html += `<div class="set-card${current ? ' current' : ''}" data-set="${si}"><div class="set-name">Set ${si}</div><div class="set-lines">`;
      set.forEach((line, w) => {
        let cls = 'line';
        if (!line.valid) cls += ' invalid';
        if (current && ev.way === w) cls += ev.cache === 'hit' ? ' hit' : ' loaded';
        if (!line.valid) {
          html += `<div class="${cls}"><span class="ltop">Way ${w}: empty</span><span class="lrange">&nbsp;</span></div>`;
          return;
        }
        const base = sys.blockBase(line.tag, si);
        html += `<div class="${cls}"><span class="ltop"><span>Way ${w}: tag ${hex(line.tag)}</span>${line.dirty ? '<span class="dirty" title="Dirty: changed in the cache only">D</span>' : ''}</span>`
          + `<span class="lrange">${hex(base, 3)} to ${hex(base + c.blockSize - 1, 3)}</span></div>`;
      });
      html += '</div></div>';
    });
    box.innerHTML = html;
    if (ev) scrollIntoWrap($('cacheWrap'), box.querySelector(`[data-set="${ev.set}"]`));
  }

  function scrollIntoWrap(wrap, row) {
    if (!row) return;
    const top = row.offsetTop;
    const head = wrap.querySelector('thead');
    const headH = head ? head.offsetHeight : 0;
    if (top - headH < wrap.scrollTop || top + row.offsetHeight > wrap.scrollTop + wrap.clientHeight) {
      wrap.scrollTop = Math.max(0, top - headH - wrap.clientHeight / 3);
    }
  }

  function renderFrames() {
    const sys = state.sys;
    const table = $('framesTable');
    if (!sys) { table.innerHTML = ''; return; }
    const c = sys.config;
    const n = sys.accesses.length;
    const t = sys.t;
    const faults = sys.stats.pageFaults;
    $('framesHint').textContent = `${plural(c.frames, 'frame')}, ${c.pagePolicy} replacement: ${plural(faults, 'page fault')} so far`;
    let html = '<thead><tr><th class="rowhead">Access</th>';
    for (let k = 0; k < n; k++) html += `<th class="${k === t - 1 ? 'now' : ''}">${k + 1}</th>`;
    html += '</tr><tr class="ref"><th class="rowhead">Page used</th>';
    for (let k = 0; k < n; k++) html += `<th class="${k === t - 1 ? 'now' : ''}">${sys.pageString[k]}</th>`;
    html += '</tr></thead><tbody>';
    for (let f = 0; f < c.frames; f++) {
      html += `<tr><th class="rowhead">Frame ${f}</th>`;
      for (let k = 0; k < n; k++) {
        if (k >= t) { html += '<td class="empty"></td>'; continue; }
        const ev = sys.history[k];
        const page = ev.framesAfter[f];
        let cls = page === null ? 'empty' : 'in';
        if (ev.frame === f) cls = ev.page === 'fault' ? 'loaded' : 'used';
        if (k === t - 1) cls += ' now';
        html += `<td class="${cls}">${page === null ? '–' : page}</td>`;
      }
      html += '</tr>';
    }
    html += '<tr><th class="rowhead">Page fault</th>';
    for (let k = 0; k < n; k++) {
      const ev = k < t ? sys.history[k] : null;
      html += `<td class="fault-mark${k === t - 1 ? ' now' : ''}">${ev && ev.page === 'fault' ? 'F' : ''}</td>`;
    }
    html += '</tr></tbody>';
    table.innerHTML = html;
    if (!$('framesLegend')) {
      const legend = document.createElement('div');
      legend.id = 'framesLegend';
      legend.className = 'frames-legend';
      legend.innerHTML = '<span><span class="k" style="background:var(--fault-soft)"></span>Page loaded after a page fault (F)</span>'
        + '<span><span class="k" style="background:var(--load-soft)"></span>Page found in memory (hit)</span>'
        + '<span><span class="k" style="outline:2px solid var(--ink);outline-offset:-2px"></span>Current access</span>';
      $('framesWrap').after(legend);
    }
    const wrap = $('framesWrap');
    const cur = table.querySelector('th.now');
    if (cur && (cur.offsetLeft + cur.offsetWidth > wrap.scrollLeft + wrap.clientWidth || cur.offsetLeft < wrap.scrollLeft + 100)) {
      wrap.scrollLeft = Math.max(0, cur.offsetLeft - wrap.clientWidth / 2);
    }
  }

  function renderPerformance() {
    const sys = state.sys;
    const box = $('perf');
    if (!sys) { box.innerHTML = ''; return; }
    const s = sys.summary();
    const c = sys.config;
    if (!s.n) {
      box.innerHTML = '<p class="hint">Step through the trace to see hit ratios and access times.</p>';
      return;
    }
    const h = s.cacheHitRatio;
    const r3 = x => (Math.round(x * 1000) / 1000).toString();
    box.innerHTML = `
      <table class="grid perf-stats"><tbody>
        <tr><td>Accesses so far</td><td class="num">${s.n} (${s.reads} reads, ${s.writes} writes)</td></tr>
        <tr><td>TLB hit ratio</td><td class="num">${c.tlbEntries ? `${s.tlbHits} ÷ ${s.n} = ${pct(s.tlbHitRatio)}` : 'No TLB'}</td></tr>
        <tr><td>Page faults</td><td class="num">${s.pageFaults} (fault rate ${pct(s.pageFaultRate)})</td></tr>
        <tr><td>Cache hit ratio h</td><td class="num">${s.cacheHits} ÷ ${s.n} = ${pct(h)}</td></tr>
        <tr><td>Writes to main memory</td><td class="num">${s.memoryWrites} (${s.writeBacks} write-backs, ${s.writeThroughs} write-throughs)</td></tr>
      </tbody></table>
      <div class="formula-block">
        <h3>Cache and main memory (equation 5.7)</h3>
        <p><code>T = h·tc + (1 − h)(tc + tm)</code> = ${r3(h)} × ${fmt(c.tCache)} + ${r3(1 - h)} × (${fmt(c.tCache)} + ${fmt(c.tMem)}) = <span class="result">${fmt(s.cacheOnlyTime)} ns</span></p>
        <p>Efficiency <code>η = 1 ÷ (1 + γ(1 − h))</code>, with γ = tm ÷ tc = ${fmt(s.gamma)}: η = <span class="result">${s.efficiency.toFixed(3)}</span></p>
      </div>
      <div class="formula-block">
        <h3>Whole hierarchy: cache, main memory, disk</h3>
        <p><code>T = F(S0)·t1 + F(S1)·t2 + F(S2)·t3</code>, where F(S0) = 1, F(S1) = 1 − h (cache miss ratio) and F(S2) = page fault rate.</p>
        <p>T = 1 × ${fmt(c.tCache)} + ${r3(1 - h)} × ${fmt(c.tMem)} + ${r3(s.pageFaultRate)} × ${fmt(c.tDisk)} = <span class="result">${fmt(s.dataTime)} ns</span></p>
      </div>
      <div class="formula-block">
        <h3>Address translation</h3>
        <p>${c.tlbEntries
          ? `<code>tTLB + (1 − hTLB) × tm</code> = ${fmt(c.tTLB)} + ${r3(1 - s.tlbHitRatio)} × ${fmt(c.tMem)} = <span class="result">${fmt(s.translationTime)} ns</span>`
          : `No TLB: one page-table read in main memory for every access = <span class="result">${fmt(s.translationTime)} ns</span>`}</p>
      </div>
      <div class="formula-block">
        <h3>Average time per access</h3>
        <p>Translation + memory = ${fmt(s.translationTime)} + ${fmt(s.dataTime)} = <span class="result">${fmt(s.translationTime + s.dataTime)} ns</span>.
        The simulator measured the same: ${fmt(s.totalTime)} ns ÷ ${s.n} = ${fmt(s.averageTime)} ns.</p>
      </div>`;
  }

  function renderHistory() {
    const sys = state.sys;
    const table = $('histTable');
    if (!sys) { table.innerHTML = ''; return; }
    const label = { hit: chip('hit', 'Hit'), miss: chip('miss', 'Miss'), off: chip('off', 'Off'), fault: chip('fault', 'Fault') };
    let html = '<thead><tr><th>#</th><th>Op</th><th>Virtual</th><th>Page</th><th>Offset</th><th>TLB</th><th>Page table</th><th>Frame</th>'
      + '<th>Physical</th><th>Tag</th><th>Set</th><th>Cache</th><th>Time (ns)</th></tr></thead><tbody>';
    if (!sys.history.length) html += '<tr><td colspan="13">No accesses yet.</td></tr>';
    sys.history.forEach((ev, i) => {
      const pageCell = ev.tlb === 'hit' ? '<span class="hint">not needed</span>' : (ev.page === 'fault' ? label.fault : chip('hit', 'Valid'));
      html += `<tr class="${i === sys.history.length - 1 ? 'row-current' : ''}"><td>${ev.index}</td><td>${ev.op}</td><td>${hex(ev.va, 3)}</td>`
        + `<td>${ev.vpn}</td><td>${hex(ev.offset, 2)}</td><td>${label[ev.tlb]}</td><td>${pageCell}</td><td>${ev.frame}</td>`
        + `<td>${hex(ev.pa, 3)}</td><td>${hex(ev.tag)}</td><td>${ev.set}</td><td>${label[ev.cache]}</td><td>${fmt(ev.time)}</td></tr>`;
    });
    table.innerHTML = html + '</tbody>';
    const wrap = $('histWrap');
    wrap.scrollTop = wrap.scrollHeight;
  }

  /* ------------------------------------------------------------------ */
  /* Comparison charts (inline SVG)                                      */
  /* ------------------------------------------------------------------ */

  const SERIES = [
    { key: 'FIFO', color: 'var(--series-1)', marker: 'circle' },
    { key: 'LRU', color: 'var(--series-2)', marker: 'square' },
    { key: 'OPT', color: 'var(--series-3)', marker: 'triangle' },
  ];

  function markerSvg(kind, x, y, color) {
    const ring = 'stroke="#fff" stroke-width="2"';
    if (kind === 'square') return `<rect x="${x - 4.5}" y="${y - 4.5}" width="9" height="9" rx="1.5" fill="${color}" ${ring}/>`;
    if (kind === 'triangle') return `<path d="M${x} ${y - 6} L${x + 5.5} ${y + 4} L${x - 5.5} ${y + 4} Z" fill="${color}" ${ring}/>`;
    return `<circle cx="${x}" cy="${y}" r="4.5" fill="${color}" ${ring}/>`;
  }

  function niceMax(v) {
    if (v <= 5) return 5;
    const step = v <= 10 ? 2 : v <= 25 ? 5 : v <= 60 ? 10 : Math.pow(10, Math.floor(Math.log10(v)));
    return Math.ceil(v / step) * step;
  }

  function framesChart(data, current) {
    const W = 540, H = 230, L = 40, R = 86, T = 12, B = 36;
    const maxFrames = data.FIFO.length;
    const maxY = niceMax(Math.max(...SERIES.flatMap(s => data[s.key])));
    const x = f => L + ((f - 1) / (maxFrames - 1)) * (W - L - R);
    const y = v => T + (1 - v / maxY) * (H - T - B);
    const tickStep = maxY <= 5 ? 1 : maxY <= 10 ? 2 : maxY <= 25 ? 5 : maxY / 5;
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Page faults for 1 to ${maxFrames} frames with FIFO, LRU and OPT">`;
    for (let v = 0; v <= maxY; v += tickStep) {
      svg += `<line class="gridline" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
    }
    svg += `<line class="axis" x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}"/>`;
    for (let f = 1; f <= maxFrames; f++) svg += `<text x="${x(f)}" y="${H - B + 16}" text-anchor="middle">${f}</text>`;
    svg += `<text x="${(L + W - R) / 2}" y="${H - 4}" text-anchor="middle">Number of frames</text>`;
    if (current >= 1 && current <= maxFrames) {
      svg += `<line class="marker-line" x1="${x(current)}" x2="${x(current)}" y1="${T}" y2="${y(0)}"/>`
        + `<text x="${x(current) + 4}" y="${T + 10}">now: ${current}</text>`;
    }
    [...SERIES].reverse().forEach(s => {
      const pts = data[s.key].map((v, i) => `${x(i + 1)},${y(v)}`).join(' ');
      svg += `<polyline points="${pts}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round"/>`;
      data[s.key].forEach((v, i) => { svg += markerSvg(s.marker, x(i + 1), y(v), s.color); });
    });
    // Direct labels at the line ends, nudged apart so they never overlap
    const labels = SERIES.map(s => ({ s, v: data[s.key][maxFrames - 1], y: y(data[s.key][maxFrames - 1]) })).sort((a, b) => a.y - b.y);
    for (let i = 1; i < labels.length; i++) if (labels[i].y - labels[i - 1].y < 14) labels[i].y = labels[i - 1].y + 14;
    const overflow = labels[labels.length - 1].y - (H - B);
    if (overflow > 0) labels.forEach(l => { l.y -= overflow; });
    labels.forEach(l => {
      svg += `<text class="series-label" x="${W - R + 10}" y="${l.y + 4}">${l.s.key} ${l.v}</text>`;
    });
    // Hover columns with exact values
    const colW = (W - L - R) / (maxFrames - 1);
    for (let f = 1; f <= maxFrames; f++) {
      const tip = `${plural(f, 'frame')}: ${SERIES.map(s => `${s.key} ${data[s.key][f - 1]}`).join(', ')} page faults`;
      svg += `<rect class="hover-col" x="${x(f) - colW / 2}" y="${T}" width="${colW}" height="${y(0) - T}"><title>${tip}</title></rect>`;
    }
    return svg + '</svg>';
  }

  function mappingChart(rows, currentWays, blocks) {
    const W = 540, rowH = 30, L = 150, R = 60, T = 4;
    const H = T + rows.length * rowH + 4;
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Cache hit ratio for each mapping">`;
    rows.forEach((r, i) => {
      const yTop = T + i * rowH;
      const isCurrent = (r.ways === 0 ? blocks : r.ways) === (currentWays === 0 ? blocks : currentWays);
      const width = Math.max(2, r.hitRatio * (W - L - R));
      svg += `<text x="${L - 10}" y="${yTop + 19}" text-anchor="end"${isCurrent ? ' class="val"' : ''}>${r.name}${isCurrent ? ' (current)' : ''}</text>`;
      svg += `<rect x="${L}" y="${yTop + 6}" width="${width}" height="18" rx="4" fill="var(--trace)"${isCurrent ? ' class="bar-current"' : ''}><title>${r.name}: hit ratio ${pct(r.hitRatio)}, ${plural(r.misses, 'miss')}</title></rect>`;
      svg += `<text class="val" x="${L + width + 6}" y="${yTop + 19}">${pct(r.hitRatio)}</text>`;
    });
    svg += `<line class="axis" x1="${L}" x2="${L}" y1="${T}" y2="${H - 4}"/>`;
    return svg + '</svg>';
  }

  function renderCompare() {
    const box = $('compare');
    const sys = state.sys;
    if (!sys || !state.compare) { box.innerHTML = ''; return; }
    const data = state.compare.frames;
    const maxFrames = data.FIFO.length;
    let belady = '';
    for (let f = 1; f < maxFrames; f++) {
      if (data.FIFO[f] > data.FIFO[f - 1]) {
        belady = `<p class="note"><b>Belady's anomaly:</b> with FIFO, ${f + 1} frames give more page faults (${data.FIFO[f]}) than ${f} frames (${data.FIFO[f - 1]}). LRU and OPT never do this.</p>`;
        break;
      }
    }
    let tableRows = '';
    for (let f = 1; f <= maxFrames; f++) tableRows += `<tr><td>${f}</td>${SERIES.map(s => `<td class="num">${data[s.key][f - 1]}</td>`).join('')}</tr>`;
    const frames = sys.config.frames;
    const n = sys.pageString.length;
    const hmRows = hitMissRows(sys);
    box.innerHTML = `
      <div class="chart">
        <h3>Hits and misses with ${plural(frames, 'frame')}</h3>
        <p class="sub">The same ${plural(n, 'page reference')}, run with each page replacement policy</p>
        <table class="grid hm"><thead><tr><th>Policy</th><th>Misses (page faults)</th><th>Hits</th><th>Hit ratio</th></tr></thead>
        <tbody>${hmRows}</tbody></table>
      </div>
      <div class="chart">
        <h3>Page faults by number of frames</h3>
        <p class="sub">Page string of this trace: ${sys.pageString.slice(0, 24).join(' ')}${sys.pageString.length > 24 ? ' …' : ''}</p>
        <ul class="legend-row">${SERIES.map(s => `<li><svg width="14" height="14" aria-hidden="true">${markerSvg(s.marker, 7, 7, s.color)}</svg>${s.key === 'OPT' ? 'OPT (optimal)' : s.key}</li>`).join('')}</ul>
        ${framesChart(data, sys.config.frames)}
        ${belady}
        <details class="table-view"><summary>Show as a table</summary>
          <table class="grid"><thead><tr><th>Frames</th>${SERIES.map(s => `<th>${s.key}</th>`).join('')}</tr></thead><tbody>${tableRows}</tbody></table>
        </details>
      </div>
      <div class="chart">
        <h3>Cache hit ratio by mapping</h3>
        <p class="sub">Same cache size (${sys.config.cacheSize} bytes), block size (${sys.config.blockSize} bytes) and ${sys.config.cachePolicy} replacement</p>
        ${mappingChart(state.compare.mappings, sys.config.ways, sys.geo.blocks)}
      </div>`;
  }

  /* ------------------------------------------------------------------ */
  /* Events                                                              */
  /* ------------------------------------------------------------------ */

  function bindEvents() {
    $('presetSelect').addEventListener('change', e => selectPreset(e.target.value));
    $('loadBtn').addEventListener('click', () => { state.pageMode = false; loadTrace(); });
    $('pagesBtn').addEventListener('click', usePages);
    $('pagesInput').addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); usePages(); }
    });
    $('stepBtn').addEventListener('click', step);
    $('runBtn').addEventListener('click', toggleRun);
    $('finishBtn').addEventListener('click', runToEnd);
    $('resetBtn').addEventListener('click', resetRun);
    $('speedSelect').addEventListener('change', () => { if (state.timer) { stopRun(); toggleRun(); } });
    $('settings').addEventListener('change', () => {
      if (state.traceDirty) loadTrace(); else applySettings();
    });
    $('trace').addEventListener('input', () => {
      if (!state.traceDirty) {
        state.traceDirty = true;
        setStatus('The trace has changed. Press Load trace to use it.');
      }
    });
    document.addEventListener('keydown', e => {
      const tag = document.activeElement && document.activeElement.tagName;
      if (['TEXTAREA', 'INPUT', 'SELECT'].includes(tag) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 's' || e.key === 'S') step();
    });
  }

  buildForm();
  bindEvents();
  selectPreset('belady');
})();
