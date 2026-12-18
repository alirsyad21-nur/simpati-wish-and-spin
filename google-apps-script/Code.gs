/**
 * Google Apps Script — TELKOMSEL PESTA G.A.R.U.T. (Multi-Posko Live 2-Way Sync)
 * Membaca matriks stok & peluang per Posko dari tab "Stok_Posko",
 * mengurangi stok persis di sel Posko yang dipilih, dan mencatat pemenang per Posko ke tab "Data_Pemenang".
 *
 * Cara Update Deployment (URL Web App TETAP SAMA, tidak berubah!):
 * 1. Buka Google Sheet "Hadiah retention MAX WIN" -> Extensions -> Apps Script
 * 2. Ganti seluruh kode dengan kode baru ini, lalu klik Save (Ctrl+S)
 * 3. Klik Deploy -> Manage deployments -> ikon Pensil (Edit)
 *    -> Version: New version -> klik Deploy!
 */

const POSKO_SHEET_NAME = "Stok_Posko";
const WINNER_SHEET_NAME = "Data_Pemenang";

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || "state";
  const poskoParam = (e && e.parameter && e.parameter.posko) || "";

  if (action === "poskos") {
    return jsonResponse(getPoskosOverview());
  }
  if (action === "state") {
    return jsonResponse(getLiveState(poskoParam, false));
  }
  return jsonResponse({ ok: false, error: "Unknown action" });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    const payload = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    if (payload.action === "spin") {
      return jsonResponse(handleSpin(payload.phone, payload.posko));
    }
    return jsonResponse({ ok: false, error: "Unknown action" });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || String(err) });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function normalizePosko(name) {
  return String(name || "").trim().toUpperCase().replace(/\s+/g, " ");
}

function parsePercent(raw) {
  if (raw === undefined || raw === null || raw === "") return null;
  const cleaned = String(raw).replace("%", "").replace(",", ".").trim();
  const num = parseFloat(cleaned);
  return isNaN(num) || num < 0 ? null : num;
}

function parseAllocatedQty(raw) {
  // "-" atau sel kosong berarti hadiah TIDAK dialokasikan untuk Posko ini (bukan 0 / HABIS)
  if (raw === undefined || raw === null) return null;
  const str = String(raw).trim();
  if (str === "" || str === "-" || str === "—") return null;
  const cleaned = str.replace(/[^\d]/g, "");
  if (cleaned === "") return null;
  return Math.max(0, parseInt(cleaned, 10));
}

function ensureWinnerSheet(ss) {
  let winnerSheet = ss.getSheetByName(WINNER_SHEET_NAME);
  if (!winnerSheet) {
    winnerSheet = ss.insertSheet(WINNER_SHEET_NAME);
    winnerSheet.appendRow(["Waktu", "Nomor HP", "No Hadiah", "Hadiah Dimenangkan", "Sisa Stok", "Posko"]);
  } else {
    const f1 = String(winnerSheet.getRange(1, 6).getValue() || "").trim();
    if (!f1) {
      winnerSheet.getRange(1, 6).setValue("Posko");
    }
  }
  return winnerSheet;
}

function readPoskoMatrix(ss) {
  const sheet = ss.getSheetByName(POSKO_SHEET_NAME);
  if (!sheet) {
    throw new Error("Tab '" + POSKO_SHEET_NAME + "' tidak ditemukan di Google Sheet.");
  }

  const values = sheet.getDataRange().getValues();
  if (values.length < 2) {
    return { headers: [], chances: [], poskoRows: [] };
  }

  // Baris 1: Header (Kolom A = ALOKASI, Kolom B..N = Nama Hadiah)
  const headerRow = values[0];
  const headers = [];
  for (let c = 1; c < headerRow.length; c++) {
    const title = String(headerRow[c] || "").trim();
    if (!title) continue;
    headers.push({ colIndex: c, sheetCol: c + 1, name: title });
  }

  let chanceRowValues = null;
  const poskoRows = [];

  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    const label = String(row[0] || "").trim();
    if (!label) continue;

    // Deteksi baris PELUANG (%)
    if (/peluang|chance|persen/i.test(label)) {
      chanceRowValues = row;
      continue;
    }
    // Lewati baris TOTAL / JUMLAH
    if (/^(total|jumlah|grand\s*total)$/i.test(label)) {
      continue;
    }

    poskoRows.push({
      name: label,
      normName: normalizePosko(label),
      sheetRow: r + 1,
      rowValues: row
    });
  }

  const chances = {};
  if (chanceRowValues) {
    headers.forEach(function (h) {
      chances[h.colIndex] = parsePercent(chanceRowValues[h.colIndex]);
    });
  }

  return { sheet: sheet, headers: headers, chances: chances, poskoRows: poskoRows };
}

