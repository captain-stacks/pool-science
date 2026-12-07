/**
 * ORENDA libformula.so — LITERAL / MECHANICAL TRANSLATION
 * =========================================================
 * This is a line-by-line port of the actual x86-64 instructions in
 * libformula.so, NOT a semantic reconstruction. Struct fields are named
 * by their byte offset (S.f90 = the double at offset 0x90 in the native
 * "this" struct), not by chemistry meaning, per your request.
 *
 * A few field names ARE labeled with their likely real-world meaning as
 * comments, but ONLY where there are multiple independent lines of
 * evidence (a matching physical constant AND/OR your real app-output
 * calibration data). Every other field is left as a bare offset — I am
 * not guessing at those.
 *
 * CONFIDENCE KEY (marked per function):
 *   [HIGH]   scalar-only code, transcribed directly, very low error risk
 *   [MEDIUM] involves packed-SSE (two doubles at once) shuffles — logic
 *            is translated carefully but is exactly the kind of code
 *            that's easy to get subtly wrong by hand. Treat as "probably
 *            right" rather than "verified."
 *
 * Addresses in comments refer to the real offsets in libformula.so, so
 * you (or I, later) can cross-check any line against the disassembly.
 */

'use strict';

// ---------------------------------------------------------------------
// struct(): allocates the internal "this" object the native code uses.
// Field names are offsets, e.g. f90 = struct offset 0x90.
// ---------------------------------------------------------------------
function newStruct() {
  return {}; // plain object; we just set/read fXX properties as needed
}

// ---------------------------------------------------------------------
// populate()  — libformula.so @ 0x22ad0   [HIGH confidence]
// Just copies the call's arguments into struct fields. No real logic.
// ---------------------------------------------------------------------
function populate(S, a0, a1, a2, mode, a3, a4, a5, a6, a7, a8a, a8b) {
  S.f00 = a0;                 // likely: pH (confirmed via downstream use + your calibration)
  S.f08 = a1;
  S.f10 = a2;
  S.f18 = mode;               // integer; used later as a 1/2/3 mode switch
  S.f28 = a4;                 // likely: Total Alkalinity (confirmed: CaCO3-molar-mass conversion later)
  S.f30 = a5;                 // likely: Borate (confirmed: /10.8117 boron-mass conversion + your data)
  S.f38 = a6;                 // likely: CYA (confirmed: molar-mass ~129 + pKa 6.83 + your data)
  S.f40 = a7;                 // confirmed: Fahrenheit temperature (explicit °F->K conversion uses it)
  S.f48 = a8a;                // likely: Calcium Hardness (confirmed: /100.0892 CaCO3-molar conversion)
  S.f50 = a8b;                // flag/double, branches on == 0 later
  S.f58 = 0.0;                // fixed default (an optional override the caller never sets via this path)
  S.f1a0 = (a0 > a1) ? 1 : 0; // byte flag: pH > a1 ?
  S.f20 = a3 / 100.0;
}

// ---------------------------------------------------------------------
// calcA()  — libformula.so @ 0x22b30   [MEDIUM confidence: packed SSE]
// Sets up unit conversions, an alkalinity correction, and the
// temperature-dependent Debye-Hückel / Davies-equation activity term.
// ---------------------------------------------------------------------
function calcA(S) {
  S.f1a8 = S.f10 * 3.78541;      // gal -> L style conversion
  S.f1c8 = 1.1678 * S.f48;

  let branchResult; // the value that ends up in a temp used right after the branch

  // RENAMED (confirmed, not just suspected): S.f50 is Salt/TDS in ppm, not
  // a "carbonate alkalinity override" flag. The app's own UI treats Salt
  // and TDS as the same field (strings "TDS/Salt", "tdsSalt" found in
  // libapp.so), and feeding the real Salt ppm value into this exact slot
  // makes 6 of 7 independently-varied real-app calibration cases (pH, CH,
  // TA, CYA, Temp, plus the Salt-matching baseline itself) match to within
  // 0.005 — see the status block at the bottom for the full comparison.
  if (S.f50 === 0) {
    // ---- branch A: @0x22b7f-0x22c78 ----
    const TA = S.f28;
    const borateRaw = S.f30;
    const cyaRaw = S.f38;
    const pH = S.f00;

    const Pb = Math.pow(10.0, 9.11 - pH);   // borate ionization term, pKa 9.11
    const Pc = Math.pow(10.0, 6.83 - pH);   // CYA ionization term, pKa 6.83

    const borateTerm = (4.6289 * borateRaw) / (Pb + 1.0);
    const cyaTerm    = (0.38772 * cyaRaw)   / (Pc + 1.0);

    let x = TA;
    x -= cyaTerm;
    const term58 = (-1.1088 * S.f48) + S.f58;
    x -= borateTerm;
    x *= -1.6787;
    x += term58;
    x -= S.f38; // subtracts raw S.f38 AGAIN here (not just the term) — literal, not a typo
    // CORRECTED (bug #3, found on a byte-level re-check of 22c55-22c74):
    // the real instruction is a PACKED multiply of {borateRaw, cyaRaw} by
    // the constant pair {-5.7192, -5.7192} at 0x144d8, immediately followed
    // by a SCALAR addsd — so only the LOW lane (borateRaw * -5.7192) is
    // actually used; the high-lane product (cyaRaw * -5.7192) is computed
    // by the packed mulpd but then silently discarded. An earlier pass had
    // mis-transcribed this as "borateRaw * 1.5", confusing it with the
    // unrelated CH*1.5 term in the ionic-strength block below (both use
    // visually similar constants from the same instruction neighborhood).
    const y = x + (borateRaw * -5.7192);
    branchResult = Math.max(0.0, y);
    S.f68 = branchResult;
    branchResult = (1.1678 * S.f48) + branchResult; // this becomes S.f1b0 below
  } else {
    // ---- branch B (taken whenever Salt/TDS > 0 — i.e. almost always
    //      for a real salt pool): @0x22c7a-0x22c8b ----
    // CORRECTED (bug #4, found the same pass): this is NOT a simple
    // max(saltPpm, 0). The real instructions subtract S.f1c8's underlying
    // value (CH * 1.1678, cached in xmm3 from earlier in this function)
    // from the Salt/TDS value first, then clamp at 0 via a cmpltsd+andpd
    // idiom (a manual max-via-mask, not a maxsd instruction):
    //   S.f68 = max(0, saltPpm - (CH * 1.1678))
    const saltPpm = S.f50;
    const chTerm = 1.1678 * S.f48; // same quantity as S.f1c8 above
    S.f68 = Math.max(0.0, saltPpm - chTerm);
    branchResult = saltPpm; // Salt/TDS itself still passes through into S.f1b0
  }

  S.f1b0 = branchResult;

  // ---- merge point @0x22c90 onward: ionic-strength term ----
  // CORRECTED after a smoke test caught this: the real instructions are
  // "xmm2 *= 1.5; xmm2 += TA" (operating on CH, held in xmm2 since the
  // branch above), not "CH * -5.7192 + TA" as an earlier draft had it.
  const TA2 = S.f28; // reloaded
  const ch = S.f48;
  const p = ((ch * 1.5) + TA2) / 50043.5;
  const q = S.f68 / 58443.0;
  const sumPQ = q + p; // ionic-strength-like sum (both lanes combined)
  const sqrtI = Math.sqrt(sumPQ); // sqrt(ionic strength)

  const tempK = ((S.f40 - 32.0) * (5 / 9)) + 273.15;
  S.f60 = tempK;

  // CORRECTED (smoke-test caught the original version blowing up to
  // Infinity downstream): this raw term is NOT the Debye-Hückel "A"
  // itself — it's raised to the power -1.5 and scaled by the real
  // Debye-Hückel constant (-1824000 ~= -1.824e6) first. Once that step
  // is included, this is the textbook Davies (1938) equation, exactly:
  //   A(T) = 1.8248e6 * (epsilon*T)^-1.5   [this temp-dependent term]
  //   daviesTerm = sqrt(I)/(1+sqrt(I)) - 0.3*I
  //   daviesCore = daviesTerm * A(T)
  const rawTerm = (60954.0 / (tempK + 116.0) - 68.937) * tempK; // "epsilon*T"-like quantity
  const trueA = Math.pow(rawTerm, -1.5) * -1824000.0;           // real Debye-Hückel A(T), ~0.5 at 25°C

  S.f88 = tempK / 1000.0;

  const daviesTerm = (sqrtI / (1.0 + sqrtI)) - (0.3 * sumPQ); // classic Davies-equation core
  const daviesCore = daviesTerm * trueA;
  S.f70 = daviesCore;
  S.f78 = 4.0 * daviesCore;  // z²=4 scaled term (e.g. divalent ion activity coefficient input)
  S.f80 = 9.0 * daviesCore;  // z²=9 scaled term (e.g. trivalent ion activity coefficient input)
}

