/**
 * Google Apps Script — SIMPATI Wish & Spin (Live 2-Way Google Sheets Bridge)
 * Mendukung kolom D ("Peluang (%)") sehingga hadiah bernilai besar lebih sulit dimenangkan!
 *
 * Cara Update Deployment (tetap pakai URL Web App yang SAMA!):
 * 1. Buka Google Sheet "Hadiah retention MAX WIN" -> Extensions -> Apps Script
 * 2. Ganti seluruh kode dengan kode baru ini, lalu klik Save
 * 3. Klik Deploy -> Manage deployments -> ikon Pensil (Edit)
 *    -> Version: New version -> klik Deploy!
 *    (URL Web App TIDAK berubah, web langsung pakai peluang % baru!)
 */

const PRIZE_SHEET_NAME = "Sheet1";
const WINNER_SHEET_NAME = "Data_Pemenang";

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || "state";
  if (action === "state") {
    return jsonResponse(getLiveState());
  }
  return jsonResponse({ ok: false, error: "Unknown action" });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    const payload = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    if (payload.action === "spin") {
      return jsonResponse(handleSpin(payload.phone));
    }
    return jsonResponse({ ok: false, error: "Unknown action" });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || String(err) });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function parsePercent(raw) {
  if (raw === undefined || raw === null || raw === "") return null;
  const cleaned = String(raw).replace("%", "").replace(",", ".").trim();
  const num = parseFloat(cleaned);
  return isNaN(num) || num < 0 ? null : num;
}

function getLiveState(includeWeights) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const prizeSheet = ss.getSheetByName(PRIZE_SHEET_NAME);
  let winnerSheet = ss.getSheetByName(WINNER_SHEET_NAME);
  if (!winnerSheet) {
    winnerSheet = ss.insertSheet(WINNER_SHEET_NAME);
    winnerSheet.appendRow(["Waktu", "Nomor HP", "No Hadiah", "Hadiah Dimenangkan", "Sisa Stok"]);
  }

  const prizeValues = prizeSheet.getDataRange().getValues();
  const prizes = [];
  for (let i = 1; i < prizeValues.length; i++) {
    const row = prizeValues[i];
    const name = String(row[1] || "").trim();
    if (!name) continue;
    const rawQty = String(row[2] === undefined || row[2] === null ? "" : row[2]).replace(/[^\d]/g, "");
    const qty = rawQty ? Math.max(0, parseInt(rawQty, 10)) : 0;
    const item = {
      rank: prizes.length + 1,
      sheetNo: String(row[0] || (prizes.length + 1)).trim(),
      sheetRow: i + 1,
      name: name,
      qty: qty
    };
    if (includeWeights) {
      item.chancePct = parsePercent(row[3]);
    }
    prizes.push(item);
  }

  const winnerValues = winnerSheet.getDataRange().getValues();
  const winners = [];
  for (let i = 1; i < winnerValues.length; i++) {
    const row = winnerValues[i];
    const time = String(row[0] || "").trim();
    const phone = String(row[1] || "").trim();
    const prizeNo = String(row[2] || "").trim();
    const prizeName = String(row[3] || "").trim();
    if (!phone && !prizeName) continue;
    winners.push({
      time: time,
      maskedPhone: maskPhoneLast5(phone),
      prizeNo: prizeNo,
      prizeName: prizeName
    });
  }
  winners.reverse();

  return {
    ok: true,
    prizes: prizes,
    winners: winners.slice(0, 60),
    totalWinners: winners.length
  };
}

function computeDrawWeight(prize, totalPrizes) {
  // Prioritas 1: Gunakan angka persentase pada kolom D ("Peluang (%)") di Google Sheet
  if (typeof prize.chancePct === "number" && prize.chancePct > 0) {
    return prize.chancePct;
  }
  // Fallback otomatis jika kolom D kosong (hadiah urutan atas jauh lebih sulit didapat)
  const ratio = totalPrizes > 1 ? (prize.rank - 1) / (totalPrizes - 1) : 1;
  const tierFactor = Math.pow(0.15 + 0.85 * ratio, 2.6);
  return Math.max(0.1, prize.qty * tierFactor);
}

function handleSpin(phoneRaw) {
  const cleanPhone = String(phoneRaw || "").replace(/\D/g, "");
  if (!/^(08|628)\d{8,12}$/.test(cleanPhone)) {
    return { ok: false, error: "Format Nomor HP tidak valid." };
  }

  const state = getLiveState(true);
  const totalPrizes = state.prizes.length;
  const available = state.prizes
    .map(function (p, idx) {
      return { p: p, idx: idx, weight: computeDrawWeight(p, totalPrizes) };
    })
    .filter(function (x) { return x.p.qty > 0 && x.weight > 0; });

  if (available.length === 0) {
    return { ok: false, error: "Mohon maaf, stok seluruh hadiah telah habis." };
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
  const prizeSheet = ss.getSheetByName(PRIZE_SHEET_NAME);
  const winnerSheet = ss.getSheetByName(WINNER_SHEET_NAME);

  const newQty = Math.max(0, chosen.p.qty - 1);
  prizeSheet.getRange(chosen.p.sheetRow, 3).setValue(newQty);

  const nowStr = Utilities.formatDate(new Date(), "Asia/Jakarta", "dd MMM yyyy, HH:mm:ss") + " WIB";
  winnerSheet.appendRow([nowStr, "'" + cleanPhone, chosen.p.sheetNo, chosen.p.name, newQty]);

  // Return clean customer-safe state (tanpa membocorkan persentase ke frontend!)
  const updatedState = getLiveState(false);
  return {
    ok: true,
    winIndex: chosen.idx,
    totalPrizes: updatedState.prizes.length,
    wonPrize: {
      rank: chosen.p.rank,
      sheetNo: chosen.p.sheetNo,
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