function buildPrizesForPosko(matrix, poskoRowObj, includeWeights) {
  const rawItems = [];
  matrix.headers.forEach(function (h, orderIdx) {
    const qty = parseAllocatedQty(poskoRowObj.rowValues[h.colIndex]);
    if (qty === null) return; // Tidak dialokasikan di Posko ini (tanda "-")
    const pct = matrix.chances[h.colIndex];
    rawItems.push({
      name: h.name,
      qty: qty,
      sheetRow: poskoRowObj.sheetRow,
      sheetCol: h.sheetCol,
      chancePct: typeof pct === "number" ? pct : null,
      orderIdx: orderIdx
    });
  });

  // Urutkan dari hadiah paling langka / bernilai tinggi (Peluang % terkecil = Rank 1 / Grand Prize)
  rawItems.sort(function (a, b) {
    const pa = a.chancePct !== null ? a.chancePct : 999;
    const pb = b.chancePct !== null ? b.chancePct : 999;
    if (pa !== pb) return pa - pb;
    if (a.qty !== b.qty) return a.qty - b.qty;
    return a.orderIdx - b.orderIdx;
  });

  return rawItems.map(function (it, idx) {
    const item = {
      rank: idx + 1,
      sheetNo: String(idx + 1),
      sheetRow: it.sheetRow,
      sheetCol: it.sheetCol,
      name: it.name,
      qty: it.qty
    };
    if (includeWeights) {
      item.chancePct = it.chancePct;
    }
    return item;
  });
}

function readWinnersByPosko(winnerSheet) {
  const values = winnerSheet.getDataRange().getValues();
  const byPosko = {};
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const time = String(row[0] || "").trim();
    const phone = String(row[1] || "").trim();
    const prizeNo = String(row[2] || "").trim();
    const prizeName = String(row[3] || "").trim();
    const poskoLabel = String(row[5] || "").trim();
    if (!phone && !prizeName) continue;
    const key = normalizePosko(poskoLabel);
    if (!key) continue;
    if (!byPosko[key]) byPosko[key] = [];
    byPosko[key].push({
      time: time,
      maskedPhone: maskPhoneLast5(phone),
      prizeNo: prizeNo,
      prizeName: prizeName,
      posko: poskoLabel
    });
  }
  return byPosko;
}

function buildPoskosSummary(matrix, winnersByPosko) {
  return matrix.poskoRows.map(function (pr) {
    const prizes = buildPrizesForPosko(matrix, pr, false);
    const totalQty = prizes.reduce(function (s, p) { return s + p.qty; }, 0);
    const activePrizeTypes = prizes.filter(function (p) { return p.qty > 0; }).length;
    const wList = winnersByPosko[pr.normName] || [];
    return {
      name: pr.name,
      prizeCount: prizes.length,
      activePrizeTypes: activePrizeTypes,
      totalQty: totalQty,
      winnerCount: wList.length
    };
  });
}

function getPoskosOverview() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const matrix = readPoskoMatrix(ss);
  const winnerSheet = ensureWinnerSheet(ss);
  const winnersByPosko = readWinnersByPosko(winnerSheet);
  return {
    ok: true,
    poskos: buildPoskosSummary(matrix, winnersByPosko)
  };
}