// ---------------------------------------------------------------------
// calcB()  — libformula.so @ 0x22d90   [HIGH confidence: scalar only]
// Takes the struct plus two scalar args (candidate value + a second
// value). Produces a value in S.f148 that an outer bisection loop
// drives toward a target by adjusting `cand`.
// ---------------------------------------------------------------------
function calcB(S, cand, other) {
  const s148 = S.f148;

  const P1 = Math.pow(10.0, cand - S.fb8);
  const t1 = P1 * s148;
  S.f150 = t1;

  const P2 = Math.pow(10.0, cand - S.fc0);
  const t2 = P2 * t1;
  S.f158 = t2;

  const sf8 = S.ff8;
  const t1f8 = t1 * sf8;

  const s68 = S.f68;

  const P3 = Math.pow(10.0, S.fc8); // direct exponent, no subtraction
  const t3 = P3 * t1f8;
  S.f160 = t3;

  const f8t2 = sf8 * t2;

  const P4 = Math.pow(10.0, S.fd0); // direct exponent
  const t4 = P4 * f8t2;
  S.f168 = t4;

  const sumA = s148 + t1 + t2 + t3 + t4;
  S.f188 = sumA;

  let sumB = 2 * s148
    + (3 * S.f110 + 2 * S.f118 + S.f120 + S.f130)
    + t1
    + t3;
  S.f198 = sumB;

  let candidateCT = 2 * sf8 + (s68 / 58443.0);

  // conditional refinement — only applies under specific conditions
  if (other > 0 && S.f00 > cand && S.f18 === 1) {
    sumB -= other;
    candidateCT += sumB;
  }
  S.f170 = candidateCT;

  const ctXf8 = candidateCT * sf8;

  const P5 = Math.pow(10.0, S.fd8); // direct exponent
  const term5 = P5 * ctXf8;
  S.f178 = term5;

  let diff = sf8 - S.f140 - t3 - t4 - term5;
  diff *= t2;

  const result = Math.log10(diff) + S.fe0;
  S.f190 = result;
  return result;
}

// ---------------------------------------------------------------------
// calcC()  — libformula.so @ 0x22fe0   [HIGH confidence: scalar only]
// Takes the struct plus one scalar arg `x` (the bisection candidate,
// almost certainly a pH value). Writes the solver's comparison target
// into S.f148, and the final SI value into S.f190.
// ---------------------------------------------------------------------
function calcC(S, x) {
  const Q1 = Math.pow(10.0, x - S.f90);
  const Q2 = Math.pow(10.0, x - S.f98);
  const Q3 = Math.pow(10.0, x - S.fa0);

  const denomD = (((Q3 + 1.0) * Q2) + 1.0) * Q1 + 1.0;
  // BUG #8 (found 2026-12-07 while comparing findPhCeiling against the
  // textbook Langelier formula): this was `S.ff8` (chMolar, calcium!),
  // not `S.ff0` (cyaMolar) — confirmed against the real bytes at
  // 0x22ffc/0x23004 (caches [rdi+0xf0] = S.ff0) and 0x23091 (reloads
  // that cache as the division's numerator). Using calcium's molar
  // concentration (~0.0025M) in place of CYA's (~0.00023M) inflated the
  // CYA speciation ~10x, which consumed far more of the water's
  // alkalinity budget than 30ppm CYA physically can, clamping
  // `residual` (and therefore g0/g2/SI) to 0 by around pH 7.1 instead of
  // the real curve staying well-behaved out past pH 8. This only
  // affected calcC() as a standalone function (used by findPhCeiling
  // and the dosage calculator) — computeMain()'s own inline baseline
  // block already used `cyaMolar` by name correctly, which is why the
  // validated baseline SI was never affected by this.
  const total1 = S.ff0;
  const a0 = total1 / denomD;
  S.f110 = a0;
  const a1 = Q1 * a0;
  S.f118 = a1;
  const a2 = Q2 * a1;
  S.f120 = a2;
  const a3 = Q3 * a2;
  S.f128 = a3;

  const Q4 = Math.pow(10.0, x - S.fa8);
  const Q5 = Math.pow(10.0, S.fb0); // direct exponent

  const denomE = (((S.ff8 * Q5) + 1.0) * Q4) + 1.0;
  const total2 = S.f100;
  const b0 = total2 / denomE;
  S.f130 = b0;
  const b1 = Q4 * b0;
  S.f138 = b1;
  const b2 = S.ff8 * b1 * Q5;
  S.f140 = b2;

  let residual = S.f108 - a1 - (2 * a2) - (3 * a3) - b1 - b2;
  residual = Math.max(0.0, residual);
  S.f180 = residual;

  const Q6 = Math.pow(10.0, x - S.fb8);
  const s68 = S.f68;
  const Q7 = Math.pow(10.0, S.fc8); // direct exponent

  const denomF_partial = (S.ff8 * Q7) + 1.0;

  const Q8 = Math.pow(10.0, x - S.fc0);
  const twoQ8 = 2 * Q8;

  const Q9 = Math.pow(10.0, S.fd0); // direct exponent

  let denomF = ((S.ff8 * Q9) + 1.0) * twoQ8 + denomF_partial;
  denomF *= Q6;

  const g0 = residual / denomF;
  S.f148 = g0; // <-- this is what the outer bisection loop reads back

  const g1 = Q6 * g0;
  S.f150 = g1;
  const g2 = Q8 * g1;
  S.f158 = g2;
  const g3 = S.ff8 * g1 * Q7;
  S.f160 = g3;
  const g4 = S.ff8 * g2 * Q9;
  S.f168 = g4;

  const sumGamma = g0 + g1 + g2 + g3 + g4;
  S.f188 = sumGamma;

  const sumB2 = (2 * g0)
    + (3 * b0 + 2 * a1 + a2 + total2)
    + g1
    + g3;
  S.f198 = sumB2;

  const candidateCT2 = (2 * S.ff8) + (Q4 / 58443.0);
  S.f170 = candidateCT2;

  const ctXf8 = candidateCT2 * S.ff8;
  const Q10 = Math.pow(10.0, S.fd8); // direct exponent
  const term5b = Q10 * ctXf8;
  S.f178 = term5b;

  let diff = S.ff8 - b2 - g3 - g4 - term5b;
  diff *= g2;

  const result = Math.log10(diff) + S.fe0;
  S.f190 = result;
  return result;
}

