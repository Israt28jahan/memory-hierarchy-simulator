# Memory Hierarchy Simulator

A web application that follows every memory access through the whole memory hierarchy:

**virtual address → TLB → page table (page fault and page replacement) → physical address → cache → main memory**

**Live demo:** https://israt28jahan.github.io/memory-hierarchy-simulator/

For each access it shows the address in binary, split into its fields (page number and offset,
frame number, cache tag, set and byte), and explains every step: TLB hit or miss, page fault and
which page is replaced, cache hit or miss and which block is replaced. It counts hit ratios and
page faults, and it calculates the average access time with the formulas from lecture 18.

Course: CSE 211 Computer Architecture, Green University of Bangladesh.

## How to run

1. Extract the zip file.
2. Open the folder `3-memory-hierarchy-simulator`.
3. Double-click `index.html`. It opens in Chrome, Edge or Firefox.

No installation, internet or server is needed.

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
3-memory-hierarchy-simulator/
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
