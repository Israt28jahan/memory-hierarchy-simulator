# Memory Hierarchy Simulator

A web application that follows every memory access through the whole memory hierarchy:

**virtual address → TLB → page table (page fault and page replacement) → physical address → cache → main memory**

**Live demo:** https://israt28jahan.github.io/memory-hierarchy-simulator/

For each access it shows the address in binary, split into its fields (page number and offset,
frame number, cache tag, set and byte), and explains every step: TLB hit or miss, page fault and
which page is replaced, cache hit or miss and which block is replaced. It counts hit ratios and
page faults, and it calculates the average access time with the formulas from lecture 18.

Course: CSE 211 Computer Architecture, Green University of Bangladesh.

![The simulator mid-run: address fields, TLB, page table, cache and the performance panel](screenshot.png)

## 🎯 The problem this solves

Memory hierarchy is taught as a stack of definitions — TLB, page table, cache, page
fault, Belady's anomaly — and it is easy to pass an exam on it without ever seeing one
address travel through the whole thing. The diagrams in the book are static, and working
an example by hand takes a page of paper per access.

This simulator makes the invisible part visible. You give it an address, it shows the
binary split into page number and offset, tells you whether the TLB hit, whether the page
was in memory, which page it evicted and why, which cache set it landed in, and what the
access cost in nanoseconds. Change one setting — more frames, a different replacement
policy, write-back instead of write-through — and watch every number move. Belady's
anomaly stops being a surprising sentence and becomes something you can reproduce in
two clicks.

## ✨ Features

- **Full path of one access:** virtual address → TLB → page table → physical address → cache → main memory
- **Binary address breakdown** at every level: page number and offset, frame number, cache tag, set index and byte offset
- **Three page replacement policies** — FIFO, LRU and OPT — with a side-by-side comparison for 1 to 8 frames
- **Configurable cache**: size, block size, direct / 2-way / 4-way / 8-way / fully associative mapping, LRU or FIFO replacement
- **Write-back and write-through** policies, with dirty-block tracking and a count of actual memory writes
- **Page reference string tool**: type `1 2 3 4 5 2 4 1 7 9 5` and get the faults, hits and hit ratio of all three policies
- **Seven ready-made workloads** covering locality, conflict misses, row vs column traversal and Belady's anomaly
- **Access time calculated with the lecture 18 formulas**, shown with this run's own numbers
- **Step, run and run-to-end** controls, plus a full access history
- **53 automated tests** checking the engine against the textbook's published results

## 🧰 Built with

| Technology | Why it is here |
| --- | --- |
| **Vanilla JavaScript (ES6)** | The whole simulation engine, with no framework |
| **HTML5 & CSS3** | Layout and the colour coding of hits, misses and faults |
| **Node.js** | Only to run the test suite — the simulator itself needs no Node |

## 📦 Dependencies