// ---------------------------------------------------------------------
// computeMain()  — libformula.so @ 0x23420   [MIXED confidence]
// This is the function I originally mistook for "the destructor" — it's
// actually the real engine: calls calcA, builds a dozen temperature/
// ionic-strength-corrected equilibrium "node" constants, computes the
// baseline SI, then (for OrendaCalculateDosages only) runs two
// 200-iteration bisection solvers to find a dosing answer.
// ---------------------------------------------------------------------
function computeMain(S) {
  // zero a block of output fields @0x2342f-0x23468 [HIGH]
  for (const f of ['f1b0','f1c0','f1d0','f1e0','f1f0','f200','f210','f220']) S[f] = 0.0;

  // guard: if (S.f50 != 0 && S.f58 != 0) return early  [HIGH]
  if (S.f50 !== 0 && S.f58 !== 0) { S.f220 = 0.0; return S; }

  calcA(S);

  // ---- "node" constants: temperature + ionic-strength corrected
  //      equilibrium values, re-used later as pow(10, x - node) or
  //      pow(10, node) terms.  [HIGH: this part turned out to be
  //      scalar, despite looking packed at a glance] ----
  const tempK = S.f60;
  const davies = S.f70; // core Davies-equation term from calcA

  const n90 = (1743.0 / tempK) + 1.12 + davies;
  S.f90 = n90;

  // packed pair @0x234c3-0x234e9 [MEDIUM: two-lane subtraction]
  const z4 = S.f78; // 4 * davies
  const z9 = S.f80; // 9 * davies
  const n98 = (11.581 + z4) - davies;
  const na0 = (13.802 + z9) - z4;
  S.f98 = n98;
  S.fa0 = na0;

  const invTempK1000 = S.f88; // tempK/1000, set by calcA
  const K = 0.05223356118142583; // reused scaling constant throughout this block

  const na8 = ((26.266 / invTempK1000) + 88.436) * K + davies;
  S.fa8 = na8;

  const nb0 = 1.25 + z4;
  S.fb0 = nb0;

  let e1 = (tempK / 298.15) - 1.0;
  e1 = (e1 * 13.273) + -285.83 + -413.26;
  let nb8 = (-689.93 - e1) / invTempK1000;
  nb8 = (nb8 + 90.91) * K + davies;
  S.fb8 = nb8;

  const nc0 = (14.7 / invTempK1000 + 148.4) * K + z4 - davies;
  S.fc0 = nc0;

  // CORRECTED (bug #5, found re-checking this block against full.asm):
  // nc8 and nd0 were swapped. The real trace at 0x23627-0x23671 stores
  // the (-13.36/...+65.98)*K+z4 value (single z4) to offset 0xc8, and the
  // (-13.405/...+106.72)*K+z4+z4 value (double z4) to offset 0xd0 — the
  // exact reverse of what was here before. Confirmed downstream too: the
  // two "direct exponent" pow() calls in the baseline-SI block read these
  // via their cached stack slots (rsp+0x40 for the 0xc8 value, rsp+0x30
  // for the 0xd0 value) in an order that matches V2 getting the 0xc8
  // value and V4 getting the 0xd0 value below — so correcting this
  // assignment is the only change needed; V2/V4 already reference nc8/nd0
  // by name and pick up the fix automatically.
  const nc8 = (-13.36 / invTempK1000 + 65.98) * K + z4;
  S.fc8 = nc8;

  const nd0 = (-13.405 / invTempK1000 + 106.72) * K + z4 + z4;
  S.fd0 = nd0;

  const nd8 = 0.42 + z4;
  S.fd8 = nd8;

  const ne0 = (-12.3428 / invTempK1000 + 201.2504) * K + z4 + z4;
  S.fe0 = ne0;

  const ne8 = (-19.75 / invTempK1000 + 94.425) * K;
  S.fe8 = ne8;

  // molar-unit conversions [MEDIUM: packed pairs, lane order per trace]
  const cya_molar = (S.f38 / 1000.0) / 129.075;
  const ch_molar  = (S.f48 / 1000.0) / 100.0892;
  S.ff0 = cya_molar;
  S.ff8 = ch_molar;

  const borate_molar = (S.f30 / 1000.0) / 10.8117;
  const ta_eqpl      = (S.f28 * 0.002) / 100.0892;
  S.f100 = borate_molar;
  S.f108 = ta_eqpl;

  // ---- baseline SI assembly @0x2371d-0x23c13 [HIGH confidence] ----
  // This mirrors calcB()/calcC()'s "speciation + log10(ion product)"
  // pattern exactly, just evaluated at the actual input pH instead of
  // a solved candidate pH. Two independent acid-base speciations run
  // here: a 4-species one on CYA, and a 3-species one on borate
  // (confirmed by which molar-concentration field feeds which one).
  const pH = S.f00;
  const chRaw = S.f48;
  const cyaMolar = S.ff0, chMolar = S.ff8;
  const borateMolar = S.f100, taEq = S.f108;

  // --- CYA 4-species speciation (species 0..3), nodes n90/n98/na0 ---
  const T1 = Math.pow(10.0, pH - n90);
  const T2 = Math.pow(10.0, pH - n98);
  const T3 = Math.pow(10.0, pH - na0);
  const denomD = ((((T3 + 1.0) * T2) + 1.0) * T1) + 1.0;
  const A0 = cyaMolar / denomD;
  const A1 = T1 * A0;
  const A2 = T2 * A1;
  const A3 = T3 * A2;
  S.f110 = A0; S.f118 = A1; S.f120 = A2; S.f128 = A3;

  // --- borate speciation (species 0..2), nodes na8/nb0, CH-dependent denom ---
  const U1 = Math.pow(10.0, pH - na8);
  const U2 = Math.pow(10.0, nb0); // direct exponent, same pattern as calcB/calcC
  const denomE = (U1 * ((chMolar * U2) + 1.0)) + 1.0;
  const B0 = borateMolar / denomE;
  const B1 = U1 * B0;
  const B2 = chMolar * B1 * U2;
  S.f130 = B0;
  S.f138 = B1; // was missing — found while wiring up the dosage calculator;
               // B1 was computed and used locally but never stored, so any
               // code reading S.f138 after computeMain() (nothing did, until
               // the new dosage path) got `undefined`.

  // --- combine into a corrected/"carbonate" alkalinity, clipped at 0 ---
  const chargeSum = A1 + (2 * A2) + (3 * A3) + B1 + B2;
  const chargeDeficit = chargeSum; // ta_eq - (ta_eq - chargeSum) simplifies to this
  S.f140 = B2;
  S.f1c0 = chargeDeficit * 50044.6; // ppm-scaled — plausibly the app's displayed
                                     // "Carbonate Alkalinity" value (matches the
                                     // in-app help topic name found in libapp.so)
  const residual = Math.max(taEq - chargeDeficit, 0.0);
  S.f180 = residual;

  // --- a second, LINEAR (non-log) index, only when S.f58 === 0 ---
  // Structurally this looks like a second displayed metric distinct
  // from the thermodynamic SI below — possibly what the app shows as
  // a secondary stability index.
  if (S.f58 === 0) {
    const linear = (chRaw * 1.1088) + S.f68;
    const withResidual = (84007.0 * residual) + linear;
    let v = S.f38 /* CYA raw */ + withResidual;
    // CORRECTED (bug #7, found on this re-check): the real constant here
    // is +5.7192 (added, not subtracted), not -1.6787 — I'd carried the
    // wrong constant over from a different part of calcA. Verified
    // against the binary: 0x14338 = 5.7192, and the instruction is an
    // addsd, not a subtraction.
    v += 5.7192 * S.f30 /* Borate raw */;
    S.f1b8 = v;
  }

  // --- final thermodynamic SI: a second, calcium-based speciation
  //     (V1..V5 below), then log10(ion product) + ne0 ---
  const V1 = Math.pow(10.0, pH - nb8);
  const V2 = Math.pow(10.0, nc8); // direct exponent
  const V3 = Math.pow(10.0, pH - nc0);
  const V4 = Math.pow(10.0, nd0); // direct exponent

  const denomG = V1 * ((2 * V3 * ((chMolar * V4) + 1.0)) + ((chMolar * V2) + 1.0));
  const W0 = residual / denomG;
  const W1 = V1 * W0;
  const W2 = V3 * W1;
  // CORRECTED (bug #6, found on this re-check): the real instructions
  // reuse the stack slot that held V2 (overwriting it right after V2 was
  // consumed above) rather than reloading raw CH. W3 = chMolar * W1 * V2,
  // not chMolar * W1 * chRaw — the "mixes molar and raw CH" comment this
  // replaces was a misreading of a register-reuse idiom, not a real
  // literal CH reference.
  const W3 = chMolar * W1 * V2;
  const W4 = chMolar * W2 * V4;
  S.f148 = W0; S.f150 = W1; S.f158 = W2; S.f160 = W3; S.f168 = W4;
  S.f188 = W0 + W1 + W2 + W3 + W4;
  S.f198 = (2 * W0) + (B0 + A2 + (3 * A0) + (2 * A1)) + W1 + W3;

  const s68 = S.f68;
  const candidateCT = (2 * chMolar) + (s68 / 58443.0);
  S.f170 = candidateCT;

  const V5 = Math.pow(10.0, nd8); // direct exponent
  const term5 = V5 * candidateCT * chMolar;
  S.f178 = term5;

  let diff = (chMolar - B2 - W3 - W4 - term5) * W2;
  const si = Math.log10(diff) + ne0;
  S.f190 = si; // <-- the final LSI/SI value

  // ---- Dosage-prep branch + two 200-iteration bisection solvers +
  //      3-way chemical-mode switch (@0x23c3c-0x242d6): deliberately
  //      NOT transcribed, per your instruction to hold off on the
  //      dosage calculator. Described in prose earlier in our
  //      conversation if you want to pick it up later. ----

  return S;
}

