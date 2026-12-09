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
    const w5 = ((cellEls.find((row) => row.every((e) => e.querySelector(".note").hidden)) || cellEls[0])[0]).getBoundingClientRect(); // a row with no dose notes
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
    const w10 = ((cellEls.find((row) => row.every((e) => e.querySelector(".note").hidden)) || cellEls[0])[0]).getBoundingClientRect(); // a row with no dose notes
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
  check(fmtDose({ minAmt: 58, maxAmt: 112 }) === "Add 58–112 fl oz", "fl oz range");
  check(fmtDose({ minAmt: 100, maxAmt: 201 }) === "Add 100 fl oz–1.57 gal", `mixed range, got ${fmtDose({ minAmt: 100, maxAmt: 201 })}`);
  check(fmtDose({ minAmt: 130, maxAmt: 300 }) === "Add 1.02–2.34 gal", `gallon range, got ${fmtDose({ minAmt: 130, maxAmt: 300 })}`);
  check(fmtDose({ minAmt: 128, maxAmt: 256 }) === "Add 1.00–2.00 gal", "exact gallons");
  check(fmtDose({ minAmt: 130, maxAmt: 131 }) === "Add 1.02 gal", `narrow gallon range collapses, got ${fmtDose({ minAmt: 130, maxAmt: 131 })}`);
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
    check(sug && sug.kind === "scale" && sug.minAmt > 0 && sug.maxAmt > sug.minAmt, `scale cell should get a dose range, got ${JSON.stringify(sug && { k: sug.kind, a: sug.minAmt, b: sug.maxAmt })}`);
    if (sug && sug.kind === "scale") {
      check(sug.min.lsi <= 0.005 && sug.min.lsi > -0.015, `low end should land LSI at about ${DOSE_LSI_START}, got ${sug.min.lsi}`);
      check(sug.max.lsi > -0.30 && sug.max.lsi < -0.27 && classify(round2(sug.max.lsi)) === STATUS.ACCEPTABLE,
        `high end should land LSI at about ${DOSE_LSI_FLOOR} (above −0.30), got ${sug.max.lsi}`);
      // Small pool: doses under 10 fl oz use 0.5 fl oz steps and stay on target.
      const tiny = acidSuggestion({ ...dc, vol: 900 }, 8.1, 100, lsiAt(8.1, 100));
      check(tiny.minAmt < 10 && !Number.isInteger(tiny.minAmt * 1) || tiny.minAmt < 10,
        `900 gal dose should be under 10 fl oz, got ${tiny.minAmt}`);
      check(tiny.min.lsi <= 0.005 && tiny.min.lsi > -0.12 && tiny.max.lsi > -0.30 && tiny.maxAmt > tiny.minAmt && tiny.minAmt % 0.5 === 0,
        `900 gal: rounded doses should stay near target, got ${tiny.minAmt}→${tiny.min.lsi}, ${tiny.maxAmt}→${tiny.max.lsi}`);
      // The rounded doses themselves must stay on target.
      const atOz = (oz) => afterDose(dc, 8.1, 100, oz).lsi;
      const mid = afterDose(dc, 8.1, 100, 80);
      check(Math.abs(mid.flOz - 80) < 0.01, `afterDose should hit the requested dose, got ${mid.flOz}`);
      check(round2(atOz(sug.minAmt)) <= DOSE_LSI_START, "rounded low-end dose should reach LSI 0.00");
      check(atOz(sug.maxAmt) > -0.30, "rounded high-end dose should keep LSI above −0.30");
      check(sug.max.targetPh < sug.min.targetPh && sug.max.taAfter < sug.min.taAfter && sug.min.taAfter < 100,
        "more acid should mean lower pH and lower TA");
      const half = acidSuggestion({ ...dc, vol: 19000 }, 8.1, 100, lsiAt(8.1, 100));
      check(Math.abs(half.max.flOz * 2 - sug.max.flOz) < 0.01 * sug.max.flOz, "half the volume should need half the acid");
      const weak = acidSuggestion({ ...dc, acidPct: 14.5 }, 8.1, 100, lsiAt(8.1, 100));
      check(weak.maxAmt > sug.maxAmt * 1.8, "weaker acid should need more volume");
    }
    const idl = acidSuggestion(dc, 7.8, 80, lsiAt(7.8, 80));
    check(idl.kind === "ideal" && idl.minAmt < idl.maxAmt, "ideal cell: optional range, not needed");
    const near = acidSuggestion(dc, 7.9, 90, lsiAt(7.9, 90)); // LSI 0.26
    check(near.kind === "near" && near.minAmt > 0, `cell at 0.26 next to a purple cell should be "near", got ${near.kind}`);
    check(touchesScale(dc.base, 7.9, 90) && !touchesScale(dc.base, 7.8, 80), "touchesScale: 7.9/90 shares a side with purple (8.0/90), 7.8/80 doesn't");
    // 7.9/80 (0.19) only touches purple at a corner (8.0/90): no dose.
    check(classify(round2(lsiAt(8.0, 90))) === STATUS.SCALE && classify(round2(lsiAt(8.0, 80))) !== STATUS.SCALE &&
      classify(round2(lsiAt(7.9, 90))) !== STATUS.SCALE && !touchesScale(dc.base, 7.9, 80), "corner-only contact doesn't count");
    // Grid: acid on cells that are, or share a side with, Scale forming; baking
    // soda on cells that are, or share a side with, Corrosive. Recommended dose only.
    if (doseContext().base) {
      const b = doseContext().base;
      PH_LEVELS.forEach((ph, r) => TA_LEVELS.forEach((ta, c) => {
        const el = cellEls[r][c];
        const shown = Number(el.querySelector(".val").textContent.replace("−", "-"));
        const hasDose = !el.querySelector(".note").hidden;
        const wantAcid = shown > 0 && (classify(shown) === STATUS.SCALE || touchesStatus(b, ph, ta, STATUS.SCALE));
        const settles = shown < 0 && round2(sodaAtCeiling(doseContext(), ph, ta, 0).lsi) >= 0; // pH ceiling would balance it
        const raise = shown < 0 ? taRaiseSuggestion(doseContext(), ph, ta, computeLsi({ ...b, ph, ta }).si) : null;
        const ashNow = sodaLeavesCorrosive(raise); // baking soda wouldn't lift it out of Corrosive now
        const wantSoda = shown < 0 && (classify(shown) === STATUS.CORROSIVE || touchesStatus(b, ph, ta, STATUS.CORROSIVE)) && !settles && !ashNow;
        const wantAsh = classify(shown) === STATUS.CORROSIVE && (settles || ashNow); // Corrosive, baking soda not called for / too slow
        const want1 = wantAcid || wantSoda || wantAsh;
        check(hasDose === want1, `pH ${ph}/TA ${ta} (LSI ${shown}): dose shown = ${hasDose}, want ${want1}`);
        if (hasDose) {
          const si = computeLsi({ ...b, ph, ta }).si;
          const want = wantAcid ? `Add ${fmtAcid(acidSuggestion(doseContext(), ph, ta, si).minAmt)} acid`
            : wantSoda ? `Add ${fmtCups(sodaSuggestion(doseContext(), ph, ta, si).minAmt)} baking soda`
            : `Add ${fmtCups(ashSuggestion(doseContext(), ph, ta, si).minAmt)} soda ash`;
          const txt = el.querySelector(".dose").textContent;
          check(txt === want, `pH ${ph}/TA ${ta}: cell should show "${want}", got "${txt}"`);
        }
      }));
    }

    // Baking soda: 1.4 lb per 10,000 gal raises TA about 10 ppm.
    check(Math.abs(sodaPpmPerLb(10000) * 1.4 - 10) < 0.05, `baking soda strength: 1.4 lb/10k gal → ${(sodaPpmPerLb(10000) * 1.4).toFixed(2)} ppm`);
    check(fmtCups(0.125) === "⅛ cup" && fmtCups(0.75) === "¾ cup" && fmtCups(1) === "1 cup" && fmtCups(1.25) === "1¼ cups" && fmtCups(12) === "12 cups" && fmtCups(3.375) === "3⅜ cups",
      `baking soda / soda ash amounts in cups, got ${[0.125, 0.75, 1, 1.25, 12, 3.375].map(fmtCups)}`);
    check(fmtDose({ minAmt: 0.75, maxAmt: 4.5 }, cupAmount) === "Add ¾–4½ cups", `cup range, got ${fmtDose({ minAmt: 0.75, maxAmt: 4.5 }, cupAmount)}`);
    check(Math.abs(sodaPpmPerCup(10000) - sodaPpmPerLb(10000) * 8.6 / 16) < 1e-9 && fmtWeight(1, SODA_LB_PER_CUP) === "9 oz" && fmtWeight(5, SODA_LB_PER_CUP) === "2.7 lb",
      "cups ↔ weight (baking soda ~8.6 oz per cup)");
    // Default water (CH 500): at pH 7.4 / TA 70 the pH ceiling (8.06) already
    // brings LSI to about +0.26, so no baking soda — let pH rise.
    {
      const st = sodaSuggestion(dc, 7.4, 70, lsiAt(7.4, 70));
      check(st && st.kind === "settles" && st.ceil.ceil > 8 && round2(st.ceil.lsi) >= 0, `CH 500: pH ceiling balances it, no baking soda (got ${st && st.kind})`);
    }
    // Softer water (CH 200): LSI at the ceiling stays negative, so baking soda is needed.
    {
      const soft = { ...dc, base: { ...dc.base, ch: 200 } };
      const at = (ph, ta) => computeLsi({ ...soft.base, ph, ta }).si;
      const soda = sodaSuggestion(soft, 7.4, 70, at(7.4, 70));
      check(soda && soda.kind === "corrosive" && soda.minAmt > 0 && soda.maxAmt > soda.minAmt,
        `CH 200 corrosive cell should get a baking soda range, got ${JSON.stringify(soda && { k: soda.kind, a: soda.minAmt, b: soda.maxAmt })}`);
      if (soda && soda.ceilMin) {
        check(round2(soda.ceilMin.lsi) >= 0 && soda.ceilMin.lsi < 0.05, `recommended baking soda brings LSI at the pH ceiling to 0.00, got ${soda.ceilMin.lsi}`);
        const less = sodaAtCeiling(soft, 7.4, 70, soda.minAmt - doseStep(soda.minAmt, SODA_STEPS));
        check(less.lsi < 0.0001, `one step less baking soda falls short of LSI 0.00 at the ceiling (${less.lsi})`);
        check(round2(soda.ceilMax.lsi) <= SODA_LSI_CEIL && soda.ceilMax.lsi > 0.2, `most baking soda keeps LSI at the ceiling ≤ +0.29, got ${soda.ceilMax.lsi}`);
        check(soda.ceilMin.ceil > 7.4 && soda.ceilMax.ceil >= soda.ceilMin.ceil, "pH ceiling recomputed with the raised TA");
        check(soda.min.taAfter > 70 && soda.max.taAfter > soda.min.taAfter && soda.min.targetPh === 7.4 && soda.min.lsi < soda.ceilMin.lsi,
          "baking soda raises TA; LSI now is below LSI at the ceiling");
      }
      check(sodaSuggestion(soft, 7.5, 70, at(7.5, 70)).kind === "near" || classify(round2(at(7.5, 70))) === STATUS.CORROSIVE, "beside a corrosive cell: near");
    }
    check(sodaSuggestion(dc, 7.8, 80, lsiAt(7.8, 80)).kind === "high", "positive LSI: no baking soda");

    // Fresh water instead of baking soda for pools under 2,000 gal (fill water TA 220).
    {
      const small = { ...dc, vol: 1500, base: { ...dc.base, ch: 200 } };
      check(useFreshWater(small) && !useFreshWater({ ...small, vol: 2000 }), "fresh water below 2,000 gal only");
      check(freshTa(70, 0) === 70 && freshTa(70, 100) === 220 && Math.abs(freshTa(70, 20) - 100) < 1e-9, "fresh water mixes TA toward 220");
      const at = (ph, ta) => computeLsi({ ...small.base, ph, ta }).si;
      const fr = taRaiseSuggestion(small, 7.4, 70, at(7.4, 70));
      check(fr && fr.kind === "corrosive" && Number.isInteger(fr.minAmt) && fr.minAmt > 0 && fr.maxAmt >= fr.minAmt && fr.maxAmt <= 100,
        `small pool: fresh water percentage range, got ${JSON.stringify(fr && { k: fr.kind, a: fr.minAmt, b: fr.maxAmt })}`);
      if (fr && fr.ceilMin) {
        check(round2(fr.ceilMin.lsi) >= 0 && fr.ceilMin.lsi < 0.06, `recommended fresh water brings LSI at the pH ceiling to 0.00, got ${fr.ceilMin.lsi}`);
        check(freshAtCeiling(small, 7.4, 70, fr.minAmt - 1).lsi < 0.0001, "one percent less falls short of 0.00 at the ceiling");
        check(round2(fr.ceilMax.lsi) <= SODA_LSI_CEIL, "most fresh water keeps LSI at the ceiling ≤ +0.29");
        check(Math.abs(fr.min.taAfter - freshTa(70, fr.minAmt)) < 1e-9, "fresh water TA after = mix");
      }
    }

    // Liquid chlorine: never baking soda; soda ash for Corrosive water.
    {
      const softLiq = { ...dc, base: { ...dc.base, ch: 200 }, liquidCl: true };
      check(taRaiseSuggestion({ ...softLiq, liquidCl: false }, 7.4, 70, computeLsi({ ...softLiq.base, ph: 7.4, ta: 70 }).si).kind === "corrosive",
        "CH 200 without liquid chlorine: baking soda");
    }

    // Soda ash: Corrosive cell where the pH ceiling makes baking soda unnecessary (CH 500, pH 7.4 / TA 70).
    {
      const ash = ashSuggestion(dc, 7.4, 70, lsiAt(7.4, 70));
      check(ash && ash.minAmt > 0 && ash.maxAmt > ash.minAmt, `corrosive cell should get a soda ash range, got ${JSON.stringify(ash && { a: ash.minAmt, b: ash.maxAmt })}`);
      if (ash) {
        check(classify(round2(ash.min.lsi)) !== STATUS.CORROSIVE && ash.min.lsi < -0.22, `recommended soda ash lifts LSI just out of Corrosive (−0.29), got ${ash.min.lsi}`);
        const lessAsh = afterAshDose(dc, 7.4, 70, ash.minAmt - doseStep(ash.minAmt, SODA_STEPS));
        check(lessAsh.lsi < -0.2949 + 0.0001, `one step less soda ash stays Corrosive (${lessAsh.lsi})`);
        check(round2(ash.max.lsi) <= SODA_LSI_CEIL && ash.max.lsi > 0.2, `most soda ash stays below Scale forming, got ${ash.max.lsi}`);
        check(ash.min.targetPh > 7.4 && ash.max.targetPh > ash.min.targetPh && ash.min.taAfter > 70 && ash.max.taAfter > ash.min.taAfter,
          "soda ash raises pH and TA");
        const inv = afterAshDose(dc, 7.4, 70, ash.min.amt);
        check(Math.abs(inv.amt - ash.min.amt) < 0.01, "afterAshDose inverts the dose");
        check(ash.ceilMin && ash.ceilMin.lsi > ash.ceil0.lsi, "soda ash raises LSI at the pH ceiling too (adds alkalinity)");
      }
      check(ashSuggestion(dc, 7.5, 70, lsiAt(7.5, 70)) === null, "soda ash only for Corrosive cells (7.5/70 is Acceptable)");
    }

    check(acidSuggestion(dc, 7.4, 70, lsiAt(7.4, 70)).kind === "low", "corrosive cell: no acid");

    // Slider in the Selected cell panel (if the selected cell has a range).
    const selKeep = { ph: state.ph, ta: state.ta };
    onCellClick(8.1, 100); // a Scale forming cell, so the slider is shown
    const sl = $("dose-slider");
    check(sl && doseCtx, "scale-forming cell should show the dose slider");
    if (sl && doseCtx) {
      const keep = sl.value;
      const lad = doseCtx.ladder;
      const mi = doseCtx.minIdx;
      check(lad && lad[mi] === doseCtx.sug.minAmt && lad.at(-1) === doseCtx.sug.maxAmt && Number(sl.max) === lad.length - 1,
        "slider should step through the dose ladder");
      check(mi > 0 && lad[0] < doseCtx.sug.minAmt && lad[0] >= doseCtx.sug.minAmt * DOSE_LOW_FRACTION - 1e-9 && lad.every((v, i) => !i || v > lad[i - 1]),
        `slider should include doses below the minimum, from about a quarter of it (got ${lad[0]} for minimum ${doseCtx.sug.minAmt})`);
      check(Number(sl.value) === mi, "slider starts at the minimum dose");
      // "recommended …" label: ▲ at the tick; text centred under it but kept inside the panel.
      {
        const mark = document.querySelector(".dose-min-mark"), tri = mark.querySelector(".tri"), txt = mark.querySelector(".txt");
        const inside = () => {
          const b = mark.closest(".dose-pick").getBoundingClientRect(), r = txt.getBoundingClientRect();
          return r.left >= b.left - 0.5 && r.right <= b.right + 0.5;
        };
        const keepLeft = tri.style.left;
        const ok = ["0%", "100%", keepLeft].every((pos) => { tri.style.left = pos; placeMinMark(); return inside(); });
        tri.style.left = keepLeft; placeMinMark();
        const t = tri.getBoundingClientRect(), r = txt.getBoundingClientRect();
        check(ok && Math.abs((r.left + r.right) / 2 - (t.left + t.right) / 2) < 1.5 || ok && (r.left <= t.left && r.right >= t.right),
          "recommended label stays inside the panel at either end, centred under the ▲ when there's room");
      }
      sl.value = mi;
      sl.dispatchEvent(new Event("input"));
      check($("dose-danger").hidden && $("dose-low").hidden, "minimum dose: no warnings");
      sl.value = 0;
      sl.dispatchEvent(new Event("input"));
      const atLow = afterDose(doseCtx.dc, doseCtx.ph, doseCtx.ta, lad[0]);
      check(!$("dose-low").hidden && /more often/.test($("dose-low").textContent) && $("dose-danger").hidden && round2(atLow.lsi) > 0,
        "below the minimum: more-frequent-dosing warning, LSI stays above 0");
      sl.value = sl.max;
      sl.dispatchEvent(new Event("input"));
      check(Number(sl.max) === 0 || (!$("dose-danger").hidden && /Danger zone/.test($("dose-danger").textContent)),
        "above the minimum dose: danger-zone warning shown");
      const shown = $("dose-future").textContent;
      const after = afterDose(doseCtx.dc, doseCtx.ph, doseCtx.ta, lad.at(-1));
      check($("dose-oz").textContent === fmtAcid(lad.at(-1)) && shown.includes(after.targetPh.toFixed(2)) && shown.includes(`${Math.round(after.taAfter)} ppm`),
        "slider readout should show pH and TA after the chosen dose");
      check(round2(after.lsi) >= -0.29, "slider at max should keep LSI above −0.30");
      const atMin = afterDose(doseCtx.dc, doseCtx.ph, doseCtx.ta, lad[mi]);
      check(round2(atMin.lsi) <= 0, "slider at min should bring LSI to 0.00 or lower");
      sl.value = keep;
      sl.dispatchEvent(new Event("input"));
      doseChoice.clear();
    }
    // Selected corrosive cell, default water: pH ceiling makes baking soda unnecessary → soda ash.
    onCellClick(7.4, 70);
    {
      const sl3 = $("dose-slider");
      check(sl3 && doseCtx && doseCtx.chem === CHEM.ash && /Soda ash/.test($("result").textContent) && /ceiling/.test($("result").textContent),
        "CH 500 corrosive cell: soda ash advice and slider, mentions the pH ceiling");
      if (sl3 && doseCtx) {
        check(/LSI at pH ceiling/.test($("dose-future").textContent), "soda ash readout shows LSI at the pH ceiling");
        sl3.value = sl3.max; sl3.dispatchEvent(new Event("input"));
        check(!$("dose-danger").hidden && /soda ash/.test($("dose-danger").textContent), "soda ash above recommended: danger zone");
        sl3.value = 0; sl3.dispatchEvent(new Event("input"));
        check(!$("dose-low").hidden && /stays Corrosive/.test($("dose-low").textContent), "soda ash below recommended: stays-corrosive warning");
        doseChoice.clear();
      }
    }
    // Acceptable cell beside it, same water: no baking soda, no soda ash.
    onCellClick(7.5, 70);
    check(!$("dose-slider") && /No baking soda/.test($("result").textContent), "CH 500 acceptable cell: pH ceiling balances it, no dose");
    // Softer water (CH 200). Corrosive pH 7.4 / TA 70: baking soda would still
    // read Corrosive right after dosing, so soda ash instead.
    const chKeep = activePool().values.ch;
    activePool().values.ch = "200"; update();
    onCellClick(7.4, 70);
    check(doseCtx && doseCtx.chem === CHEM.ash && /wouldn't lift LSI out of Corrosive/.test($("result").textContent),
      "CH 200 corrosive cell: baking soda too slow → soda ash, says why");
    {
      const raise = taRaiseSuggestion(doseContext(), 7.4, 70, computeLsi({ ...doseContext().base, ph: 7.4, ta: 70 }).si);
      check(raise && classify(round2(raise.min.lsi)) === STATUS.CORROSIVE && sodaLeavesCorrosive(raise), "recommended baking soda leaves 7.4/70 Corrosive now");
    }
    // pH 7.9 / TA 70 (Acceptable, beside Corrosive 7.8/70): baking soda advice and slider.
    onCellClick(7.9, 70);
    {
      const sl2 = $("dose-slider");
      check(sl2 && doseCtx && doseCtx.chem === CHEM.soda && /Baking soda/.test($("result").textContent), "CH 200 corrosive cell: baking soda advice with a slider");
      if (sl2 && doseCtx) {
        const lad = doseCtx.ladder, mi = doseCtx.minIdx;
        check(lad[mi] === doseCtx.sug.minAmt && mi > 0, "baking soda slider starts at the recommended dose, with smaller doses below");
        check(/LSI at pH ceiling/.test($("dose-future").textContent), "baking soda readout shows LSI at the pH ceiling");
        sl2.value = sl2.max; sl2.dispatchEvent(new Event("input"));
        const top = sodaAtCeiling(doseCtx.dc, doseCtx.ph, doseCtx.ta, lad.at(-1));
        check(!$("dose-danger").hidden && /Scale forming/.test($("dose-danger").textContent) && round2(top.lsi) <= SODA_LSI_CEIL,
          "baking soda above recommended: danger zone, LSI at the ceiling stays ≤ +0.29");
        sl2.value = 0; sl2.dispatchEvent(new Event("input"));
        check(!$("dose-low").hidden && /baking soda again sooner/.test($("dose-low").textContent), "baking soda below recommended: add-again-sooner warning");
        check($("dose-oz").textContent === fmtCups(lad[0]), "baking soda slider readout in oz/lb");
        doseChoice.clear();
      }
    }
    // Small pool: fresh water instead of baking soda, in the grid and the panel.
    const volKeep = activePool().values.vol;
    activePool().values.vol = "1500"; update();
    onCellClick(7.9, 70);
    {
      const cell = cellEls[PH_LEVELS.indexOf(7.9)][TA_LEVELS.indexOf(70)];
      check(/^Replace \d+% water$/.test(cell.querySelector(".dose").textContent), `small pool cell: "Replace N% water", got "${cell.querySelector(".dose").textContent}"`);
      const sl4 = $("dose-slider");
      check(sl4 && doseCtx && doseCtx.chem === CHEM.fresh && /Fresh water/.test($("result").textContent) && /220/.test($("result").textContent),
        "small pool: fresh water advice (fill TA 220) with a slider");
      if (sl4 && doseCtx) check(/%$/.test($("dose-oz").textContent), "fresh water slider reads in %");
      check(!/baking soda/i.test(cell.textContent), "small pool: no baking soda in the grid");
      doseChoice.clear();
    }
    // CYA guess (spas): the pH ceiling of a known CYA gives that CYA back.
    {
      const b = { ...poolBase().base, cya: 70 };
      const c = phCeilingPort({ ...b, ph: 7.5, ta: 80 });
      const g = c && cyaForCeiling(b, c, 80);
      check(g && Math.abs(g.cya - 70) < 0.5, `CYA guess round-trip: ceiling ${c} at CYA 70 → ${g && g.cya}`);
      check(cyaForCeiling(b, 9.5, 80).below, "CYA guess: pH above the no-CYA ceiling → about 0");
      onCellClick(7.9, 80);
      const d = $("cya-guess");
      check(d && /chlorine feeder/.test(d.textContent) && /stops rising/.test(d.textContent), "spa: Guess CYA section with instructions");
      check(/pH off by up to ±0\.05 and TA by up to ±5, it could be anywhere from \d+ to \d+\+? ppm/.test($("cya-guess-range")?.textContent || ""),
        `CYA guess states the worst-case range, got "${$("cya-guess-range")?.textContent}"`);
      const use = d && d.querySelector(".cya-use");
      if (use) {
        const want = use.dataset.cya, cyaKeep = activePool().values.cya;
        use.click();
        check(activePool().values.cya === want && $("pool-cya").value === want, `Use button sets CYA to ${want}`);
        activePool().values.cya = cyaKeep; $("pool-cya").value = cyaKeep;
      } else check(false, `spa: CYA estimate with a Use button, got "${d && d.textContent}"`);
    }
    activePool().values.vol = volKeep; update();
    check(!$("cya-guess"), "no Guess CYA section above the spa size");
    // Liquid chlorine (CH 200): Corrosive cells get soda ash, nothing gets baking soda.
    activePool().values.cl = "1"; update();
    onCellClick(7.4, 70);
    {
      const sl5 = $("dose-slider");
      check(sl5 && doseCtx && doseCtx.chem === CHEM.ash && /liquid chlorine/.test($("result").textContent),
        "liquid chlorine, corrosive cell: soda ash (explains liquid chlorine raises TA)");
      const texts = cellEls.flat().map((e) => e.querySelector(".note").hidden ? "" : e.querySelector(".dose").textContent);
      check(!texts.some((t) => /baking soda|water$/.test(t)) && texts.some((t) => /soda ash/.test(t)), "liquid chlorine: grid shows soda ash, never baking soda");
      const nonCorrosiveDose = cellEls.flat().some((e) => {
        const v = Number(e.querySelector(".val").textContent.replace("−", "-"));
        return v < 0 && classify(v) !== STATUS.CORROSIVE && !e.querySelector(".note").hidden;
      });
      check(!nonCorrosiveDose, "liquid chlorine: no dose on negative cells that aren't Corrosive");
      doseChoice.clear();
    }
    renderPoolPanel();
    check($("pool-cl") && $("pool-cl").value === "1", "chlorine source select shows the pool's setting");
    activePool().values.cl = "0";
    activePool().values.ch = chKeep; update();
    onCellClick(selKeep.ph, selKeep.ta);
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

  // Chlorine source: a pool setting, carried in share links after the range
  // (so links made before it existed still decode, as "Other").
  {
    const liq = newPool("Liq"); liq.values.cl = "1"; liq.range = { phMin: 7.6, taMin: 90 };
    const enc = encodeCompact({ active: 0, pools: [poolSnapshot(liq, true)] });
    const dec = decodeCompact(enc);
    check(dec && dec.pools[0].values.cl === "1" && dec.pools[0].range.phMin === 7.6 && dec.pools[0].range.taMin === 90,
      `chlorine source round-trips in share links (${enc})`);
    const old = decodeCompact("9~Old_20000_400____86_7.6_90");
    check(old && old.pools[0].values.cl === "0" && old.pools[0].values.tempF === "86" && old.pools[0].range.taMin === 90,
      "v9 links from before the chlorine setting: range intact, chlorine = Other");
    check(encodeCompact({ active: 0, pools: [poolSnapshot(newPool("A"), true)] }) === "9~A", "default chlorine source adds nothing to links");
  }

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
    check(legendShowFromSearch("?legend=show") && legendShowFromSearch("?x=1&legend=1") && !legendShowFromSearch("?legend=no") && !legendShowFromSearch(""),
      "?legend=show URL toggle parsing");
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
      const fitted = fitTaCols;
      fitTaCols++; fitTaCellPx = 0; rebuildGrid(); updateGrid();
      check(sc.scrollWidth > sc.clientWidth, `10 ppm: ${fitTaCols} columns should no longer fit`);
      // Safety net: update() notices the overflow and drops the extra column.
      update();
      check(sc.scrollWidth <= sc.clientWidth && fitTaCols === fitted && TA_LEVELS.length === fitted,
        `overflowing grid refits to ${fitted} columns, got ${fitTaCols} (${sc.scrollWidth} > ${sc.clientWidth})`);
      // At MIN_TA_COLS the cells shrink instead.
      const wideCell = cellEls[0][0].parentElement.getBoundingClientRect().width;
      fitTaCols = MIN_TA_COLS; fitTaCellPx = Math.ceil(sc.clientWidth / MIN_TA_COLS); rebuildGrid(); updateGrid();
      check(sc.scrollWidth > sc.clientWidth, "oversized cells overflow before the safety net");
      update();
      check(sc.scrollWidth <= sc.clientWidth && fitTaCols === MIN_TA_COLS && fitTaCellPx > 0,
        `at ${MIN_TA_COLS} columns the cells shrink to fit (${fitTaCellPx}px, was ${wideCell}px; ${sc.scrollWidth} > ${sc.clientWidth})`);
    }
    fitTaCols = fitSaved; fitTaCellPx = cellSaved;
    rebuildGrid(); update();
  }

  // After fitting to the screen, the grid never scrolls sideways, at either TA step.
  {
    const keep = { step: TA_AXIS.step, f: [fitTaCols, fitTaCellPx, fitTaCols5, fitTaCellPx5], range: { ...state.range }, sel: [state.ph, state.ta] };
    const sc = document.querySelector(".chart-scroll");
    for (const step of [10, 5]) {
      setTaStep(step); refitTaCols(); rebuildGrid(); update();
      check(sc.scrollWidth <= sc.clientWidth && TA_LEVELS.length >= MIN_TA_COLS,
        `${step} ppm: fitted grid (${TA_LEVELS.length} columns) has no sideways scroll (${sc.scrollWidth} > ${sc.clientWidth})`);
    }
    setTaStep(keep.step);
    [fitTaCols, fitTaCellPx, fitTaCols5, fitTaCellPx5] = keep.f;
    state.range = keep.range; [state.ph, state.ta] = keep.sel;
    rebuildGrid(); update();
  }

  // QR code: module-for-module match with the qrcode npm package (byte mode, v4, level M, mask 5).
  {
    const ref = "fe5c663fc17850506ebcc12bb7557545dba77c9aec10ba9507faaaaafe01f3310082eada67721ffb8798cdf29a84a19f83ec62c4430b25a30e9f6cf73ba4bb6d11a51685c0dcccff98935ed65dc5f929e15dedecd341cc64022ed28ba8492d601f70bef66c29f8005ffe45ff96f2ead043fef1fba119efddd12306d6e86c4c7f04b4063cfecd62d10"; // qrcode npm, byte mode
    const qr = qrEncode("https://example.com/pool/#s=9~My%20pool_15000", 5);
    let bits = "";
    for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) bits += qr.dark(x, y) ? 1 : 0;
    let hex = "";
    for (let i = 0; i < bits.length; i += 4) hex += parseInt(bits.slice(i, i + 4).padEnd(4, "0"), 2).toString(16);
    check(qr.version === 4 && qr.size === 33 && hex === ref, "QR encoder matches the reference library");
    check(qrEncode("x".repeat(2400)) === null, "QR: too-long text returns null");
    await onQr();
    const r = $("share-qr").getBoundingClientRect();
    check($("share-qr").open && $("share-qr-code").querySelector("svg path") && $("qr-btn").getAttribute("aria-expanded") === "true" &&
      r.width >= document.documentElement.clientWidth - 1 && r.height >= document.documentElement.clientHeight - 1,
      `QR button shows the code full-screen (open ${$("share-qr").open}, ${r.width}×${r.height} in ${innerWidth}×${innerHeight}, expanded ${$("qr-btn").getAttribute("aria-expanded")})`);
    const svgW = $("share-qr-code").querySelector("svg").getBoundingClientRect().width;
    check($("share-qr").scrollWidth <= $("share-qr").clientWidth && svgW > 300, `QR fills the screen without sideways scroll (svg ${Math.round(svgW)}px)`);
    const before = $("share-qr-code").innerHTML;
    activePool().values.tempF = "85"; update();
    await new Promise((r) => setTimeout(r, 50));
    check($("share-qr-code").innerHTML !== before, "QR code refreshes after an edit");
    activePool().values.tempF = "80"; update();
    $("qr-close").click();
    check(!$("share-qr").open && $("qr-btn").getAttribute("aria-expanded") === "false", "✕ closes the QR code");
    await onQr();
    $("share-qr").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    check(!$("share-qr").open, "tapping outside the code closes it");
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