**None.** There is no `package.json`, no build step and no install. The simulator is three
JavaScript files, one HTML file and one stylesheet, and it runs from the file system in any
modern browser. The only optional requirement is [Node.js](https://nodejs.org), and only if
you want to run the test suite.

## How to run

**Online —** open the live demo: https://israt28jahan.github.io/memory-hierarchy-simulator/

**On your own machine —**

```bash
git clone https://github.com/Israt28jahan/memory-hierarchy-simulator.git
cd memory-hierarchy-simulator
```

Then double-click `index.html`, or drag it into Chrome, Edge or Firefox.

No installation, build step, server or internet connection is needed.

## How to use

1. Pick a **workload** in the toolbar (a ready-made address trace), or type your own trace and press
   **Load trace**. Each line is `R` (read) or `W` (write) and a 12-bit address, for example `R 0x1A4`.
   - **Page reference string:** to find the hits and misses of page numbers such as
     `1 2 3 4 5 2 4 1 7 9 5`, type them in the **Page numbers** box and press **Find hits and misses**.
     The table under the button shows the misses (page faults), hits and hit ratio of FIFO, LRU and OPT
     with the current number of frames. Change **Frames in main memory** to try another number of frames.
2. Change the **settings** if you want: page size, number of frames, page replacement (FIFO, LRU,
   OPT), TLB entries, cache size, block size, mapping (direct, 2-way, 4-way, 8-way, fully
   associative), cache replacement (LRU, FIFO), write policy (write-back, write-through) and access times.
   Any change restarts the run.
3. Press **Step one access** (keyboard shortcut `S`), **Run** or **Run to end**.
4. Read the panels:
   - **Address path**: the address in binary with its fields, and what happened at each level.
   - **TLB**, **Page table** and **Cache**: their contents. Green = hit, blue = just loaded, red = page fault.
     `D` marks a dirty (changed) cache block.
   - **Page frames over time**: the classic page replacement table. Each column is one access,
     each row one frame. Red cells are pages loaded after a page fault (F), green cells are hits.
   - **Performance**: hit ratios, page faults and the access time formulas with this run's numbers.
   - **Compare policies**: page faults for 1 to 8 frames with FIFO, LRU and OPT, and the cache hit
     ratio for each mapping, for the same trace.
   - **Access history**: one row per access.

## Workloads and results

| Workload | What it shows | Result |
|---|---|---|
| Lecture reference string (Belady's anomaly) | Page string 1 2 3 4 1 2 5 1 2 3 4 5 from the lecture | FIFO: 9 faults with 3 frames, 10 with 4 (Belady's anomaly). LRU: 10. OPT: 7 |
| Loop over an array twice | Spatial and temporal locality | Cache hit ratio 75% (8 misses in 32 reads), 1 page fault |
| Two addresses in the same cache set | Conflict misses | Direct mapped: 16 misses. 2-way: 2 misses (87.5% hits) |
| Matrix read by rows | Good spatial locality (stride 4 bytes) | Cache hit ratio 50% |
| Matrix read by columns | Poor spatial locality (stride 32 bytes) | 0% direct mapped, 50% fully associative |
| Update an array | Write-back vs write-through | Memory writes: 8 with write-back, 16 with write-through |
| Random accesses | Many page faults and TLB misses | Depends on the settings |

## How it works

The program has two parts:

1. **Engine** (`js/engine.js`): plain JavaScript with no user-interface code.
   - **Address split.** With 256-byte pages, a 12-bit virtual address is a 4-bit page number and
     an 8-bit offset. The physical address is the frame number joined to the same offset.
     For the cache, the physical address is read again as tag, set index and byte offset.
   - **TLB.** A small fully associative table of recent page → frame translations, with LRU
     replacement. A TLB hit skips the page table.
   - **Page table.** On a TLB miss the page table in main memory is read. If the page is not in
     memory, a **page fault** loads it from disk into a free frame, or replaces a page chosen by
     - **FIFO**: the page that was loaded first,
     - **LRU**: the page that was used least recently,
     - **OPT**: the page that will not be used for the longest time (it looks ahead in the trace).
     The replaced page's TLB entry and cache blocks are removed (dirty blocks are written back first).
   - **Cache.** The set index chooses the set; the tag is compared with every way in the set.
     On a miss the block is copied from main memory, replacing the LRU or FIFO block of the set.
     A write either marks the block dirty (**write-back**) or also writes main memory (**write-through**).
   - **Timing** of one access: TLB time, plus a page table read on a TLB miss, plus the disk time on a
     page fault, plus the cache time, plus the main memory time on a cache miss.
2. **User interface** (`index.html`, `style.css`, `js/app.js`): draws the bit fields, tables,
   the page replacement table, the formulas and the two comparison charts after every access.

## Formulas used (lecture 18)

- Cache and main memory (equation 5.7): **T = h·tc + (1 − h)(tc + tm)**
- Efficiency: **η = 1 ÷ (1 + γ(1 − h))**, with γ = tm ÷ tc
- Hierarchy: **T = F(S0)·t1 + F(S1)·t2 + F(S2)·t3**, with F(S0) = 1, F(S1) = cache miss ratio,
  F(S2) = page fault rate
- Address translation with a TLB: tTLB + (1 − hTLB) × tm

The simulator's measured average time per access always equals translation time + T.

## File structure

```
memory-hierarchy-simulator/
├── index.html        page layout
├── style.css         design
├── js/engine.js      address split, TLB, page table, FIFO/LRU/OPT, cache, timing, page numbers to trace
├── js/programs.js    sample address traces (workloads)
├── js/app.js         user interface and charts
└── tests/test.js     53 automated checks of the engine
```

## How to run the tests

The tests need [Node.js](https://nodejs.org). Open a terminal in this folder and type:

```
node tests/test.js
```

It prints 53 lines that start with PASS (for example, FIFO with 3 frames gives 9 page faults
and with 4 frames gives 10) and ends with ALL PASSED.

## Lectures covered

Lectures 16 and 17 (memory organization: hierarchy, main memory, associative memory, cache
mapping, write policies, virtual memory, page table, page replacement FIFO, LRU and OPT,
Belady's anomaly) and Lecture 18 (memory access time).

Reference: M. Morris Mano, *Computer System Architecture*, 3rd edition, chapter 12.

## Documentation

`docs/` contains two write-ups of the project:

| File | Audience | Language |
|---|---|---|
| `Memory-Hierarchy-Simulator-Documentation.pdf` | Course submission | English |
| `Memory-Hierarchy-Simulator-Bangla.pdf` | Explaining it to classmates | Bangla |


## 🤔 Why these technologies

| Choice | Reason |
| --- | --- |
| **No framework** | The point of the project is the simulation, not the tooling. Plain JavaScript keeps the engine readable to a classmate who has only done one JS course, and it means the file opens and runs forever — no install that breaks in six months. |
| **Engine separate from the interface** | `js/engine.js` has no DOM code at all, so the same functions that draw the tables can be called straight from `tests/test.js`. That split is the only reason 53 automated tests were possible. |
| **Node only for tests** | Keeping Node out of the simulator means a teacher can mark it by double-clicking a file. |
| **GitHub Pages** | A static site needs no server, so the live demo costs nothing and never sleeps. |

## 🧗 Challenges I faced

**Belady's anomaly looked like my bug.** FIFO gave 9 page faults with 3 frames and 10
with 4 — more memory, more faults. I rewrote the replacement logic twice before finding
the same numbers in the textbook. It is a real property of FIFO, not a mistake. That is
when I decided the project needed tests against published results rather than against my
own expectations.

**OPT has to see the future.** FIFO and LRU only look backwards, so they fit a loop that
processes one access at a time. OPT replaces the page that will not be needed for the
longest time, which means the engine must be handed the whole trace up front and know how
far along it is. Restructuring for that changed the shape of the engine.

**Eviction has consequences elsewhere.** When a page is replaced, its TLB entry is stale
and its cache blocks are stale too — and a dirty cache block has to be written back to
main memory *before* the page leaves. My first version evicted the page and left the TLB
and cache untouched, so later accesses reported hits on pages that were no longer in
memory. Finding it meant tracing one address by hand on paper against the simulator's
output.

**Making the timing match the formula.** The measured average access time and the lecture
18 formula disagreed until I realised I was forgetting the address translation time on a
TLB miss. Now the simulator asserts the two agree on every run.

## 🔗 Links

| | |
| --- | --- |
| 🚀 Live demo | https://israt28jahan.github.io/memory-hierarchy-simulator/ |
| 📄 Documentation (English) | [`docs/Memory-Hierarchy-Simulator-Documentation.pdf`](docs/Memory-Hierarchy-Simulator-Documentation.pdf) |
| 📄 Documentation (Bangla) | [`docs/Memory-Hierarchy-Simulator-Bangla.pdf`](docs/Memory-Hierarchy-Simulator-Bangla.pdf) |
| 🌐 Portfolio case study | https://israt28jahan.github.io/portfolio/projects/memory-hierarchy-simulator.html |
| 👤 Author | [Israt Jahan](https://github.com/Israt28jahan) · [LinkedIn](https://www.linkedin.com/in/israt-jahan-ml) |