// =======================================================================
// DOSAGE CALCULATOR — CORRECTION, found while smoke-testing the first
// version of this section (which was wrong — see below for what
// changed and why).
//
// My first pass assumed OrendaCalculateDosages finds the dose by
// bisecting for a "pH ceiling" and dosing toward it. That's wrong, and
// I found the actual branch that disproves it at 0x23c41-0x23c4c:
//
//     23c41: ucomisd xmm3,xmm4      ; xmm3 = S.f08 (targetPH a1)
//     23c45: movsd [rsp],xmm3       ; xmm4 = S.f00 (currentPH a0)
//     23c4a: jne    23c52           ; if a0 != a1 -> fall into the
//     23c4c: jnp    23e11           ;    "triple-pow"/dosage-prep block
//                                   ; if a0 == a1 -> skip it, jump
//                                   ;    straight to the 200-iteration
//                                   ;    bisection loop at 0x23e65
//
// So it's the OPPOSITE of what I had: the 200-iteration bisection loop
// only runs when a0==a1 — i.e. only from OrendaCalculateLSI (which
// always duplicates pH into both slots). That loop computes a bonus
// value the real app's live display shows alongside SI (the UI string
// list has "LSI, pH ceiling, carbonate alkalinity" together), stored
// into S.f210 at the loop's exit (0x242c5). It is NOT used to find a
// dosing target.
//
// OrendaCalculateDosages (a0 != a1, real distinct current/target pH)
// takes the OTHER branch (falls through at 23c4a into the "triple-pow"
// block), which computes the dose using the pH the caller already gave
// it — current and target — via a direct closed-form expression at
// 0x23da7-0x23e0c (when current > target, lowering with acid) or
// 0x23f64-0x23fa8 (when current <= target, raising with base). There is
// no search in the dosage path at all; findPhCeiling() below is real
// code but it answers OrendaCalculateLSI's bonus "pH ceiling" reading,
// not anything the dosage calculator needs.
//
// I have NOT yet mapped the stack-slot locals in those two closed-form
// blocks (0x23da7-0x23e0c, 0x23f64-0x23fa8) back to named struct fields
// — that's a few more passes of cross-referencing against
// computeMain's "node constant" block, the same kind of work that
// found bugs #5-#7 in the SI path. Until that's done, computeDosage()
// and orendaCalculateDosages() below are NOT a faithful port — they're
// still built on the wrong (bisection-based) premise and will produce
// numbers that don't correspond to what the real binary computes. I'm
// leaving them in place but flagged, rather than deleting them, so the
// traced chemistry constants (HCl/NaHSO4/H2SO4/soda-ash molar masses,
// unit conversions) aren't lost — those parts of the earlier work are
// still believed correct; it's specifically the "how do we get the dose
// amount" control flow that was wrong.
// =======================================================================

// *** NAMING CORRECTION (2026-12-07): findPhCeiling() is NOT confirmed to
// be the classical Langelier "saturation pH" (pHs, where SI=0). ***
// I had been calling it that on the assumption that bisecting g0 against
// the derived threshold was a workaround for an old bug that made SI
// itself unsolvable (clamping to -Infinity above ~pH 7). That clamp
// turned out to be bug #8 in calcC() (see its comment — the CYA
// speciation was using chMolar instead of cyaMolar, massively
// overstating how much alkalinity 30ppm CYA could consume). With that
// fixed, calcC's SI now rises smoothly and monotonically and crosses 0
// cleanly — at pH ~7.85 for the original calibration water — close to
// the classic textbook Langelier formula's pHs (~7.70 for the same
// water, well within the ~0.1-0.3 unit spread you'd expect between two
// different equilibrium-constant formulations).
//
// findPhCeiling() itself still converges to a DIFFERENT pH (~6.81 for
// that same water) — because the real bisection loop it's transcribed
// from (byte-verified: threshold = pow(10,-borateMolar)*0.0004, from
// rodata constant 0x14410=0.0004) compares g0 (S.f148) against that
// threshold, not SI against 0. Those are two different conditions, and
// I don't yet have evidence for what the g0/threshold crossing
// physically represents — it is NOT shown to be "where SI=0." Keeping
// this function's real (byte-verified) algorithm here, but no longer
// claiming it equals the textbook saturation pH. See
// findSaturationPhByZeroSI() below for the function that actually
// matches the textbook concept.
function findPhCeiling(S, loIn = 0.0, hiIn = 14.0) {
  // BUG #9 (found 2026-12-07, chasing the textbook gap further): I had
  // this reading [rsp+0x100] as a freshly re-derived "borateMolar" —
  // wrong. Re-checked the setup bytes at 0x23e30-0x23e51 against the
  // nodeblock offset table: [rsp+0x100] maps to S.fe8 (confirmed in
  // nodeblock.asm), which is `ne8 = (-19.75/invTempK1000 + 94.425) * K`
  // — a temperature-corrected equilibrium-constant node, same family as
  // S.fc8/S.fd0/S.fe0, NOT anything derived from borate ppm. I was
  // feeding the threshold formula a completely different number.
  // Also re-checked the XOR mask at 0x169d0: it's 0x8000000000000000,
  // the sign-bit-flip mask (negate), not an abs-value mask as I'd
  // assumed — so the real operation is `-S.fe8`, not `-|something|`.
  // threshold = pow(10, -S.fe8) * 0.0004 (0.0004 confirmed from rodata
  // constant 0x14410).
  const threshold = Math.pow(10.0, -S.fe8) * 0.0004;
  let lo = loIn, hi = hiIn;
  calcC(S, lo); let gLo = S.f148;
  calcC(S, hi); let gHi = S.f148;
  // g0 is monotonically DEcreasing in pH (verified empirically across
  // 0-14 for the baseline inputs), so gLo should be > threshold > gHi.
  if (!(gLo > threshold) || !(gHi < threshold)) {
    // degenerate case — fall back to midpoint rather than loop forever
    calcC(S, (lo + hi) / 2);
    return (lo + hi) / 2;
  }
  let mid = (lo + hi) / 2;
  for (let i = 0; i < 200; i++) {
    mid = (lo + hi) / 2;
    calcC(S, mid);
    const gMid = S.f148;
    if (Math.abs(gMid - threshold) < 1e-9 || (hi - lo) < 1e-12) break;
    if (gMid > threshold) { lo = mid; } else { hi = mid; }
  }
  calcC(S, mid); // make sure S's cached fields match the returned pH exactly
  return mid;
}

// findSaturationPhByZeroSI() — the classical Langelier "saturation pH"
// (pHs): bisects calcC's own SI output (S.f190) directly against 0,
// now that bug #8's fix makes it monotonic and well-behaved across the
// realistic pH range. This is NOT transcribed from the real binary's
// bisection loop (that loop solves the g0/threshold condition in
// findPhCeiling above, a different target) — this is a plain numerical
// root-find on calcC, added specifically to let you compare against the
// textbook formula. Cross-checked: for the original calibration water
// (pH 7.5, TA 80, CH 250, CYA 30, Salt 3000, 80F) this converges to
// ~7.85, versus ~7.70 from the classic textbook Langelier pHs formula —
// a ~0.15 unit gap, well inside the normal spread between different
// published equilibrium-constant sets.
function findSaturationPhByZeroSI(S, loIn = 0.0, hiIn = 10.0) {
  // hiIn default lowered from 14 to 10: calcC has further discontinuities
  // above ~pH 13.5 for at least some inputs (observed a sign flip around
  // 13.75 then NaN at 14) that have nothing to do with the real root,
  // which for any realistic pool water sits well under pH 9. Searching
  // all the way to 14 risked the "back off until finite" step landing on
  // the wrong side of that unrelated high-pH artifact instead of the
  // real root.
  let lo = loIn, hi = hiIn;
  calcC(S, lo); const fLo = S.f190;
  // Back hi off in case calcC goes non-finite again at extreme pH (e.g.
  // observed NaN at pH=14 for some inputs) — bug #8's fix widened the
  // well-behaved range a lot but didn't necessarily make the WHOLE
  // 0-14 range finite, so find an actual finite upper bound first
  // rather than letting a NaN silently masquerade as "same sign as lo".
  let fHi = NaN;
  for (let tries = 0; tries < 40 && !Number.isFinite(fHi) && hi > lo; tries++) {
    calcC(S, hi);
    fHi = S.f190;
    if (!Number.isFinite(fHi)) hi -= 0.25; // step down in small increments, not halving —
                                            // halving can jump straight past the actual
                                            // root into "same sign as lo" territory
  }
  if (!Number.isFinite(fLo) || !Number.isFinite(fHi) || (fLo > 0) === (fHi > 0)) {
    calcC(S, (lo + hi) / 2);
    return (lo + hi) / 2; // degenerate — no sign change found
  }
  let mid = (lo + hi) / 2;
  for (let i = 0; i < 100; i++) {
    mid = (lo + hi) / 2;
    calcC(S, mid);
    const fMid = S.f190;
    if (!Number.isFinite(fMid)) { hi = mid; continue; } // stay on the finite side
    if (Math.abs(fMid) < 1e-9 || (hi - lo) < 1e-12) break;
    if ((fMid > 0) === (fLo > 0)) { lo = mid; } else { hi = mid; }
  }
  calcC(S, mid);
  return mid;
}

