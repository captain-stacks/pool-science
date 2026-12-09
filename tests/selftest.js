"use strict";
/* Self-tests for index.html. Not loaded by the page itself.
 *
 * Run:  node tests/run.mjs
 * The runner opens a temporary copy of index.html with this file added,
 * in headless Chromium with a fresh profile, and reads the result this
 * script writes into <pre id="selftest-result"> (JSON: count, failed,
 * failures). It can also be pasted into the browser console on the page.
 *
 * Runs after the page's init() (appReady). Uses the page's globals; some
 * checks change app state (scroll window, selection, a temporary pool) and
 * restore it, with saving to localStorage switched off meanwhile.
 */

async function runSelfTests() {
  const S = "Scale forming", I = "Ideal balance", A = "Acceptable balance", C = "Corrosive";
  let count = 0, failed = 0;
  const failures = [];
  const check = (cond, msg) => { count++; if (!cond) { failed++; failures.push(msg); } console.assert(cond, msg); };

  // Pin the 10 ppm grid to 4 columns so window checks don't depend on the
  // test browser's width (fitting is tested separately below).
  const fitSaved = fitTaCols, cellSaved = fitTaCellPx;
  fitTaCols = MIN_TA_COLS; fitTaCellPx = 0;
  rebuildGrid(); update();

  // classify(): edges plus one value inside each band.
  const cases = [[0.30, S], [0.51, S], [0, I], [0.29, I], [-0.01, A], [-0.29, A], [-0.30, C], [-0.31, C]];
  for (const [v, want] of cases) {
    const got = classify(v).status;
    check(got === want, `classify(${v}): expected "${want}", got "${got}"`);
  }

  check(fmtGridIndex(0.26) === "0.26" && fmtGridIndex(-0.35) === "−0.35" && fmtGridIndex(0) === "0.00",
    "grid values: no + on positives, − kept on negatives");

  // Axis levels and range handling.
  check(maxStart(TA_AXIS, gridCols()) === 230, "TA should scroll up to a 230–260 ppm window");
  check(JSON.stringify(axisLevels(PH_AXIS, 7.4, 8.1)) === "[7.4,7.5,7.6,7.7,7.8,7.9,8,8.1]", "default pH levels should be exact");
  check(JSON.stringify(axisLevels(TA_AXIS, 70, 100)) === "[70,80,90,100]", "default TA levels");
  check(snapTo(PH_AXIS, 7.7000001) === 7.7 && snapTo(PH_AXIS, 99) === PH_AXIS.max && snapTo(TA_AXIS, 64) === 60, "snapTo should snap and clamp");
  check(JSON.stringify(sanitizeRange({ phMin: 8.5, taMin: 250 })) === JSON.stringify({ phMin: 7.9, phMax: 8.6, taMin: 230, taMax: 260 }),
    "saved window past the end should clamp to the last full window");
  check(JSON.stringify(sanitizeRange({ phMin: 7.0, phMax: 7.2, taMin: 50, taMax: 60 })) === JSON.stringify({ phMin: 7, phMax: 7.7, taMin: 50, taMax: 80 }),
    "saved range should expand to the fixed grid size");
  check(sanitizeRange({ phMin: "x", taMin: 70 }) === null, "non-numeric range should be rejected");
  check(PH_LEVELS.length === GRID_ROWS && TA_LEVELS.length === gridCols(), "grid size should stay fixed");
  check(cellEls.length === GRID_ROWS && cellEls[0].length === gridCols(), "rendered grid should be GRID_ROWS × gridCols()");
  {
    const saved = { range: { ...state.range }, ph: state.ph, ta: state.ta };
    const [ph, ta] = SCROLLERS;
    persistReady = false; // don't save the test's scrolling
    state.range = { ...state.range, phMin: PH_AXIS.min, phMax: snapTo(PH_AXIS, PH_AXIS.min + (GRID_ROWS - 1) * PH_AXIS.step) };
    rebuildGrid();
    scrollWindow(ph, -1);
    check(state.range.phMin === PH_AXIS.min && $("ph-prev").getAttribute("aria-disabled") === "true", "▲ at the start should do nothing and be disabled");
    scrollWindow(ph, +1);
    check(state.range.phMin === 6.9 && state.range.phMax === 7.6 && PH_LEVELS.length === GRID_ROWS, "▼ should move the pH window by one level");
    for (let i = 0; i < 40; i++) scrollWindow(ta, +1);
    check(state.range.taMin === maxStart(TA_AXIS, gridCols()) && $("ta-next").getAttribute("aria-disabled") === "true" && TA_LEVELS.length === gridCols(),
      "▶ should stop at the last full window");
    state.range = saved.range; state.ph = saved.ph; state.ta = saved.ta;
    rebuildGrid();

    // Per-pool scroll position: scroll a temporary pool, switch away and back.
    const home = activeIdx, homeRange = { ...state.range };
    pools.push(newPool("tmp"));
    selectPool(pools.length - 1);
    for (let i = 0; i < 3; i++) scrollWindow(ph, +1);
    const tmpRange = { ...state.range };
    selectPool(home);
    check(JSON.stringify(state.range) === JSON.stringify(homeRange) && PH_LEVELS[0] === homeRange.phMin,
      "switching pools should restore that pool's window");
    selectPool(pools.length - 1);
    check(JSON.stringify(state.range) === JSON.stringify(tmpRange) && PH_LEVELS[0] === tmpRange.phMin && tmpRange.phMin !== homeRange.phMin,
      "each pool should keep its own window");
    // Per-pool selected cell: select a cell in tmp, switch to home and back.
    selectPool(home);
    const homeSel = { ph: state.ph, ta: state.ta };
    selectPool(pools.length - 1);
    onCellClick(PH_LEVELS[2], TA_LEVELS[1]);
    const tmpSel = { ph: state.ph, ta: state.ta };
    selectPool(home);
    check(state.ph === homeSel.ph && state.ta === homeSel.ta, "switching pools should restore that pool's selected cell");
    selectPool(pools.length - 1);
    check(state.ph === tmpSel.ph && state.ta === tmpSel.ta && cellEls[2][1].classList.contains("selected"),
      "each pool should keep its own selected cell");
    check(getSettings().pools.at(-1).sel.ph === tmpSel.ph && !("sel" in getSettings(true).pools.at(-1)),
      "selected cell: saved locally, left out of share links");
    selectPool(home);
    pools.pop();
    state.ph = saved.ph; state.ta = saved.ta;
    selectPool(home);
    persistReady = true;
  }

  // Input steps scale with the value.
  const fld = (k) => POOL_FIELDS.find((f) => f.key === k);
  check(stepFor(fld("vol"), 38000) === 1000 && stepFor(fld("vol"), 900) === 20 && stepFor(fld("vol"), 120000) === 5000,
    `volume steps, got ${[38000, 900, 120000].map((v) => stepFor(fld("vol"), v))}`);
  check(stepFor(fld("ch"), 500) === 20 && stepFor(fld("cya"), 65) === 2 && stepFor(fld("salt"), 3000) === 100 && stepFor(fld("salt"), 500) === 100,
    "CH / CYA / salt steps");
  check(stepFor(fld("borate"), 0) === 1 && stepFor(fld("tempF"), 80) === 1, "minimum steps; temperature doesn't scale");
  check(Number($("pool-vol").step) === stepFor(fld("vol"), Number($("pool-vol").value)), "volume input uses the scaled step");

  // pH ceilings.
  if (lsiAvailable()) {
    // Composition only: two cells with the same TA but different pH show the same ceiling.
    {
      const saved = { ph: state.ph, ta: state.ta };
      persistReady = false;
      const shown = [PH_LEVELS[0], PH_LEVELS[PH_LEVELS.length - 1]].map((ph) => { onCellClick(ph, TA_LEVELS[1]); return $("ph-ceiling").textContent; });
      check(shown[0] === shown[1] && shown[0] !== "—", `pH ceiling must not depend on the cell's pH, got ${shown.join(" vs ")}`);
      state.ph = saved.ph; state.ta = saved.ta;
      update();
      persistReady = true;
    }
    // Optional 5 ppm TA step (?tastep=5): same span, more columns; arrows follow it; saved locally, not shared.
  {
    const prevFocus = document.activeElement, sx = scrollX, sy = scrollY;
    const saved = { range: { ...state.range }, ph: state.ph, ta: state.ta, step: TA_AXIS.step };
    persistReady = false;
    check(taStepFromSearch("?tastep=5") === 5 && taStepFromSearch("?x=1&tastep=10") === 10 &&
      taStepFromSearch("?tastep=7") === null && taStepFromSearch("") === null, "?tastep= URL toggle parsing");
    const setStep = (st) => { setTaStep(st); rebuildGrid(); update(); };
    setStep(5);
    check(TA_AXIS.step === 5 && TA_LEVELS.length === 7 && TA_LEVELS[1] - TA_LEVELS[0] === 5 &&
      TA_LEVELS[TA_LEVELS.length - 1] - TA_LEVELS[0] === TA_SPAN,
      `5 ppm steps: 7 columns 5 apart over the same ${TA_SPAN} ppm span, got ${TA_LEVELS}`);
    const w5 = cellEls[0][0].getBoundingClientRect();
    check(cellEls[0].length === 7, "5 ppm steps: 7 columns rendered");
    check(document.documentElement.scrollWidth <= innerWidth, "5 ppm steps: the wide grid scrolls in its card, not the page");
    check(maxStart(TA_AXIS, gridCols()) === 230, "5 ppm steps: last window still 230–260");
    check(getSettings().taStep === 5 && !("taStep" in getSettings(true)), "TA step: saved locally, not in share links");
    state.range = sanitizeRange({ phMin: 7.4, taMin: 70 });
    rebuildGrid();
    onCellClick(7.4, 70);
    cellEls[0][0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    check(state.ta === 75, `5 ppm steps: ArrowRight should go 70 → 75, got ${state.ta}`);
    setStep(10);
    check(TA_LEVELS.length === 4 && TA_AXIS.step === 10 && TA_LEVELS.every((t) => t % 10 === 0) && state.ta % 10 === 0,
      `back to 10 ppm: windows and selection should snap to 10s, got ${TA_LEVELS} / ${state.ta}`);
    const w10 = cellEls[0][0].getBoundingClientRect();
    const ratio = w10.width / w5.width;
    check(ratio > 1.25 && ratio < 1.35 && Math.abs(w5.height - w10.height) < 1.5,
      `10 ppm cells should be ~30% wider than 5 ppm (same height), got ${w5.width.toFixed(1)}×${w5.height.toFixed(1)} vs ${w10.width.toFixed(1)}×${w10.height.toFixed(1)}`);
    if (saved.step !== TA_AXIS.step) setTaStep(saved.step);
    state.range = saved.range; state.ph = saved.ph; state.ta = saved.ta;
    rebuildGrid();
    update();
    persistReady = true;
    if (prevFocus && prevFocus !== document.body && document.contains(prevFocus)) prevFocus.focus({ preventScroll: true });
    else document.activeElement?.blur();
    scrollTo(sx, sy);
  }
  // Arrow keys select cells and scroll past the window edge.
  {
    // The simulated keys move focus (which scrolls the page): put both back afterwards.
    const prevFocus = document.activeElement, sx = scrollX, sy = scrollY;
    const saved = { range: { ...state.range }, ph: state.ph, ta: state.ta };
    persistReady = false;
    const key = (k) => {
      const el = cellEls[PH_LEVELS.indexOf(state.ph)][TA_LEVELS.indexOf(state.ta)];
      el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
    };
    state.range = sanitizeRange({ phMin: 7.4, taMin: 70 });
    rebuildGrid();
    onCellClick(7.4, 70);
    key("ArrowDown"); key("ArrowRight");
    check(state.ph === 7.5 && state.ta === 80 && cellEls[1][1].classList.contains("selected"), `arrows should select, got pH ${state.ph}/TA ${state.ta}`);
    onCellClick(PH_LEVELS[PH_LEVELS.length - 1], 80);
    key("ArrowDown");
    check(state.ph === 8.2 && state.range.phMin === 7.5 && PH_LEVELS.includes(8.2), `ArrowDown past the last row should scroll, got pH ${state.ph}, window ${state.range.phMin}`);
    key("ArrowUp"); key("Home");
    check(state.ph === 8.1 && state.ta === TA_LEVELS[0], `ArrowUp then Home, got pH ${state.ph}/TA ${state.ta}`);
    state.range = saved.range; state.ph = saved.ph; state.ta = saved.ta;
    rebuildGrid();
    update();
    persistReady = true;
    if (prevFocus && prevFocus !== document.body && document.contains(prevFocus)) prevFocus.focus({ preventScroll: true });
    else document.activeElement?.blur();
    scrollTo(sx, sy);
  }
  // Formula pH ceiling vs. real app readings (from the formula file's notes).
    const cal = { ph: 7.5, ch: 250, cya: 30, borate: 0, salt: 3000, tempF: 80 };
    for (const [ta, want] of [[80, 8.24], [120, 8.43]]) {
      const got = phCeilingPort({ ...cal, ta });
      check(Math.abs(got - want) <= 0.01, `formula pH ceiling at TA ${ta}: expected ≈${want}, got ${got}`);
    }
  }

  // Acid amount formatting: fl oz under 1 gal, gallons from 1 gal; range ends round inward.
  check(fmtDose({ minOz: 58, maxOz: 112 }) === "Add 58–112 fl oz", "fl oz range");
  check(fmtDose({ minOz: 100, maxOz: 201 }) === "Add 100 fl oz–1.57 gal", `mixed range, got ${fmtDose({ minOz: 100, maxOz: 201 })}`);
  check(fmtDose({ minOz: 130, maxOz: 300 }) === "Add 1.02–2.34 gal", `gallon range, got ${fmtDose({ minOz: 130, maxOz: 300 })}`);
  check(fmtDose({ minOz: 128, maxOz: 256 }) === "Add 1.00–2.00 gal", "exact gallons");
  check(fmtDose({ minOz: 130, maxOz: 131 }) === "Add 1.02 gal", `narrow gallon range collapses, got ${fmtDose({ minOz: 130, maxOz: 131 })}`);
  check(fmtAcid(127) === "127 fl oz" && fmtAcid(150) === "1.17 gal" && fmtAcid(2.5) === "2.5 fl oz", "single amounts");
  check(roundDose(2.41, "up") === 2.5 && roundDose(2.49, "down") === 2 && roundDose(57.2, "up") === 58 && roundDose(111.9, "down") === 108, "dose rounding");
  check(doseStep(3) === 0.5 && doseStep(20) === 1 && doseStep(40) === 2 && doseStep(80) === 4 && doseStep(150) === 8 && doseStep(300) === 16,
    "dose step grows with the dose, never under 0.5 fl oz");
  {
    const lad = doseLadder(9.5, 72);
    const ok = lad[0] === 9.5 && lad.at(-1) === 72 && lad.every((v, i) => i === 0 || (v > lad[i - 1] && v - lad[i - 1] <= doseStep(v) + 1e-9));
    check(ok && lad.includes(10) && lad.includes(40) && !lad.includes(41), `dose ladder steps by the dose step, got ${lad.join(",")}`);
  }

  // Acid dosing: the dose range must land LSI where it says, scale with volume and acid strength.
  if (lsiAvailable() && dosingAvailable()) {
    const water = { ch: 500, cya: 65, borate: 0, salt: 3000, tempF: 80 };
    const dc = { base: water, vol: 38000, acidPct: 31.45 };
    const lsiAt = (ph, ta) => computeLsi({ ...water, ph, ta }).si;
    const sug = acidSuggestion(dc, 8.1, 100, lsiAt(8.1, 100));
    check(sug && sug.kind === "scale" && sug.minOz > 0 && sug.maxOz > sug.minOz, `scale cell should get a dose range, got ${JSON.stringify(sug && { k: sug.kind, a: sug.minOz, b: sug.maxOz })}`);
    if (sug && sug.kind === "scale") {
      check(sug.min.lsi <= 0.005 && sug.min.lsi > -0.015, `low end should land LSI at about ${DOSE_LSI_START}, got ${sug.min.lsi}`);
      check(sug.max.lsi > -0.30 && sug.max.lsi < -0.27 && classify(round2(sug.max.lsi)) === STATUS.ACCEPTABLE,
        `high end should land LSI at about ${DOSE_LSI_FLOOR} (above −0.30), got ${sug.max.lsi}`);
      // Small pool: doses under 10 fl oz use 0.5 fl oz steps and stay on target.
      const tiny = acidSuggestion({ ...dc, vol: 900 }, 8.1, 100, lsiAt(8.1, 100));
      check(tiny.minOz < 10 && !Number.isInteger(tiny.minOz * 1) || tiny.minOz < 10,
        `900 gal dose should be under 10 fl oz, got ${tiny.minOz}`);
      check(tiny.min.lsi <= 0.005 && tiny.min.lsi > -0.12 && tiny.max.lsi > -0.30 && tiny.maxOz > tiny.minOz && tiny.minOz % 0.5 === 0,
        `900 gal: rounded doses should stay near target, got ${tiny.minOz}→${tiny.min.lsi}, ${tiny.maxOz}→${tiny.max.lsi}`);
      // The rounded doses themselves must stay on target.
      const atOz = (oz) => afterDose(dc, 8.1, 100, oz).lsi;
      const mid = afterDose(dc, 8.1, 100, 80);
      check(Math.abs(mid.flOz - 80) < 0.01, `afterDose should hit the requested dose, got ${mid.flOz}`);
      check(round2(atOz(sug.minOz)) <= DOSE_LSI_START, "rounded low-end dose should reach LSI 0.00");
      check(atOz(sug.maxOz) > -0.30, "rounded high-end dose should keep LSI above −0.30");
      check(sug.max.targetPh < sug.min.targetPh && sug.max.taAfter < sug.min.taAfter && sug.min.taAfter < 100,
        "more acid should mean lower pH and lower TA");
      const half = acidSuggestion({ ...dc, vol: 19000 }, 8.1, 100, lsiAt(8.1, 100));
      check(Math.abs(half.max.flOz * 2 - sug.max.flOz) < 0.01 * sug.max.flOz, "half the volume should need half the acid");
      const weak = acidSuggestion({ ...dc, acidPct: 14.5 }, 8.1, 100, lsiAt(8.1, 100));
      check(weak.maxOz > sug.maxOz * 1.8, "weaker acid should need more volume");
    }
    const idl = acidSuggestion(dc, 7.8, 80, lsiAt(7.8, 80));
    check(idl.kind === "ideal" && idl.minOz < idl.maxOz, "ideal cell: optional range, not needed");
    const near = acidSuggestion(dc, 7.9, 90, lsiAt(7.9, 90)); // LSI 0.26
    check(near.kind === "near" && near.minOz > 0, `cell at 0.26 should be "near", got ${near.kind}`);
    // Grid shows a dose exactly on cells whose shown LSI is above DOSE_SHOW_ABOVE.
    if (doseContext().base) {
      PH_LEVELS.forEach((ph, r) => TA_LEVELS.forEach((ta, c) => {
        const el = cellEls[r][c];
        const shown = Number(el.querySelector(".val").textContent.replace("−", "-"));
        const hasDose = !el.querySelector(".note").hidden;
        check(hasDose === (shown > DOSE_SHOW_ABOVE), `pH ${ph}/TA ${ta} (LSI ${shown}): dose shown = ${hasDose}`);
      }));
    }
    check(acidSuggestion(dc, 7.4, 70, lsiAt(7.4, 70)).kind === "low", "corrosive cell: no acid");

    // Slider in the Selected cell panel (if the selected cell has a range).
    const sl = $("dose-slider");
    if (sl && doseCtx) {
      const keep = sl.value;
      const lad = doseCtx.ladder;
      check(lad && lad[0] === doseCtx.sug.minOz && lad.at(-1) === doseCtx.sug.maxOz && Number(sl.max) === lad.length - 1,
        "slider should step through the dose ladder");
      sl.value = sl.max;
      sl.dispatchEvent(new Event("input"));
      const shown = $("dose-future").textContent;
      const after = afterDose(doseCtx.dc, doseCtx.ph, doseCtx.ta, lad.at(-1));
      check($("dose-oz").textContent === fmtAcid(lad.at(-1)) && shown.includes(after.targetPh.toFixed(2)) && shown.includes(`${Math.round(after.taAfter)} ppm`),
        "slider readout should show pH and TA after the chosen dose");
      check(round2(after.lsi) >= -0.29, "slider at max should keep LSI above −0.30");
      const atMin = afterDose(doseCtx.dc, doseCtx.ph, doseCtx.ta, lad[0]);
      check(round2(atMin.lsi) <= 0, "slider at min should bring LSI to 0.00 or lower");
      sl.value = keep;
      sl.dispatchEvent(new Event("input"));
      doseChoice.clear();
    }
  } else {
    check(false, "orenda_formula_literal.js has no orendaCalculateDosages()");
  }

  if (lsiAvailable()) {
    // Orenda formula vs. real-app calibration readings (from the formula file's notes).
    const base = { ph: 7.5, ta: 80, ch: 250, cya: 30, borate: 0, salt: 3000, tempF: 80 };
    const CAL = [
      [{}, -0.39], [{ ph: 7.8 }, -0.10], [{ ch: 400 }, -0.20], [{ ta: 120 }, -0.20],
      [{ cya: 60 }, -0.46], [{ tempF: 60 }, -0.56], [{ salt: 6000 }, -0.51],
    ];
    for (const [delta, want] of CAL) {
      const r = computeLsi({ ...base, ...delta });
      check(r && Math.abs(r.si - want) <= 0.01, `LSI ${JSON.stringify(delta)}: expected ≈${want}, got ${r && r.si}`);
    }
    // Every grid cell must show the active pool's calculated LSI.
    const { base: pb } = poolBase();
    if (pb) {
      PH_LEVELS.forEach((ph, r) => TA_LEVELS.forEach((ta, c) => {
        const res = computeLsi({ ...pb, ph, ta });
        const want = res ? fmtGridIndex(round2(res.si)) : "—";
        const got = cellEls[r][c].querySelector(".val").textContent;
        check(got === want, `cell pH ${ph}/TA ${ta}: expected ${want}, got ${got}`);
      }));
    }
  } else {
    check(false, "orenda_formula_literal.js did not load");
  }

  // Share/export encoding round-trips, including several pools with awkward names.
  const snap = getSettings(true);
  const same2 = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  check(same2(decodeCompact(encodeCompact(snap)), snap), "compact share encoding should round-trip");
  check(same2(await decodeShare(await encodeShare(snap)), snap), "share link payload should round-trip");
  const multi = { ...snap, active: 1, pools: [newPool("Back*yard_&~spa ✓"), newPool("Lap pool #2 (indoor)"), newPool("")].map((p) => poolSnapshot(p, true)) };
  multi.pools[1].values.vol = "12000";
  multi.pools[1].values.tempF = "";       // cleared field
  multi.pools[1].range = { phMin: 7.9, taMin: 170 };
  multi.pools[2].values.ch = "500.0";     // same number, different text: kept as typed
  const mDecoded = await decodeShare(await encodeShare(multi));
  multi.pools[1].values.tempF = "80";     // empty encodes as "default"
  check(same2(mDecoded, multi), `multi-pool share payload should round-trip, got ${JSON.stringify(mDecoded)}`);
  check(encodeCompact({ active: 0, pools: [poolSnapshot(newPool("My pool"), true)] }) === "9~My%20pool", "default pool encodes as just its name");
  if (typeof CompressionStream !== "undefined") {
    const z = await deflateB64(encodeCompact(multi));
    check(same2(await decodeShare("d" + z), multi), "deflate share payload should round-trip");
  }
  check((await decodeShare("c8~x")) === null, "unknown compact version should be rejected");
  const v2 = JSON.stringify([2, 8, 90, 0, "8", "90", 1, 0, ["Old", "19000", "400", "60", "0", "3000", "86"]]);
  const d2 = await decodeShare("j" + encodeURIComponent(v2));
  check(d2 && d2.ph === 8 && d2.active === 0 && d2.pools[0].name === "Old" && d2.pools[0].values.vol === "19000",
    "version 2 links should still load");
  const v3 = JSON.stringify([3, 8, 90, 0, "8", "90", 0, ["Old3", "20000", "400", "60", "0", "3000", "86"]]);
  const d3 = await decodeShare("j" + encodeURIComponent(v3));
  check(d3 && d3.pools[0].range === null && d3.pools[0].name === "Old3" && d3.pools[0].values.vol === "20000",
    "version 3 links should still load (default range)");
  const v4 = JSON.stringify([4, 8, 90, 0, "8", "90", 0, [7.6, 8.3, 90, 120], ["A", "1", "2", "3", "0", "4", "80"], ["B", "1", "2", "3", "0", "4", "80"]]);
  const d4 = await decodeShare("j" + encodeURIComponent(v4));
  check(d4 && d4.pools.length === 2 && d4.pools.every((p) => p.range.phMin === 7.6 && p.range.taMin === 90),
    "version 4 links: the grid-wide range should apply to every pool");
  const v5 = JSON.stringify([5, 7.9, 150, 1, "7.85", "155", 1, ["A", "1", "2", "3", "0", "4", "80", 7.4, 70], ["B", "1", "2", "3", "0", "4", "80", 7.9, 150]]);
  const d5 = await decodeShare("j" + encodeURIComponent(v5));
  check(d5 && d5.ph === 7.9 && d5.ta === 150 && d5.active === 1 && d5.pools[1].range.phMin === 7.9 && d5.pools[1].range.taMin === 150,
    "version 5 links should still load (typed-lookup fields dropped)");
  const v6 = JSON.stringify([6, 8, 90, 0, ["Old6", "15000", "400", "60", "0", "3000", "86", 7.6, 80]]);
  const d6 = await decodeShare("j" + encodeURIComponent(v6));
  check(d6 && d6.pools[0].values.vol === "15000" && d6.pools[0].values.tempF === "86" && d6.pools[0].range.phMin === 7.6 && d6.pools[0].range.taMin === 80,
    "version 6 links should still load");
  const v7 = JSON.stringify([7, 8, 90, 0, ["Old7", "15000", "400", "60", "0", "3000", "86", "14.5", 7.6, 80]]);
  const d7 = await decodeShare("j" + encodeURIComponent(v7));
  check(d7 && d7.pools[0].values.tempF === "86" && !("acid" in d7.pools[0].values) && d7.pools[0].range.phMin === 7.6 && d7.pools[0].range.taMin === 80,
    "version 7 links should still load (acid strength dropped)");
  check((await decodeShare("j" + encodeURIComponent("[9,7.4,70]"))) === null, "unknown share version should be rejected");
  check(same2(sanitizePools([{ name: 5, values: { vol: "<b>", ch: "300" } }])[0].values,
    { ...newPool("").values, ch: "300" }), "sanitizePools should drop bad values");

  // Reordering pool tabs.
  {
    const saved = JSON.stringify(getSettings(false));
    applySettings({ pools: [newPool("A"), newPool("B"), newPool("C")].map(p => poolSnapshot(p, false)), active: 0 });
    rebuildGrid(); renderPoolPanel(); update();
    const names = () => [...$("pool-tabs").children].map(t => t.textContent).join("");
    selectPool(2);
    check(movePool(2, 0) && names() === "CAB" && activeTitle() === "C" && activeIdx === 0, "movePool should move the tab and keep it active");
    check(!movePool(1, 1) && names() === "CAB", "moving a tab onto itself does nothing");
    $("pool-tab-0").focus();
    $("pool-tab-0").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true }));
    check(names() === "ACB" && activeTitle() === "C" && document.activeElement === $("pool-tab-1"), "Shift+→ should move the focused tab right");

    // Mouse drag: drag tab "A" (index 0) past the end.
    const box = $("pool-tabs"), a = $("pool-tab-0"), r = a.getBoundingClientRect();
    const y = r.top + r.height / 2, x0 = r.left + 5, x1 = box.getBoundingClientRect().right - TAB_EDGE_PX - 2;
    const pe = (type, x, target = window) => target.dispatchEvent(new PointerEvent(type,
      { pointerId: 7, pointerType: "mouse", button: 0, clientX: x, clientY: y, bubbles: true }));
    pe("pointerdown", x0, a);
    pe("pointermove", x0 + 20);
    pe("pointermove", x1);
    tabDragFrame(); // run one drag frame directly (headless rAF isn't reliable)
    pe("pointerup", x1);
    await new Promise(res => setTimeout(res, 80)); // let the post-drop click guard expire
    check(names() === "CBA" && activeTitle() === "C", `dragging a tab should reorder pools (got ${names()})`);
    check(pools.map(p => p.name).join("") === "CBA", "drag should reorder the pools array");

    applySettings(JSON.parse(saved));
    rebuildGrid(); renderPoolPanel(); update();
  }

  // Closing the legend: × warns first; hiding is saved locally, not shared.
  {
    $("legend-close").click();
    check(!$("legend-confirm").hidden && /won't be shown again/.test($("legend-confirm").textContent), "× should show the won't-be-shown-again warning");
    $("legend-keep").click();
    check($("legend-confirm").hidden && !$("legend-card").hidden, "Cancel should keep the legend");
    $("legend-close").click();
    $("legend-hide").click();
    check($("legend-card").hidden && getSettings(false).hideLegend === true && !("hideLegend" in getSettings(true)),
      "Hide legend should hide it and save it locally only");
    setLegendHidden(false);
  }

  // 10 ppm grid fills the card: the measured column count fits without scrolling,
  // and one more column would not.
  {
    ({ cols: fitTaCols, cellPx: fitTaCellPx } = measureTaCols());
    rebuildGrid(); update();
    const sc = document.querySelector(".chart-scroll");
    check(TA_LEVELS.length === fitTaCols && fitTaCols >= MIN_TA_COLS, `10 ppm: grid shows the fitted ${fitTaCols} columns`);
    check(sc.scrollWidth <= sc.clientWidth, `10 ppm: ${fitTaCols} columns fit without scrolling (${sc.scrollWidth} > ${sc.clientWidth})`);
    if (fitTaCols < 23) {
      fitTaCols++; fitTaCellPx = 0; rebuildGrid(); update();
      check(sc.scrollWidth > sc.clientWidth, `10 ppm: ${fitTaCols} columns should no longer fit`);
    }
    fitTaCols = fitSaved; fitTaCellPx = cellSaved;
    rebuildGrid(); update();
  }

  const msg = `Pool chart self-test: ${count - failed}/${count} passed`;
  failed ? console.error(msg) : console.info(msg);
  return { count, failed, failures };
}

function reportSelfTest(result) {
  const out = document.createElement("pre");
  out.id = "selftest-result";
  out.hidden = true;
  out.textContent = JSON.stringify(result);
  document.body.appendChild(out);
}

appReady
  .then(runSelfTests)
  .then(reportSelfTest)
  .catch((e) => {
    console.error("Pool chart self-test crashed:", e);
    reportSelfTest({ count: 0, failed: 1, failures: [`crashed: ${e && e.stack || e}`] });
  });