function getLiveState(poskoRaw, includeWeights) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const matrix = readPoskoMatrix(ss);
  const winnerSheet = ensureWinnerSheet(ss);
  const winnersByPosko = readWinnersByPosko(winnerSheet);
  const poskosSummary = buildPoskosSummary(matrix, winnersByPosko);

  const reqNorm = normalizePosko(poskoRaw);
  if (!reqNorm) {
    return {
      ok: true,
      posko: null,
      poskos: poskosSummary,
      prizes: [],
      winners: [],
      totalWinners: 0
    };
  }

  const matched = matrix.poskoRows.find(function (pr) { return pr.normName === reqNorm; });
  if (!matched) {
    return {
      ok: false,
      error: "Posko '" + poskoRaw + "' tidak ditemukan di tab " + POSKO_SHEET_NAME + ".",
      poskos: poskosSummary
    };
  }

  const prizes = buildPrizesForPosko(matrix, matched, includeWeights);
  const rawWinners = (winnersByPosko[matched.normName] || []).slice().reverse();

  return {
    ok: true,
    posko: matched.name,
    poskos: poskosSummary,
    prizes: prizes,
    winners: rawWinners.slice(0, 60),
    totalWinners: rawWinners.length
  };
}

function computeDrawWeight(prize, totalPrizes) {
  if (typeof prize.chancePct === "number" && prize.chancePct > 0) {
    return prize.chancePct;
  }
  const ratio = totalPrizes > 1 ? (prize.rank - 1) / (totalPrizes - 1) : 1;
  const tierFactor = Math.pow(0.15 + 0.85 * ratio, 2.6);
  return Math.max(0.1, prize.qty * tierFactor);
}

function handleSpin(phoneRaw, poskoRaw) {
  const cleanPhone = String(phoneRaw || "").replace(/\D/g, "");
  if (!/^(08|628)\d{8,12}$/.test(cleanPhone)) {
    return { ok: false, error: "Format Nomor HP tidak valid." };
  }

  if (!normalizePosko(poskoRaw)) {
    return { ok: false, error: "Silakan pilih Posko terlebih dahulu." };
  }

  const state = getLiveState(poskoRaw, true);
  if (!state.ok) return state;

  const totalPrizes = state.prizes.length;
  const available = state.prizes
    .map(function (p, idx) {
      return { p: p, idx: idx, weight: computeDrawWeight(p, totalPrizes) };
    })
    .filter(function (x) { return x.p.qty > 0 && x.weight > 0; });

  if (available.length === 0) {
    return { ok: false, error: "Mohon maaf, stok seluruh hadiah di Posko " + state.posko + " telah habis." };
  }

  const totalWeight = available.reduce(function (s, x) { return s + x.weight; }, 0);
  let r = Math.random() * totalWeight;
  let chosen = available[available.length - 1];
  for (let i = 0; i < available.length; i++) {
    r -= available[i].weight;
    if (r <= 0) {
      chosen = available[i];
      break;
    }
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const poskoSheet = ss.getSheetByName(POSKO_SHEET_NAME);
  const winnerSheet = ensureWinnerSheet(ss);

  // Kurangi stok tepat pada baris Posko & kolom hadiah yang dimenangkan
  const newQty = Math.max(0, chosen.p.qty - 1);
  poskoSheet.getRange(chosen.p.sheetRow, chosen.p.sheetCol).setValue(newQty);

  const nowStr = Utilities.formatDate(new Date(), "Asia/Jakarta", "dd MMM yyyy, HH:mm:ss") + " WIB";
  winnerSheet.appendRow([nowStr, "'" + cleanPhone, chosen.p.rank, chosen.p.name, newQty, state.posko]);

  // Kembalikan state terbaru khusus Posko tersebut (tanpa membocorkan persentase ke frontend!)
  const updatedState = getLiveState(state.posko, false);
  return {
    ok: true,
    posko: state.posko,
    winIndex: chosen.idx,
    totalPrizes: updatedState.prizes.length,
    wonPrize: {
      rank: chosen.p.rank,
      sheetNo: String(chosen.p.rank),
      name: chosen.p.name,
      remainingQty: newQty
    },
    maskedPhone: maskPhoneLast5(cleanPhone),
    state: updatedState
  };
}

function maskPhoneLast5(raw) {
  const clean = String(raw || "").replace(/\D/g, "");
  if (clean.length <= 5) return "XXXXX";
  return clean.slice(0, -5) + "XXXXX";
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