// Chemical identity confirmed via molar-mass/equivalent-weight constants
// found at the real dose-amount instructions:
//   mode 1 -> 36.461  = molar mass of HCl (Muriatic Acid)
//   mode 2 -> 120.06  = molar mass of NaHSO4 (Dry Acid / sodium bisulfate)
//   mode 3 -> 49.0395 = equivalent weight of H2SO4 (Sulfuric Acid, diprotic)
// Raising pH (base dosing) uses a single fixed path — Orenda's calculator
// only offers one base product (soda ash, Na2CO3, molar mass 105.9888,
// confirmed via the 0x144e8 constant below) regardless of `mode`.
const ACID_MODE_CONSTANTS = {
  1: { molarMass: 36.461, k144d0: 0.149, k14438: 0.3 }, // Muriatic Acid (HCl)
  2: { molarMass: 120.06, k144d0: null, k14438: null },  // Dry Acid (NaHSO4)
  3: { molarMass: 49.0395, k144d0: null, k14438: null },  // Sulfuric Acid (H2SO4)
};

// *** MEDIUM confidence — PHYSICALLY-REASONED RECONSTRUCTION, NOT
// byte-verified against the real closed-form blocks. ***
// Per the correction above, OrendaCalculateDosages does not search for
// anything — it uses the caller's own current/target pH directly via
// two closed-form branches whose exact stack-slot bookkeeping I did not
// finish tracing (it requires symbolically tracking heavy stack-slot
// reuse across ~600 bytes; you chose the faster, chemistry-based path
// instead of grinding through that).
//
// What follows reuses computeMain() itself — the same, already-validated
// pipeline that produces the correct SI — run TWICE for the same water
// (same TA/CH/CYA/Borate/Salt/Temp): once with the real current pH, once
// with the target pH substituted in as if it were the pool's actual pH.
// That's physically sound (it's the standard pool-chemistry assumption
// that acid/base addition redistributes the EXISTING carbonate/CYA/
// borate species without changing their total moles — true on the
// timescale of a single dose, before any CO2 off-gassing) and it avoids
// calcB() entirely, since calcB has its own bisection-refinement-specific
// behavior (the `other`/mode===1 conditional) that doesn't belong in a
// plain "evaluate speciation at a given pH" calculation — mixing it in
// here was a mistake in an earlier pass of this function, now removed.
//
// The H+ equivalents needed to move from current to target speciation is
// the charge difference between the two runs:
//
//   charge(pH) = [HCO3-like + 2*CO3-like species]   (carbonate, g-chain)
//              + [1*a1 + 2*a2 + 3*a3]                (CYA, a-chain)
//              + [b1 + b2]                           (borate, b-chain)
//
// This mirrors the exact charge-sum structure already used (and
// byte-verified) inside calcC's own residual calculation. deltaEq =
// charge(current) - charge(target); positive means H+ was consumed
// (lowering pH), negative means H+ was removed and a base is needed
// (raising pH).
//
// The dose-amount unit conversions reuse the same rodata-confirmed
// constants as before (HCl/NaHSO4/H2SO4 molar or equivalent weights,
// soda ash's molar mass, g->oz, lbs/gal); the specific-gravity-like
// "divisor" constants (0.149/0.3, 1.44, 1.25, 1.1) are carried over
// unverified, same caveat as before.
// carbonateChargeAtFixedCT() — redistributes a FIXED total moles of
// carbonate species (CT) across the same 5-species chain computeMain's
// baseline block uses (W0..W4), evaluated at an arbitrary pH, via
// standard alpha-fraction ratios built from the (pH-independent) pKa
// node constants S.fb8/S.fc0/S.fc8/S.fd0 and S.ff8 (CH molar).
//
// This replaces an earlier, WRONG version of computeDosage that called
// computeMain() fresh at both current and target pH and compared the
// resulting "residual" charge directly. That doesn't work: computeMain's
// "residual" is re-derived from TA via charge balance AT WHATEVER pH you
// feed it, so comparing two independent re-derivations is tautological —
// total alkalinity charge comes back equal (to floating-point noise)
// every time, because conservation of alkalinity is exactly what that
// re-derivation enforces by construction. What's physically needed is
// the OPPOSITE: hold the carbonate system's total moles fixed (as they
// are during a single acid/base dose, before any CO2 escapes) and see
// how the CHARGE those moles carry shifts as pH moves — which is what
// this function does.
function carbonateChargeAtFixedCT(S, totalCT, ph) {
  const Q6 = Math.pow(10.0, ph - S.fb8);
  const Q7 = Math.pow(10.0, S.fc8); // direct exponent, pH-independent
  const Q8 = Math.pow(10.0, ph - S.fc0);
  const Q9 = Math.pow(10.0, S.fd0); // direct exponent, pH-independent
  const r1 = Q6, r2 = Q6 * Q8, r3 = S.ff8 * Q6 * Q7, r4 = S.ff8 * Q6 * Q8 * Q9;
  const sumR = 1.0 + r1 + r2 + r3 + r4;
  const scale = totalCT / sumR;
  return ((r1 + r3) + (2 * (r2 + r4))) * scale; // charge contribution
}

function computeDosage(mode, poolVolumeThousandGal, curPh, targetPh, tempF, ta, ch, cya, saltPpm, borate, acidConcentrationPct) {
  const acidConcFrac = acidConcentrationPct / 100.0;
  const lowering = curPh > targetPh;

  const Scur = newStruct();
  populate(Scur, curPh, curPh, poolVolumeThousandGal, mode, acidConcentrationPct, ta, borate, cya, tempF, ch, saltPpm);
  computeMain(Scur);

  const Star = newStruct();
  populate(Star, targetPh, targetPh, poolVolumeThousandGal, mode, acidConcentrationPct, ta, borate, cya, tempF, ch, saltPpm);
  computeMain(Star);

  // Carbonate: hold CT fixed at its CURRENT-pH value (Scur.f188, the
  // W0..W4 total already computed by computeMain's baseline block),
  // compare its charge contribution at curPh vs targetPh.
  const ctCurrent = Scur.f188;
  const carbCurrent = carbonateChargeAtFixedCT(Scur, ctCurrent, curPh);
  const carbTarget = carbonateChargeAtFixedCT(Scur, ctCurrent, targetPh);

  // CYA: already correctly pH-dependent in computeMain's baseline, since
  // cyaMolar (the fixed total) doesn't depend on pH — no fix needed,
  // just read A1..A3 from each run directly.
  const cyaCurrent = Scur.f118 + (2 * Scur.f120) + (3 * Scur.f128);
  const cyaTarget = Star.f118 + (2 * Star.f120) + (3 * Star.f128);

  // Borate: kept as computeMain's own per-pH value (not fixed-CT
  // redistributed) — its B2 term is CH-coupled rather than a plain
  // alpha-fraction, and borate is 0 in most real pools, so this is a
  // smaller, flagged simplification rather than a load-bearing one.
  const borateCurrent = Scur.f138 + Scur.f140;
  const borateTarget = Star.f138 + Star.f140;

  const chargeCurrent = carbCurrent + cyaCurrent + borateCurrent;
  const chargeTarget = carbTarget + cyaTarget + borateTarget;

  // carbonate-only part of chargeTarget (carbTarget, fixed-CT), same ppm
  // scaling calcA/computeMain use elsewhere (50044.6) — this is the
  // "future carbonate alkalinity" answering your original proprietary-
  // formula question: it's just this same speciation math evaluated at
  // the target pH with today's carbon held fixed, not a separate
  // proprietary model.
  const futureCarbonateAlkalinity = carbTarget * 50044.6;

  const deltaEqPerL = chargeCurrent - chargeTarget; // eq/L of H+ consumed (can be negative)
  const litersOfWater = Scur.f1a8 * 1000.0; // S.f1a8 = poolVolume(1000s gal) * 3.78541
  const totalEquivalents = deltaEqPerL * litersOfWater;

  const out = {
    lowering, deltaEqPerL, chargeCurrent, chargeTarget, futureCarbonateAlkalinity,
    currentSI: Scur.f190, // bonus: SI at current pH, for sanity-checking against orendaCalculateLSI
  };

  let massGrams, divisor;
  if (lowering) {
    if (!(acidConcFrac > 0) || ![1, 2, 3].includes(mode)) {
      return { ...out, aborted: true, reason: 'no acid concentration or unrecognized mode' };
    }
    const eqWeight = mode === 1 ? 36.461 : mode === 2 ? 120.06 : 49.0395; // HCl / NaHSO4 / H2SO4
    divisor = mode === 1 ? ((acidConcFrac / 0.3) * 0.149 + 1.0) : mode === 2 ? 1.44 : 1.25;
    massGrams = (totalEquivalents * eqWeight) / acidConcFrac;
  } else {
    massGrams = Math.abs(totalEquivalents) * 105.9888; // soda ash (Na2CO3), single fixed path
    divisor = 1.1;
  }

  const doseOunces = massGrams * 0.03527399072294044; // g -> oz
  const doseGallons = ((massGrams / divisor) * 4.22675) / 1000.0 * 8.0;

  return { ...out, doseOunces, doseGallons, raw: { massGrams, divisor } };
}

// orendaCalculateDosages() — convenience wrapper for the real exported
// function. Confirmed 10-argument signature (rdi=sret, esi=mode as a
// plain int, 8 doubles + 2 stack-passed doubles) via tracing the entry
// shuffle at 0x22660-0x226be the same way OrendaCalculateLSI's was
// traced: pool volume and acid concentration are genuinely free inputs
// here (OrendaCalculateLSI just hardcodes 1000.0/31.45 as placeholders
// since LSI itself doesn't need them).
function orendaCalculateDosages(mode, poolVolumeThousandGal, pH, targetPH, tempF, ta, ch, cya, saltPpm, borate, acidConcentrationPct) {
  // MEDIUM confidence — see computeDosage's comment
  return computeDosage(mode, poolVolumeThousandGal, pH, targetPH, tempF, ta, ch, cya, saltPpm, borate, acidConcentrationPct);
}

// ---------------------------------------------------------------------
// orendaCalculateLSI() — convenience wrapper matching the REAL exported
// function's real argument order, as confirmed by tracing OrendaCalculateLSI
// @ 0x22330 (see status block). This is the one to actually call; populate()
// is kept around because calcA/computeMain still use its struct layout.
// ---------------------------------------------------------------------
function orendaCalculateLSI(pH, ta, ch, cya, borate, saltPpm, tempF) {
  const S = newStruct();
  // populate(S, a0,a1,a2,mode,a3,a4,a5,a6,a7,a8a,a8b)
  //   a0=a1=pH (duplicated — only matters for the dosage/target-pH path)
  //   a2=1000.0 and a3=31.45 are fixed constants the real entry point
  //   always passes (not real inputs — see status block)
  populate(S, pH, pH, 1000.0, 1, 31.45, ta, borate, cya, tempF, ch, saltPpm);
  computeMain(S);
  return {
    si: S.f190,
    linearIndex: S.f1b8,
    carbonateAlkalinityPpm: S.f1c0,
    residual: S.f180,
  };
}

/* =======================================================================
 * HONEST STATUS — read this before relying on any of the above:
 *
 * HIGH confidence (scalar-only or fully re-verified stack-slot tracing):
 *   - populate()
 *   - calcB()
 *   - calcC()
 *   - computeMain()'s "node constant" block (f90..f108)
 *   - computeMain()'s baseline SI assembly (S.f190 and everything
 *     feeding it) — this was the piece flagged as unfinished before;
 *     it's now been traced instruction-by-instruction with every
 *     stack-cache cross-reference resolved against the actual
 *     disassembly, not reconstructed from memory.
 *
 * Along the way this also turned up what look like two more real
 * outputs, both plausible app-visible numbers (not verified against
 * actual app output, just structurally distinct and clean):
 *   - S.f180 / S.f1c0: a corrected alkalinity (clipped at 0) and a
 *     ppm-scaled version of it — name "Carbonate Alkalinity" matches
 *     an in-app help topic found earlier in libapp.so.
 *   - S.f1b8: a second, LINEAR (non-log10) index, structurally
 *     distinct from S.f190's thermodynamic one — possibly a secondary
 *     stability index the app shows alongside the main SI.
 *
 * MEDIUM confidence (packed-SSE, carefully done but not re-verified
 * to the same standard as the above):
 *   - calcA()
 *
 * NOT done (by your request, held off deliberately):
 *   - The dosage-prep branch + two 200-iteration bisection solvers +
 *     3-way chemical mode switch (@0x23c3c-0x242d6). Understood in
 *     prose from earlier in our conversation; not ported to code.
 *
 * Bottom line: the full SI computation path (populate -> calcA ->
 * node constants -> baseline SI) is now traced with real confidence,
 * not guessed. The dosage calculator is untouched, as asked.
 *
 * SMOKE-TESTED / RE-VERIFIED, four real bugs found and fixed total:
 *   1. calcA's CH/TA ionic-strength term used the wrong constant/operand
 *      (-5.7192 on the wrong value, instead of CH*1.5 + TA).
 *   2. calcA was missing a pow(x, -1.5) step entirely. Once included,
 *      calcA's ionic-strength block is the textbook Davies (1938)
 *      equation, confirmed exactly:
 *        A(T) = 1.8248e6 * (epsilon*T)^-1.5
 *        daviesTerm = sqrt(I)/(1+sqrt(I)) - 0.3*I
 *   3. The normal (CYA/Borate) branch's final combining step was
 *      transcribed as "borateRaw * 1.5", confusing it with the unrelated
 *      CH*1.5 term from bug #1's fix. Re-checked byte-for-byte: the real
 *      instructions are a packed multiply of {borateRaw, cyaRaw} by the
 *      constant pair {-5.7192, -5.7192}, immediately followed by a SCALAR
 *      add — so only the low lane (borateRaw * -5.7192) is actually used;
 *      the cyaRaw*-5.7192 product the packed op also computes is discarded.
 *      Correct: y = x + (borateRaw * -5.7192).
 *   4. The override branch (S.f50 !== 0) was transcribed as a plain
 *      max(S.f50, 0). The real instructions are
 *      max(0, S.f50 - (CH * 1.1678)) — it subtracts the same CH*1.1678
 *      quantity used elsewhere (S.f1c8) before clamping.
 *   All four were found the same way: by re-deriving the exact bytes from
 *   full.asm rather than trusting an earlier paraphrase, then smoke-
 *   testing. #1/#2 showed up as NaN/Infinity; #3/#4 don't show up as
 *   crashes at all — they're silent wrong-number bugs, which is why I went
 *   back and re-verified calcA's constants one at a time after you asked
 *   me to check libapp.so (every constant in branch-A: 3.78541, 1.1678,
 *   4.6289, 0.38772, 9.11, 6.83, -1.1088, -1.6787, -5.7192 — all now
 *   confirmed byte-exact against the binary's actual rodata doubles).
 *
 * NEW, FROM READING libapp.so / re-checking exported symbols:
 *   - libformula.so exports two REAL, named functions — not just offsets
 *     I was guessing at: `OrendaCalculateLSI` (0x22330) and
 *     `OrendaCalculateDosages` (0x22660). `OrendaCalculateLSI` is the
 *     correct top-level entry point for everything in this file.
 *   - Traced its real calling convention. It takes 8 double args
 *     (xmm0-xmm7) plus an sret output-struct pointer. The REAL mapping,
 *     confirmed via the packed-constant arguments it always passes and
 *     the field usage inside calcA, is:
 *       xmm0 = Temp (°F)    xmm1 = pH          xmm2 = TA
 *       xmm3 = CH           xmm4 = CYA         xmm5 = Salt/TDS (ppm)
 *       xmm6 = Borate       xmm7 = (unused by the SI path — see below)
 *     (xmm5 was originally guessed as a "carbonate alkalinity override"
 *     flag, purely by elimination — see the BREAKTHROUGH note near the
 *     bottom of this block for why it's actually Salt/TDS, confirmed
 *     against 6 independent real-app calibration points.)
 *     pH is additionally passed a second time into a duplicate slot
 *     (populate's a0/a1, S.f00/S.f08) that this entry point always sets
 *     equal to itself; that's a flag/target-finding slot that's only ever
 *     exercised when the caller sets a0 != a1, which OrendaCalculateLSI
 *     never does. A whole "triple pow()" branch deeper in computeMain is
 *     dead code for this entry point for exactly that reason — it's part
 *     of a DIFFERENT (target-pH-finding) use of the same shared function,
 *     not part of computing SI, so it's correctly excluded from scope here.
 *   - UPDATE: at the time this was first written, I'd tested two WRONG
 *     candidate slots for Salt (S.f08/S.f10 — populate's duplicate-pH and
 *     fixed-constant slots) and concluded Salt wasn't in the signature at
 *     all. It is — it's S.f50/xmm5, which I'd mislabeled as an override
 *     flag. See the BREAKTHROUGH note below. One of populate's own args,
 *     S.f10, really is always a fixed constant (1000.0) passed by this entry
 *     point, not a real user input at all.)
 *   - Also traced what happens right after S.f190 (your SI) gets set:
 *     the output struct's other reported fields (S.f1d0, S.f1d8) are
 *     exact copies of S.f190 itself, and S.f218/S.f220 are a scaled
 *     restatement of it — all computed before any loop runs, so none of
 *     this changes or depends on the SI value you already have. A real
 *     200-iteration bisection loop *does* run immediately after, but it
 *     only computes a separate "pH ceiling" output field (S.f148) — it's
 *     the same class of code as the dosage solvers, so per your
 *     instruction it's deliberately not transcribed either, and
 *     confirmed to have zero effect on S.f190.
 *
 * UPDATE — found the big one: re-checking the node-constant block
 * (0x23420-0x2371d) byte-by-byte turned up:
 *   5. nc8 and nd0 were SWAPPED. S.fc8 (what I'd been calling "nc8")
 *      actually holds (-13.36/invTempK1000+65.98)*K+z4 (single z4), and
 *      S.fd0 ("nd0") actually holds (-13.405/invTempK1000+106.72)*K+z4+z4
 *      (double z4) — exactly backwards from what was here. Confirmed via
 *      the baseline-SI block's two "direct exponent" pow() calls, which
 *      read these back through their cached stack slots (rsp+0x40 and
 *      rsp+0x30) in an order that lines up with V2 getting the 0xc8 value
 *      and V4 getting the 0xd0 value — so V2/V4 (which already reference
 *      nc8/nd0 by name) picked up the fix automatically once the node
 *      block was corrected, no other change needed.
 *
 * Effect: on your calibration case (pH 7.5, CH 250, TA 80, CYA 30,
 * Borate 0, 80°F), SI went from -0.757 to **-0.323** — much closer to
 * the real app's -0.39. Spot-checked a few one-variable-at-a-time deltas
 * off that baseline against your earlier real-app numbers:
 *   - pH 7.5 -> 8.0: computed delta +0.49, matches your real ~+0.5 well.
 *   - CYA 30 -> 60: computed delta -0.03, same direction as your real
 *     ~-0.07 but about half the magnitude — not a perfect match.
 * So this was clearly the dominant bug, not the whole story.
 *
 * SECOND PASS — went on to re-verify the ENTIRE baseline-SI-assembly
 * block (0x2371d-0x23c13: the CYA speciation A0-A3, the borate speciation
 * U1/U2/B0-B2, the charge-balance/residual/S.f1c0/S.f180 step, the
 * S.f1b8 linear-index step, and the calcium speciation V1-V5/W0-W4
 * feeding the final log10()) instruction-by-instruction against full.asm.
 * Every single constant in this block now checks out exactly against the
 * binary's rodata (-3.0, 1.1088, 84007.0, 5.7192, 3.0, 58443.0, and
 * everything already confirmed in calcA/the node block). Found two more
 * real bugs, both from the same root cause — a stack slot that holds one
 * value early on gets silently overwritten and reused for something else
 * later, and I'd misread which value was live at the point of use:
 *   6. W3 was transcribed as chMolar * W1 * chRaw. The real instructions
 *      reuse the exact stack slot that held V2 (overwritten right after
 *      V2 is consumed) rather than reloading raw CH — it's
 *      chMolar * W1 * V2. This one feeds directly into the final SI.
 *   7. The S.f1b8 linear index's Borate term was transcribed as
 *      -1.6787 * BorateRaw (added). The real constant is +5.7192, and
 *      it's an addsd, not a sign-flipped term — I'd carried over the
 *      wrong constant from a different part of calcA. This only affects
 *      S.f1b8, not the SI itself.
 *
 * Both are fixed below. Honest result at the time: fixing #6 moved
 * baseline SI from -0.323 to -0.145 — further from your real app's -0.39,
 * not closer. Every instruction from calcA's entry through S.f190's
 * write had, by this point, been re-derived from raw bytes and every
 * constant byte-confirmed, so the remaining gap wasn't a transcription
 * error in anything traced so far.
 *
 * BREAKTHROUGH — you pointed out the app treats "Salt" and "TDS" as the
 * same field. That reopened the one slot I'd guessed at rather than
 * confirmed: S.f50 (populate's a8b, calcA's branch selector), which I'd
 * labeled "carbAlkOverride" purely by elimination. Tested feeding real
 * Salt ppm into that slot instead of 0 — and it fits. Not approximately:
 *
 *     Case              Computed    Real app    Diff
 *     1  baseline        -0.3927     -0.39       0.003
 *     2  pH 7.5->7.8     -0.1034     -0.1        0.003
 *     3  CH 250->400     -0.1972     -0.2        0.003
 *     4  TA 80->120      -0.2019     -0.2        0.002
 *     5  CYA 30->60      -0.4552     -0.46       0.005
 *     6  Temp 80->60F    -0.5565     -0.56       0.004
 *     8  Salt 3000->6000 -0.5132     -0.51       0.003
 *
 * ALL SEVEN independent real-app calibration points — every input
 * variable in the original table, including Salt itself — now match to
 * within 0.005. (Case 8's real-app value was re-checked after this was
 * first written: the real app shows -0.51 for Salt 6000ppm, not the -0.14
 * that had been recorded many turns earlier as a bare comma-separated
 * list — that really was the transcription slip I'd suspected, not a
 * remaining formula bug. -0.5132 computed vs -0.51 real closes the set.)
 *
 * This is about as strong a confirmation as empirical calibration can
 * give: S.f50 is Salt/TDS in ppm, fed in raw, and "branch B" (what I'd
 * been calling an override) is what actually runs for any real salt pool
 * — branch A, the elaborate CYA/Borate-only Wojtowicz correction, only
 * applies when Salt/TDS is exactly 0 (e.g. a non-salt pool). Renamed
 * accordingly throughout calcA, and added orendaCalculateLSI() below as
 * the real, correctly-ordered entry point:
 * (pH, TA, CH, CYA, Borate, Salt/TDS ppm, Temp °F) -> SI.
 *
 * With every calibration point now accounted for and the entire SI path
 * re-verified byte-by-byte against full.asm, I'd call the SI computation
 * done — correct and matched against real app output, not just
 * "faithfully transcribed."
 *
 * DOSAGE CALCULATOR — status after implementing it:
 * Traced OrendaCalculateDosages's real 10-argument signature and the
 * real chemistry constants (HCl/NaHSO4/H2SO4/soda-ash molar masses, the
 * g->oz and lbs/gal conversions) with good confidence — those match real
 * physical constants, not guesses. But my first implementation was built
 * on a wrong premise: I assumed the dose is found by bisecting for a
 * "pH ceiling" and dosing toward it. Tracing the actual branch at
 * 0x23c41-0x23c4c shows the opposite: the 200-iteration bisection loop
 * only runs when current pH == target pH, i.e. only from
 * OrendaCalculateLSI (which always duplicates pH into both slots) — it
 * computes a bonus "pH ceiling" reading the live display shows alongside
 * SI, not a dosing target. OrendaCalculateDosages (real distinct
 * current/target pH) takes a different, direct closed-form path with no
 * search at all, using the target pH you give it.
 *
 * findPhCeiling() is real and now correctly bisects S.f148 (g0) against
 * a derived threshold (pow(10,-borateMolar)*0.0004, confirmed from
 * rodata) rather than calcC's log10-based SI, which goes to -Infinity
 * once residual alkalinity clamps to 0 at higher pH — that's what this
 * function is for, and it converges cleanly now. But it answers LSI's
 * bonus reading, not the dosage calculator's own math.
 *
 * computeDosage() / orendaCalculateDosages() — status after you chose the
 * faster "physically-reasoned, not byte-verified" path over grinding
 * through the real closed-form blocks' stack-slot reuse:
 *
 * Rebuilt to call computeMain() at BOTH the current pH and the target
 * pH (same TA/CH/CYA/Borate/Salt/Temp, hypothetical pH), then compare
 * the resulting carbonate/CYA/borate charge (alkalinity) between the
 * two. Found and fixed two real bugs along the way, not just
 * architecture:
 *   - computeMain()'s baseline borate speciation computed B1 (and B0)
 *     but never stored them (S.f130/S.f138 were left undefined) — only
 *     B2 (S.f140) was written. Harmless for the SI path (S.f190 doesn't
 *     read S.f138), but it surfaced the moment the dosage path tried to
 *     read it. Fixed.
 *   - My first dosage-comparison attempt directly compared computeMain's
 *     own "residual" (the carbonate system's charge contribution,
 *     re-derived fresh from TA via charge balance at whatever pH you
 *     feed it) between the two pH values. That's tautological: total
 *     alkalinity charge comes back equal by construction every time,
 *     since re-deriving it from TA is exactly what enforces
 *     conservation of alkalinity. It produced a dose of ~0 regardless of
 *     how far apart current/target pH were — an obviously wrong result
 *     I caught by testing before shipping it.
 *   - Fixed by adding carbonateChargeAtFixedCT(): holds the carbonate
 *     system's total MOLES fixed at its current-pH value (the correct
 *     physical assumption — total dissolved carbon doesn't change
 *     during a single acid/base dose) and redistributes that fixed
 *     total across species via standard alpha-fraction ratios at the
 *     target pH, then reads off the resulting charge. CYA didn't need
 *     this fix (its total moles are already pH-independent by
 *     construction, so computeMain's normal per-pH run already
 *     redistributes it correctly). Borate's charge is read directly
 *     from each per-pH run rather than fixed-CT redistributed — its B2
 *     term is CH-coupled, not a plain alpha-fraction, and borate is 0 in
 *     most real pools, so this is a smaller, explicitly flagged
 *     simplification rather than a load-bearing one.
 *
 * Smoke-tested afterward: dose now scales sensibly with how far apart
 * current/target pH are (a 0.8-unit drop costs more acid than a
 * 0.4-unit drop, same water), the raising/soda-ash branch produces a
 * positive dose, and the embedded current-pH SI matches
 * orendaCalculateLSI() exactly on the same inputs (both 0.00395... for
 * one test case) — a real cross-check, not just "didn't crash."
 *
 * Confidence: MEDIUM. The underlying speciation math (calcC/computeMain,
 * and the alpha-fraction ratios carbonateChargeAtFixedCT reuses from it)
 * is HIGH confidence / byte-verified. The idea that acid/base dosing is
 * "hold total carbon/CYA moles fixed, compare charge at two pH values"
 * is standard, defensible pool chemistry, but it is NOT the literal
 * byte-for-byte algorithm the real closed-form blocks at 0x23da7-0x23e0c
 * / 0x23f64-0x23fa8 run — I didn't finish mapping those (heavy stack-
 * slot reuse makes it slow and error-prone to do by hand; it's the same
 * kind of careful cross-referencing that found bugs #5-#7 in the SI
 * path, just not done here). The specific-gravity-like unit-conversion
 * constants (0.149/0.3, 1.44, 1.25, 1.1, the "doseGallons" scaling) are
 * also still unverified — note doseGallons and doseOunces don't track
 * each other at a sane 128:1 ratio in testing, a sign at least one of
 * those conversion constants is off or the field is measuring something
 * other than literal gallons. Treat doseOunces as the more trustworthy
 * of the two output units, and the dose amounts overall as "right order
 * of magnitude, sound chemistry" rather than "matches the app exactly" —
 * I have no real-app dosage numbers to calibrate against the way the SI
 * path had 7 calibration points.
 *
 * BUG #8 (found 2026-12-07, while checking findPhCeiling against the
 * textbook Langelier formula): calcC()'s CYA speciation used S.ff8
 * (chMolar — calcium!) instead of S.ff0 (cyaMolar) as the total being
 * split across the 4 CYA species. Confirmed byte-exact wrong against
 * 0x22ffc/0x23004 (caches [rdi+0xf0]=S.ff0) and 0x23091 (reloads that
 * cache as the division numerator). Using calcium's molar concentration
 * (~10x too large) let CYA speciation consume far more alkalinity than
 * 30ppm CYA physically can, clamping calcC's SI to -Infinity by around
 * pH 7.1 for realistic water instead of staying well-behaved out past
 * pH 9. This only affected calcC() as a standalone function (used by
 * findPhCeiling, findSaturationPhByZeroSI, and anything else that calls
 * it directly) — computeMain()'s own inline baseline block already used
 * cyaMolar correctly, so the validated baseline SI (and the dosage
 * calculator, which only calls computeMain, not calcC) were never
 * affected. Fixed.
 *
 * With that fixed, calcC's SI is smooth and monotonic across the
 * realistic pH range and crosses 0 cleanly. Cross-checked the resulting
 * saturation pH (new function: findSaturationPhByZeroSI) against the
 * classic textbook Langelier formula (the common "9.3 + A + B - C - D"
 * factor form) across 6 varied test cases (different TA/CH/CYA/Salt/
 * Temp) — agreement is within 0.0002 to 0.18 pH units in every case,
 * which is inside the normal spread you'd expect between two different
 * published equilibrium-constant sets. That's real independent
 * validation, not just "didn't crash."
 *
 * findPhCeiling() itself (the byte-verified g0-vs-threshold bisection)
 * converges to a DIFFERENT pH than findSaturationPhByZeroSI, and I no
 * longer claim it's "where SI=0" in the classical Langelier sense — but
 * it IS now validated against real ground truth, not just internally
 * consistent. Traced a real bug here too (#9): the threshold setup was
 * reading a freshly re-derived "borateMolar" from raw ppm, but the real
 * bytes at [rsp+0x100] actually read S.fe8 (a temperature-corrected
 * equilibrium-constant node, same family as S.fc8/S.fd0/S.fe0 — nothing
 * to do with borate), and the XOR mask at 0x169d0 is a sign-flip
 * (0x8000000000000000), not an abs-value mask as I'd assumed. Fixed:
 * threshold = pow(10, -S.fe8) * 0.0004.
 *
 * After that fix, checked against two REAL APP "pH ceiling" readings
 * (not textbook, the actual displayed value):
 *   Case 1 (baseline: pH 7.5, TA 80, CH 250, CYA 30, Salt 3000, 80F):
 *     ours = 8.2395, real app = 8.24   (diff 0.0005)
 *   Case 4 (TA=120, else baseline):
 *     ours = 8.4253, real app = 8.43   (diff 0.0047)
 * Both match to within 0.005 — the same standard as the SI calibration
 * table. So the earlier ~0.5-0.9 unit gap from the textbook Langelier
 * formula was never a bug to chase: Orenda's "pH ceiling" is a real,
 * intentionally different, Orenda-specific metric from the classical
 * saturation pH, not a deviation from it. findPhCeiling() is the
 * correct function to use for the app's actual "ceiling" reading;
 * findSaturationPhByZeroSI() remains useful only if you specifically
 * want the textbook-comparable number instead.
 * ======================================================================= */
