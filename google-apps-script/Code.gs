/**
 * Google Apps Script — TELKOMSEL PESTA G.A.R.U.T.
 * Multi-Posko Spin Wheel + Anti-Abuse Telegram Bot OTP (6 Digit, 1x Pakai) + Foto Dokumentasi Google Drive
 *
 * ============================================================================
 * CARA PASANG & AKTIFKAN BOT TELEGRAM (HANYA 2 MENIT, GRATIS 24/7):
 * ============================================================================
 * 1. Buka Telegram -> cari @BotFather -> ketik /newbot -> ikuti instruksi sampai dapat HTTP API Token.
 * 2. Tempel Token Bot Anda pada baris TELEGRAM_BOT_TOKEN di bawah ini.
 * 3. Klik Save (Ctrl+S).
 * 4. Klik Deploy -> Manage deployments -> ikon Pensil (Edit)
 *    -> Version: New version -> klik Deploy! (URL Web App TETAP SAMA).
 * 5. Di toolbar atas Apps Script, pilih fungsi "setupTelegramWebhook" -> klik ▶ Run
 *    (Jika muncul pop-up izin Google Drive & External Request, klik Review Permissions -> Allow).
 * 6. Selesai! Petugas Posko tinggal buka Bot Telegram -> klik Start -> Cek-In Nomor HP!
 */

// >>> TEMPEL TOKEN BOT DARI @BotFather DI SINI <<<
const TELEGRAM_BOT_TOKEN = "PASTE_BOT_TOKEN_DISINI";

// URL Web App Deployment Anda (sudah terisi otomatis)
const WEB_APP_URL = "https://script.google.com/macros/s/AKfycbyf20AAXyIXOLb1ci7bXF6_IaSG_sBB5kmlryK38cZvOgVnxCAmQBbBRuNbNV9O6aQSmg/exec";

const POSKO_SHEET_NAME = "Stok_Posko";
const WINNER_SHEET_NAME = "Data_Pemenang";
const OFFICER_SHEET_NAME = "Petugas_Posko";
const OTP_SHEET_NAME = "Log_OTP";
const CHECKIN_SHEET_NAME = "Log_Cekin_Petugas";
const DRIVE_ROOT_FOLDER_NAME = "Dokumentasi_PESTA_GARUT";

function isValidBotToken(t) {
  return /^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(String(t || "").trim());
}

function getBotTokenWithSource() {
  const inlineToken = String(TELEGRAM_BOT_TOKEN || "").trim();
  if (inlineToken && inlineToken !== "PASTE_BOT_TOKEN_DISINI" && isValidBotToken(inlineToken)) {
    return { token: inlineToken, source: "code" };
  }
  const propToken = String(PropertiesService.getScriptProperties().getProperty("TELEGRAM_BOT_TOKEN") || "").trim();
  if (propToken && isValidBotToken(propToken)) {
    return { token: propToken, source: "properties" };
  }
  return { token: "", source: "none" };
}

function getBotToken() {
  return getBotTokenWithSource().token;
}

/**
 * Jalankan fungsi ini SEKALI dari editor Apps Script (pilih setupTelegramWebhook -> klik Run)
 * setelah memasukkan TELEGRAM_BOT_TOKEN dan melakukan Deploy -> New version!
 */
function setupTelegramWebhook() {
  const token = getBotToken();
  if (!token) {
    throw new Error(
      "TELEGRAM_BOT_TOKEN belum valid! Pastikan tempel LENGKAP dari angka pertama sampai huruf terakhir (contoh: 1234567890:AAHxxx...) di baris 19."
    );
  }
  // Simpan token valid ke Script Properties agar tetap aman saat update Code.gs nanti
  PropertiesService.getScriptProperties().setProperty("TELEGRAM_BOT_TOKEN", token);

  // Cek koneksi ke Telegram getMe
  const meRes = UrlFetchApp.fetch("https://api.telegram.org/bot" + token + "/getMe", { muteHttpExceptions: true });
  const meJson = JSON.parse(meRes.getContentText() || "{}");
  if (!meJson.ok) {
    throw new Error("Token Bot ditolak Telegram: " + (meJson.description || meRes.getContentText()));
  }
  Logger.log("Bot terverifikasi: @" + (meJson.result && meJson.result.username));

  // Sekaligus memicu izin Google Drive agar simpan foto dokumentasi langsung lancar
  getOrCreateDriveFolder(DRIVE_ROOT_FOLDER_NAME);

  const url = "https://api.telegram.org/bot" + token + "/setWebhook";
  const res = UrlFetchApp.fetch(url, {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify({
      url: WEB_APP_URL,
      drop_pending_updates: true,
      allowed_updates: ["message", "callback_query"]
    }),
    muteHttpExceptions: true
  });
  Logger.log("setWebhook response: " + res.getContentText());
  return res.getContentText();
}

function checkTelegramWebhook() {
  const token = getBotToken();
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN belum valid.");
  const res = UrlFetchApp.fetch("https://api.telegram.org/bot" + token + "/getWebhookInfo", { muteHttpExceptions: true });
  Logger.log("getWebhookInfo: " + res.getContentText());
  return res.getContentText();
}

function getBotHealth() {
  const info = getBotTokenWithSource();
  let botConnected = false;
  let botUsername = "";
  let botError = "";
  if (info.token) {
    try {
      const meRes = UrlFetchApp.fetch("https://api.telegram.org/bot" + info.token + "/getMe", { muteHttpExceptions: true });
      const meJson = JSON.parse(meRes.getContentText() || "{}");
      if (meJson.ok && meJson.result) {
        botConnected = true;
        botUsername = meJson.result.username || "";
      } else {
        botError = meJson.description || "getMe failed";
      }
    } catch (e) {
      botError = String(e.message || e);
    }
  }
  let lastDebug = null;
  try {
    const raw = PropertiesService.getScriptProperties().getProperty("LAST_TG_DEBUG");
    if (raw) lastDebug = JSON.parse(raw);
  } catch (_) {}
  return {
    ok: true,
    hasValidToken: Boolean(info.token),
    tokenSource: info.source,
    botConnected: botConnected,
    botUsername: botUsername,
    botError: botError,
    lastWebhookDebug: lastDebug
  };
}

function recordTelegramDebug(entry) {
  try {
    entry.time = nowWibString();
    PropertiesService.getScriptProperties().setProperty("LAST_TG_DEBUG", JSON.stringify(entry));
  } catch (_) {}
}

// ============================================================================
// HTTP ENTRYPOINTS (Web App Spin Wheel + Telegram Bot Webhook)
// ============================================================================
function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || "state";
  const poskoParam = (e && e.parameter && e.parameter.posko) || "";

  if (action === "poskos") {
    return jsonResponse(getPoskosOverview());
  }
  if (action === "state") {
    return jsonResponse(getLiveState(poskoParam, false));
  }
  if (action === "bot_health") {
    return jsonResponse(getBotHealth());
  }
  return jsonResponse({ ok: false, error: "Unknown action" });
}

function doPost(e) {
  let payload = {};
  try {
    payload = JSON.parse((e && e.postData && e.postData.contents) || "{}");
  } catch (parseErr) {
    return jsonResponse({ ok: false, error: "Invalid JSON payload" });
  }

  // 1. Jika kiriman berasal dari Telegram Webhook (punya update_id)
  if (payload && typeof payload.update_id !== "undefined") {
    const updateType = payload.callback_query
      ? "callback_query"
      : (payload.message ? (payload.message.contact ? "contact" : (payload.message.photo ? "photo" : "message")) : "other");
    try {
      handleTelegramWebhook(payload);
    } catch (tgErr) {
      Logger.log("Telegram webhook error: " + (tgErr.stack || tgErr));
      recordTelegramDebug({ step: "doPost_error", updateType: updateType, error: String(tgErr.message || tgErr) });
      try {
        const errChatId = (payload.message && payload.message.chat && payload.message.chat.id)
          || (payload.callback_query && payload.callback_query.message && payload.callback_query.message.chat && payload.callback_query.message.chat.id);
        if (errChatId) {
          sendTelegramMessage(String(errChatId), "⚠️ Terjadi kendala sistem: " + String(tgErr.message || tgErr));
        }
      } catch (_) {}
    }
    // WAJIB pakai HtmlService (bukan ContentService!) agar Apps Script balas HTTP 200 OK langsung tanpa 302 Redirect!
    return HtmlService.createHtmlOutput("OK");
  }

  // 2. Permintaan dari Web Spin Wheel
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    if (payload.action === "verify_otp") {
      return jsonResponse(handleVerifyOtp(payload.posko, payload.otp));
    }
    if (payload.action === "spin") {
      return jsonResponse(handleSpin(payload.phone, payload.posko, payload.otp));
    }
    return jsonResponse({ ok: false, error: "Unknown action" });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || String(err) });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

// ============================================================================
// HELPERS: NORMALISASI & SHEET ACCESS
// ============================================================================
function normalizePosko(name) {
  return String(name || "").trim().toUpperCase().replace(/\s+/g, " ");
}

function normalizePhoneID(raw) {
  let digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.indexOf("0062") === 0) digits = "0" + digits.slice(4);
  else if (digits.indexOf("62") === 0) digits = "0" + digits.slice(2);
  else if (digits.indexOf("8") === 0) digits = "0" + digits;
  return digits;
}

function nowWibString() {
  return Utilities.formatDate(new Date(), "Asia/Jakarta", "dd MMM yyyy, HH:mm:ss") + " WIB";
}

function parsePercent(raw) {
  if (raw === undefined || raw === null || raw === "") return null;
  const cleaned = String(raw).replace("%", "").replace(",", ".").trim();
  const num = parseFloat(cleaned);
  return isNaN(num) || num < 0 ? null : num;
}

function parseAllocatedQty(raw) {
  if (raw === undefined || raw === null) return null;
  const str = String(raw).trim();
  if (str === "" || str === "-" || str === "—") return null;
  const cleaned = str.replace(/[^\d]/g, "");
  if (cleaned === "") return null;
  return Math.max(0, parseInt(cleaned, 10));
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

function ensureSheetWithHeader(ss, name, headers) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(headers);
  }
  return sh;
}

function ensureWinnerSheet(ss) {
  const headers = [
    "Waktu", "Nomor HP", "No Hadiah", "Hadiah Dimenangkan", "Sisa Stok", "Posko",
    "Kode OTP", "Kategori Belanja", "No HP Petugas", "Status Dokumentasi", "Link Foto Dokumentasi"
  ];
  const sh = ensureSheetWithHeader(ss, WINNER_SHEET_NAME, headers);
  for (let c = 1; c <= headers.length; c++) {
    const v = String(sh.getRange(1, c).getValue() || "").trim();
    if (!v) sh.getRange(1, c).setValue(headers[c - 1]);
  }
  return sh;
}

function ensureOfficerSheet(ss) {
  return ensureSheetWithHeader(ss, OFFICER_SHEET_NAME, [
    "Posko", "No HP Petugas", "Nama Petugas", "Telegram Chat ID", "Status", "Terakhir Cek-In"
  ]);
}

function ensureOtpSheet(ss) {
  return ensureSheetWithHeader(ss, OTP_SHEET_NAME, [
    "Kode OTP", "Posko", "Kategori Belanja", "No HP Petugas", "Chat ID Petugas",
    "Waktu Generate", "Status", "Waktu Dipakai", "No HP Pelanggan", "Hadiah"
  ]);
}

function ensureCheckinSheet(ss) {
  return ensureSheetWithHeader(ss, CHECKIN_SHEET_NAME, [
    "Waktu Cek-In", "Posko", "No HP Petugas", "Nama Telegram", "Chat ID"
  ]);
}

// ============================================================================
// STOK POSKO & PEMENANG MATRIX
// ============================================================================
function readPoskoMatrix(ss) {
  const sheet = ss.getSheetByName(POSKO_SHEET_NAME);
  if (!sheet) {
    throw new Error("Tab '" + POSKO_SHEET_NAME + "' tidak ditemukan di Google Sheet.");
  }

  const values = sheet.getDataRange().getValues();
  if (values.length < 2) {
    return { sheet: sheet, headers: [], chances: {}, poskoRows: [] };
  }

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

    if (/peluang|chance|persen/i.test(label)) {
      chanceRowValues = row;
      continue;
    }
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
    if (qty === null) return; // Tidak dialokasikan di Posko ini ("-")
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

  // Urutkan dari hadiah tertinggi / terlangka (Rank 1, 2, 3 = Hadiah Utama yang di-unlock khusus >= 100K!)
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
    otpRequired: true,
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
      otpRequired: true,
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
      otpRequired: true,
      error: "Posko '" + poskoRaw + "' tidak ditemukan di tab " + POSKO_SHEET_NAME + ".",
      poskos: poskosSummary
    };
  }

  const prizes = buildPrizesForPosko(matrix, matched, includeWeights);
  const rawWinners = (winnersByPosko[matched.normName] || []).slice().reverse();

  return {
    ok: true,
    otpRequired: true,
    posko: matched.name,
    poskos: poskosSummary,
    prizes: prizes,
    winners: rawWinners.slice(0, 60),
    totalWinners: rawWinners.length
  };
}

// ============================================================================
// OTP VERIFICATION & SINGLE-USE ATOMIC SPIN LOGIC
// ============================================================================
function findOtpRecord(ss, otpRaw) {
  const cleanOtp = String(otpRaw || "").replace(/\D/g, "");
  if (cleanOtp.length !== 6) return null;

  const otpSheet = ensureOtpSheet(ss);
  const values = otpSheet.getDataRange().getValues();
  // Cari dari baris paling bawah (paling baru)
  for (let i = values.length - 1; i >= 1; i--) {
    const row = values[i];
    const rowOtp = String(row[0] || "").replace(/\D/g, "");
    if (rowOtp === cleanOtp) {
      return {
        sheet: otpSheet,
        sheetRow: i + 1,
        code: cleanOtp,
        posko: String(row[1] || "").trim(),
        normPosko: normalizePosko(row[1]),
        tier: String(row[2] || "").trim().toUpperCase(), // ">=100K" | "<100K" | "TEST"
        officerPhone: normalizePhoneID(row[3]),
        officerChatId: String(row[4] || "").trim(),
        createdAt: String(row[5] || "").trim(),
        status: String(row[6] || "").trim().toUpperCase()
      };
    }
  }
  return null;
}

function handleVerifyOtp(poskoRaw, otpRaw) {
  const cleanOtp = String(otpRaw || "").replace(/\D/g, "");
  if (cleanOtp.length !== 6) {
    return { ok: false, error: "Kode unik wajib 6 digit angka dari petugas Posko." };
  }
  const reqNormPosko = normalizePosko(poskoRaw);
  if (!reqNormPosko) {
    return { ok: false, error: "Silakan pilih Posko terlebih dahulu." };
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const rec = findOtpRecord(ss, cleanOtp);
  if (!rec) {
    return { ok: false, error: "Kode unik tidak ditemukan. Periksa kembali kode dari petugas Posko." };
  }
  if (rec.status !== "ACTIVE") {
    return { ok: false, error: "Kode unik ini sudah pernah dipakai. Minta petugas generate kode baru." };
  }
  if (rec.normPosko !== reqNormPosko) {
    return { ok: false, error: "Kode unik ini terdaftar untuk Posko " + rec.posko + ", bukan Posko " + poskoRaw + "." };
  }

  // Kembalikan state Posko secara aman TANPA membocorkan kategori >=100K / <100K ke frontend!
  const state = getLiveState(rec.posko, false);
  return {
    ok: true,
    posko: rec.posko,
    isTest: rec.tier === "TEST",
    state: state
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

function handleSpin(phoneRaw, poskoRaw, otpRaw) {
  const cleanPhone = normalizePhoneID(phoneRaw);
  if (!/^08\d{8,12}$/.test(cleanPhone)) {
    return { ok: false, error: "Format Nomor HP tidak valid." };
  }

  const reqNormPosko = normalizePosko(poskoRaw);
  if (!reqNormPosko) {
    return { ok: false, error: "Silakan pilih Posko terlebih dahulu." };
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const otpRec = findOtpRecord(ss, otpRaw);
  if (!otpRec) {
    return { ok: false, error: "Kode unik tidak valid. Silakan minta kode baru dari petugas Posko." };
  }
  if (otpRec.status !== "ACTIVE") {
    return { ok: false, error: "Kode unik sudah pernah digunakan (1x pakai). Minta petugas generate kode baru." };
  }
  if (otpRec.normPosko !== reqNormPosko) {
    return { ok: false, error: "Kode unik tidak sesuai dengan Posko yang dipilih." };
  }

  const state = getLiveState(otpRec.posko, true);
  if (!state.ok) return state;

  const isTest = otpRec.tier === "TEST";
  const isHighTier = otpRec.tier === ">=100K" || otpRec.tier === "100K";
  const totalPrizes = state.prizes.length;

  const allInStock = state.prizes
    .map(function (p, idx) {
      return { p: p, idx: idx, weight: computeDrawWeight(p, totalPrizes) };
    })
    .filter(function (x) { return x.p.qty > 0 && x.weight > 0; });

  if (allInStock.length === 0) {
    return { ok: false, error: "Mohon maaf, stok seluruh hadiah di Posko " + state.posko + " telah habis." };
  }

  // ATURAN INTERNAL (TIDAK DITAMPILKAN DI WEB):
  // - OTP Belanja >= 100K : Hadiah urutan 1, 2, 3 DI-UNLOCK (semua hadiah bisa keluar).
  // - OTP Belanja < 100K  : Hadiah urutan 1, 2, 3 DIKUNCI (tidak bisa keluar; fallback jika hanya rank 1-3 yang tersisa).
  // - OTP TEST            : Simulasi penuh dari hadiah tersedia tanpa mengubah stok & tanpa dump pemenang.
  let pool = allInStock;
  if (!isTest && !isHighTier) {
    const regularOnly = allInStock.filter(function (x) { return x.p.rank > 3; });
    if (regularOnly.length > 0) {
      pool = regularOnly;
    }
  }

  const totalWeight = pool.reduce(function (s, x) { return s + x.weight; }, 0);
  let r = Math.random() * totalWeight;
  let chosen = pool[pool.length - 1];
  for (let i = 0; i < pool.length; i++) {
    r -= pool[i].weight;
    if (r <= 0) {
      chosen = pool[i];
      break;
    }
  }

  const nowStr = nowWibString();

  // MODE TEST: Tandai OTP TEST_USED (1x pakai), JANGAN kurangi stok & JANGAN catat di Data_Pemenang!
  if (isTest) {
    otpRec.sheet.getRange(otpRec.sheetRow, 7, 1, 4).setValues([
      ["TEST_USED", nowStr, "SIMULASI (TEST)", chosen.p.name + " (TEST)"]
    ]);

    if (otpRec.officerChatId) {
      sendTelegramMessage(
        otpRec.officerChatId,
        "🧪 *SIMULASI SPIN TEST SELESAI*\n\n" +
        "📍 Posko: *" + escapeMd(state.posko) + "*\n" +
        "🔑 Kode OTP Test: `" + otpRec.code + "`\n" +
        "🎁 Hasil Simulasi: *" + escapeMd(chosen.p.name) + "*\n\n" +
        "✅ Stok hadiah TIDAK berkurang & data pelanggan TIDAK dicatat di web/dump.",
        buildOfficerInlineMenu(state.posko)
      );
    }

    const cleanState = getLiveState(state.posko, false);
    return {
      ok: true,
      isTest: true,
      posko: state.posko,
      winIndex: chosen.idx,
      totalPrizes: cleanState.prizes.length,
      wonPrize: {
        rank: chosen.p.rank,
        sheetNo: String(chosen.p.rank),
        name: chosen.p.name,
        remainingQty: chosen.p.qty
      },
      maskedPhone: maskPhoneLast5(cleanPhone),
      state: cleanState
    };
  }

  // MODE ASLI (>=100K atau <100K):
  // 1) Tandai OTP langsung USED (1x pakai, atomik dalam LockService)
  otpRec.sheet.getRange(otpRec.sheetRow, 7, 1, 4).setValues([
    ["USED", nowStr, "'" + cleanPhone, chosen.p.name]
  ]);

  // 2) Kurangi stok persis di sel Posko & hadiah tersebut
  const poskoSheet = ss.getSheetByName(POSKO_SHEET_NAME);
  const newQty = Math.max(0, chosen.p.qty - 1);
  poskoSheet.getRange(chosen.p.sheetRow, chosen.p.sheetCol).setValue(newQty);

  // 3) Catat ke Data_Pemenang (termasuk Posko, OTP, Kategori, Petugas, Status Dokumentasi)
  const winnerSheet = ensureWinnerSheet(ss);
  const tierLabel = isHighTier ? "Belanja >= 100K" : "Belanja < 100K";
  winnerSheet.appendRow([
    nowStr,
    "'" + cleanPhone,
    chosen.p.rank,
    chosen.p.name,
    newQty,
    state.posko,
    "'" + otpRec.code,
    tierLabel,
    "'" + otpRec.officerPhone,
    "MENUNGGU FOTO",
    ""
  ]);

  // 4) Kirim notifikasi ke Telegram Petugas Posko untuk meminta FOTO DOKUMENTASI penyerahan hadiah!
  if (otpRec.officerChatId) {
    sendTelegramMessage(
      otpRec.officerChatId,
      "🎉 *HASIL SPIN PELANGGAN — POSKO " + escapeMd(state.posko) + "*\n\n" +
      "📱 No HP Pelanggan: `" + cleanPhone + "`\n" +
      "🎁 Hadiah Dimenangkan: *" + escapeMd(chosen.p.name) + "*\n" +
      "🔑 Kode OTP: `" + otpRec.code + "` (" + escapeMd(tierLabel) + ")\n" +
      "📦 Sisa Stok di Posko: *" + newQty + "*\n\n" +
      "📸 *MOHON KIRIM FOTO DOKUMENTASI*\n" +
      "Silakan langsung kirim *foto penyerahan hadiah* kepada pelanggan di chat ini sekarang untuk menyelesaikan pencatatan."
    );
  }

  const updatedState = getLiveState(state.posko, false);
  return {
    ok: true,
    isTest: false,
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

// ============================================================================
// TELEGRAM BOT WEBHOOK HANDLERS (CEK-IN, GENERATE OTP, FOTO DOKUMENTASI)
// ============================================================================
function handleTelegramWebhook(update) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  // A. Callback dari tombol Inline Menu (Generate OTP / Cek Stok / Cek-In)
  if (update.callback_query) {
    const cq = update.callback_query;
    const chatId = String(cq.message && cq.message.chat ? cq.message.chat.id : cq.from.id);
    const data = String(cq.data || "");
    const tgName = formatTgName(cq.from);
    answerCallbackQuery(cq.id);

    const officer = findOfficerByChatId(ss, chatId);
    if (!officer) {
      promptOfficerContactCheckin(chatId);
      return;
    }

    if (data === "gen:100k") {
      issueOtpForOfficer(ss, officer, ">=100K");
    } else if (data === "gen:under100k") {
      issueOtpForOfficer(ss, officer, "<100K");
    } else if (data === "gen:test") {
      issueOtpForOfficer(ss, officer, "TEST");
    } else if (data === "stock") {
      sendPoskoStockReport(ss, officer);
    } else if (data === "cekin") {
      recordOfficerCheckin(ss, officer, tgName);
      sendTelegramMessage(
        chatId,
        "✅ *CEK-IN BERHASIL!*\n\n" +
        "📍 Posko: *" + escapeMd(officer.posko) + "*\n" +
        "📱 No HP: `" + officer.phone + "`\n" +
        "🕒 Waktu: " + escapeMd(nowWibString()) + "\n\n" +
        "Silakan pilih jenis kode unik (OTP 6 digit) di bawah ini:",
        buildOfficerInlineMenu(officer.posko)
      );
    }
    return;
  }

  // B. Pesan biasa / Contact Share / Foto Dokumentasi
  const msg = update.message;
  if (!msg || !msg.chat) return;
  const chatId = String(msg.chat.id);
  const from = msg.from || {};
  const tgName = formatTgName(from);

  // B1. Petugas membagikan Kontak Telegram (Verifikasi Nomor HP saat Cek-In)
  if (msg.contact) {
    if (msg.contact.user_id && from.id && String(msg.contact.user_id) !== String(from.id)) {
      sendTelegramMessage(
        chatId,
        "⛔ *Kontak yang dibagikan bukan akun Telegram Anda sendiri.*\n\n" +
        "Pastikan Anda login dengan akun Telegram milik nomor petugas, lalu tekan tombol *📱 Cek-In Petugas (Verifikasi Nomor HP)* di bagian bawah layar (bukan lewat lampiran kontak).\n\n" +
        "ℹ️ Jika akun Telegram Anda memakai nomor berbeda, kirim Chat ID ini ke koordinator untuk dimasukkan ke tab `Petugas_Posko` kolom D:\n" +
        "Chat ID Anda: `" + chatId + "`",
        {
          keyboard: [[{ text: "📱 Cek-In Petugas (Verifikasi Nomor HP)", request_contact: true }]],
          resize_keyboard: true,
          one_time_keyboard: true
        }
      );
      return;
    }
    const sharedPhone = normalizePhoneID(msg.contact.phone_number);
    const officer = findOfficerByPhone(ss, sharedPhone);
    if (!officer) {
      sendTelegramMessage(
        chatId,
        "⛔ *Akses Ditolak*\n\n" +
        "Nomor Telegram Anda (`" + (sharedPhone || msg.contact.phone_number || "-") + "`) belum terdaftar sebagai petugas Posko aktif di tab `Petugas_Posko`.\n\n" +
        "ℹ️ Jika nomor Telegram Anda berbeda dengan nomor tugas, kirim Chat ID ini ke koordinator untuk dimasukkan ke tab `Petugas_Posko` kolom D:\n" +
        "Chat ID Anda: `" + chatId + "`",
        {
          keyboard: [[{ text: "📱 Cek-In Petugas (Verifikasi Nomor HP)", request_contact: true }]],
          resize_keyboard: true,
          one_time_keyboard: true
        }
      );
      return;
    }

    // Bind Chat ID + catat Cek-In di Petugas_Posko & Log_Cekin_Petugas
    officer.chatId = chatId;
    const officerSheet = ensureOfficerSheet(ss);
    officerSheet.getRange(officer.sheetRow, 4).setValue("'" + chatId);
    recordOfficerCheckin(ss, officer, tgName);
    SpreadsheetApp.flush();

    sendTelegramMessage(
      chatId,
      "🎉 *CEK-IN PETUGAS BERHASIL!*\n\n" +
      "Halo *" + escapeMd(tgName || officer.name) + "*!\n" +
      "📍 Posko Anda: *" + escapeMd(officer.posko) + "*\n" +
      "📱 Nomor Terverifikasi: `" + officer.phone + "`\n\n" +
      "Silakan pilih menu di bawah untuk generate kode unik 6 digit (berlaku 1x pakai):",
      { remove_keyboard: true }
    );
    sendTelegramMessage(
      chatId,
      "👇 *MENU PETUGAS POSKO " + escapeMd(officer.posko) + "*",
      buildOfficerInlineMenu(officer.posko)
    );
    return;
  }

  // B2. Petugas mengirim FOTO DOKUMENTASI penyerahan hadiah
  if ((msg.photo && msg.photo.length > 0) || (msg.document && msg.document.mime_type && msg.document.mime_type.indexOf("image/") === 0)) {
    const officer = findOfficerByChatId(ss, chatId);
    if (!officer) {
      promptOfficerContactCheckin(chatId);
      return;
    }
    const fileId = (msg.photo && msg.photo.length > 0)
      ? msg.photo[msg.photo.length - 1].file_id
      : msg.document.file_id;
    handleOfficerPhotoUpload(ss, officer, fileId);
    return;
  }

  // B3. Perintah teks (/start, /cekin, /menu, dll)
  const text = String(msg.text || "").trim().toLowerCase();
  const officer = findOfficerByChatId(ss, chatId);

  if (!officer) {
    if (/^(08|\+?628)\d{7,}$/.test(text.replace(/[\s-]/g, ""))) {
      sendTelegramMessage(
        chatId,
        "⚠️ *Jangan ketik nomor HP secara manual.*\n\n" +
        "Untuk keamanan verifikasi Telegram, silakan tekan tombol *📱 Cek-In Petugas (Verifikasi Nomor HP)* di bagian bawah layar lalu pilih *Bagikan Kontak*.\n\n" +
        "ℹ️ Jika akun Telegram Anda memakai nomor berbeda, kirim Chat ID ini ke koordinator untuk dimasukkan ke tab `Petugas_Posko` kolom D:\n" +
        "Chat ID Anda: `" + chatId + "`",
        {
          keyboard: [[{ text: "📱 Cek-In Petugas (Verifikasi Nomor HP)", request_contact: true }]],
          resize_keyboard: true,
          one_time_keyboard: true
        }
      );
      return;
    }
    promptOfficerContactCheckin(chatId);
    return;
  }

  if (text === "/start" || text === "/cekin" || text === "cekin" || text === "cek in") {
    recordOfficerCheckin(ss, officer, tgName);
    sendTelegramMessage(
      chatId,
      "✅ *CEK-IN PETUGAS — POSKO " + escapeMd(officer.posko) + "*\n\n" +
      "Halo *" + escapeMd(tgName || officer.name) + "*!\n" +
      "🕒 Cek-In tercatat: " + escapeMd(nowWibString()) + "\n\n" +
      "Pilih tombol di bawah untuk generate kode unik 6 digit (otomatis untuk Posko *" + escapeMd(officer.posko) + "*):",
      buildOfficerInlineMenu(officer.posko)
    );
    return;
  }

  // Pesan teks lainnya -> tampilkan menu cepat
  sendTelegramMessage(
    chatId,
    "📍 *POSKO " + escapeMd(officer.posko) + "*\nSilakan pilih aksi di bawah ini (atau kirim *foto* jika sedang melengkapi dokumentasi penyerahan hadiah):",
    buildOfficerInlineMenu(officer.posko)
  );
}

function findOfficerByPhone(ss, normPhone) {
  if (!normPhone) return null;
  const sh = ensureOfficerSheet(ss);
  const values = sh.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const posko = String(row[0] || "").trim();
    const phone = normalizePhoneID(row[1]);
    const status = String(row[4] || "").trim().toUpperCase();
    if (posko && phone && phone === normPhone && status === "AKTIF") {
      return {
        sheetRow: i + 1,
        posko: posko,
        normPosko: normalizePosko(posko),
        phone: phone,
        name: String(row[2] || "").trim(),
        chatId: String(row[3] || "").trim()
      };
    }
  }
  return null;
}

function findOfficerByChatId(ss, chatId) {
  const target = String(chatId || "").trim();
  if (!target) return null;
  const sh = ensureOfficerSheet(ss);
  const values = sh.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const posko = String(row[0] || "").trim();
    const rowChat = String(row[3] || "").trim();
    const status = String(row[4] || "").trim().toUpperCase();
    if (posko && rowChat === target && status === "AKTIF") {
      return {
        sheetRow: i + 1,
        posko: posko,
        normPosko: normalizePosko(posko),
        phone: normalizePhoneID(row[1]),
        name: String(row[2] || "").trim(),
        chatId: rowChat
      };
    }
  }
  return null;
}

function recordOfficerCheckin(ss, officer, tgName) {
  const nowStr = nowWibString();
  const officerSheet = ensureOfficerSheet(ss);
  officerSheet.getRange(officer.sheetRow, 6).setValue(nowStr);
  const checkinSheet = ensureCheckinSheet(ss);
  checkinSheet.appendRow([nowStr, officer.posko, "'" + officer.phone, tgName || officer.name, officer.chatId]);
}

function generateUnique6DigitOtp(otpSheet) {
  const values = otpSheet.getDataRange().getValues();
  const activeSet = {};
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][6] || "").toUpperCase() === "ACTIVE") {
      activeSet[String(values[i][0] || "").replace(/\D/g, "")] = true;
    }
  }
  for (let attempt = 0; attempt < 50; attempt++) {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    if (!activeSet[code]) return code;
  }
  return String(Math.floor(100000 + Math.random() * 900000));
}

function countPendingPhotosForPosko(ss, normPosko) {
  const winnerSheet = ensureWinnerSheet(ss);
  const values = winnerSheet.getDataRange().getValues();
  let count = 0;
  for (let i = 1; i < values.length; i++) {
    if (normalizePosko(values[i][5]) === normPosko && String(values[i][9] || "").trim().toUpperCase() === "MENUNGGU FOTO") {
      count++;
    }
  }
  return count;
}

function issueOtpForOfficer(ss, officer, tierCode) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  let code = "";
  try {
    const otpSheet = ensureOtpSheet(ss);
    code = generateUnique6DigitOtp(otpSheet);
    otpSheet.appendRow([
      "'" + code,
      officer.posko,
      tierCode,
      "'" + officer.phone,
      officer.chatId,
      nowWibString(),
      "ACTIVE",
      "",
      "",
      ""
    ]);
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }

  let tierDisplay = "Belanja < 100K";
  let extraNote = "Berlaku *1x pakai* untuk pelanggan di Posko *" + escapeMd(officer.posko) + "*.";
  if (tierCode === ">=100K") {
    tierDisplay = "Belanja ≥ 100K";
  } else if (tierCode === "TEST") {
    tierDisplay = "🧪 MODE TEST (Simulasi)";
    extraNote = "Mode uji coba: *TIDAK mengurangi stok* dan *TIDAK tercatat* di web / dump pemenang.";
  }

  const pendingCount = countPendingPhotosForPosko(ss, officer.normPosko);
  const pendingNote = (pendingCount > 0 && tierCode !== "TEST")
    ? "\n\n⚠️ _Pengingat: Ada " + pendingCount + " pemenang sebelumnya yang masih menunggu foto dokumentasi._"
    : "";

  sendTelegramMessage(
    officer.chatId,
    "✅ *KODE UNIK (OTP) BERHASIL DIBUAT*\n\n" +
    "📍 Posko: *" + escapeMd(officer.posko) + "*\n" +
    "🏷️ Kategori: *" + escapeMd(tierDisplay) + "*\n" +
    "🔑 Kode Unik (6 Digit): `" + code + "`\n\n" +
    "📌 " + extraNote + pendingNote,
    buildOfficerInlineMenu(officer.posko)
  );
}

function sendPoskoStockReport(ss, officer) {
  const state = getLiveState(officer.posko, false);
  if (!state.ok) {
    sendTelegramMessage(officer.chatId, "⚠️ " + state.error);
    return;
  }
  const lines = state.prizes.map(function (p) {
    return "• " + escapeMd(p.name) + ": *" + p.qty + "*";
  });
  const totalRem = state.prizes.reduce(function (s, p) { return s + p.qty; }, 0);
  const pending = countPendingPhotosForPosko(ss, officer.normPosko);

  sendTelegramMessage(
    officer.chatId,
    "📊 *SISA STOK POSKO " + escapeMd(officer.posko) + "*\n\n" +
    lines.join("\n") + "\n\n" +
    "📦 Total Sisa Hadiah: *" + totalRem + "*\n" +
    "🏆 Total Pemenang: *" + state.totalWinners + "*\n" +
    "📸 Menunggu Foto Dokumentasi: *" + pending + "*",
    buildOfficerInlineMenu(officer.posko)
  );
}

function handleOfficerPhotoUpload(ss, officer, fileId) {
  const winnerSheet = ensureWinnerSheet(ss);
  const values = winnerSheet.getDataRange().getValues();

  // Cari baris MENUNGGU FOTO paling lama untuk Posko ini (prioritaskan yang dibuat petugas ini)
  let targetRowIdx = -1;
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (normalizePosko(row[5]) === officer.normPosko && String(row[9] || "").trim().toUpperCase() === "MENUNGGU FOTO") {
      if (normalizePhoneID(row[8]) === officer.phone) {
        targetRowIdx = i;
        break;
      }
      if (targetRowIdx === -1) targetRowIdx = i;
    }
  }

  if (targetRowIdx === -1) {
    sendTelegramMessage(
      officer.chatId,
      "ℹ️ Saat ini tidak ada transaksi pemenang yang menunggu foto dokumentasi di Posko *" + escapeMd(officer.posko) + "*.",
      buildOfficerInlineMenu(officer.posko)
    );
    return;
  }

  const row = values[targetRowIdx];
  const custPhone = String(row[1] || "").replace(/\D/g, "");
  const prizeName = String(row[3] || "").trim();
  const otpCode = String(row[6] || "").replace(/\D/g, "");

  try {
    const fileUrl = saveTelegramPhotoToDrive(fileId, officer.posko, otpCode, custPhone);
    winnerSheet.getRange(targetRowIdx + 1, 10, 1, 2).setValues([["SELESAI", fileUrl]]);

    const stillPending = countPendingPhotosForPosko(ss, officer.normPosko);
    const nextHint = stillPending > 0
      ? "\n\n📸 Masih ada *" + stillPending + "* pemenang lagi yang menunggu foto. Silakan kirim foto berikutnya."
      : "\n\nSilakan generate OTP baru untuk pelanggan berikutnya 👇";

    sendTelegramMessage(
      officer.chatId,
      "✅ *FOTO DOKUMENTASI TERSIMPAN!*\n\n" +
      "📍 Posko: *" + escapeMd(officer.posko) + "*\n" +
      "📱 Pelanggan: `" + custPhone + "`\n" +
      "🎁 Hadiah: *" + escapeMd(prizeName) + "*\n" +
      "🔑 OTP: `" + otpCode + "`\n" +
      "🔗 Link Foto: " + fileUrl + nextHint,
      buildOfficerInlineMenu(officer.posko)
    );
  } catch (err) {
    sendTelegramMessage(
      officer.chatId,
      "⚠️ Gagal menyimpan foto ke Google Drive (" + escapeMd(err.message || String(err)) + "). Silakan kirim ulang foto atau pastikan izin Google Drive sudah aktif di Apps Script."
    );
  }
}

function getOrCreateDriveFolder(folderName, parentFolder) {
  const iter = parentFolder
    ? parentFolder.getFoldersByName(folderName)
    : DriveApp.getFoldersByName(folderName);
  if (iter.hasNext()) return iter.next();
  return parentFolder ? parentFolder.createFolder(folderName) : DriveApp.createFolder(folderName);
}

function saveTelegramPhotoToDrive(fileId, poskoName, otpCode, custPhone) {
  const token = getBotToken();
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN kosong");

  const metaRes = UrlFetchApp.fetch("https://api.telegram.org/bot" + token + "/getFile?file_id=" + encodeURIComponent(fileId));
  const metaJson = JSON.parse(metaRes.getContentText());
  if (!metaJson.ok || !metaJson.result || !metaJson.result.file_path) {
    throw new Error("Telegram getFile gagal");
  }

  const filePath = metaJson.result.file_path;
  const imgRes = UrlFetchApp.fetch("https://api.telegram.org/file/bot" + token + "/" + filePath);
  const blob = imgRes.getBlob();

  const stamp = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyyMMdd_HHmmss");
  const safePosko = String(poskoName || "POSKO").replace(/[^A-Za-z0-9_-]/g, "_");
  blob.setName(stamp + "_" + safePosko + "_OTP" + (otpCode || "000000") + "_" + (custPhone || "HP") + ".jpg");

  const rootFolder = getOrCreateDriveFolder(DRIVE_ROOT_FOLDER_NAME);
  const poskoFolder = getOrCreateDriveFolder(poskoName, rootFolder);
  const driveFile = poskoFolder.createFile(blob);
  try {
    driveFile.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (_) {}
  return driveFile.getUrl();
}

// ============================================================================
// TELEGRAM API WRAPPERS & UI KEYBOARDS
// ============================================================================
function promptOfficerContactCheckin(chatId) {
  sendTelegramMessage(
    chatId,
    "👋 *Selamat Datang di Bot Petugas*\n*TELKOMSEL PESTA G.A.R.U.T.*\n\n" +
    "Untuk keamanan, hanya nomor petugas Posko terdaftar yang bisa generate kode unik (OTP).\n\n" +
    "👇 Tekan tombol *📱 Cek-In Petugas* di bawah untuk verifikasi nomor HP Telegram Anda:",
    {
      keyboard: [[{ text: "📱 Cek-In Petugas (Verifikasi Nomor HP)", request_contact: true }]],
      resize_keyboard: true,
      one_time_keyboard: true
    }
  );
}

function buildOfficerInlineMenu(poskoName) {
  return {
    inline_keyboard: [
      [{ text: "🎟️ Generate OTP Belanja ≥ 100K", callback_data: "gen:100k" }],
      [{ text: "🎫 Generate OTP Belanja < 100K", callback_data: "gen:under100k" }],
      [{ text: "🧪 Generate OTP TEST (Simulasi)", callback_data: "gen:test" }],
      [
        { text: "📊 Cek Stok " + poskoName, callback_data: "stock" },
        { text: "🔄 Cek-In", callback_data: "cekin" }
      ]
    ]
  };
}

function sendTelegramMessage(chatId, text, replyMarkup) {
  const token = getBotToken();
  if (!token || !chatId) {
    recordTelegramDebug({ step: "send_skipped", hasToken: Boolean(token), hasChatId: Boolean(chatId) });
    return;
  }
  const body = {
    chat_id: String(chatId),
    text: text,
    parse_mode: "Markdown"
  };
  if (replyMarkup) body.reply_markup = replyMarkup;

  const url = "https://api.telegram.org/bot" + token + "/sendMessage";
  const res = UrlFetchApp.fetch(url, {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify(body),
    muteHttpExceptions: true
  });

  // Fallback otomatis ke plain text jika Telegram menolak format Markdown (misal nama akun mengandung simbol khusus)
  try {
    const parsed = JSON.parse(res.getContentText() || "{}");
    if (parsed.ok) {
      recordTelegramDebug({ step: "send_ok", code: res.getResponseCode() });
    } else {
      Logger.log("sendMessage Markdown failed, retrying plain text: " + res.getContentText());
      const fallbackBody = {
        chat_id: String(chatId),
        text: String(text || "").replace(/[*`]/g, "")
      };
      if (replyMarkup) fallbackBody.reply_markup = replyMarkup;
      const fbRes = UrlFetchApp.fetch(url, {
        method: "post",
        contentType: "application/json",
        payload: JSON.stringify(fallbackBody),
        muteHttpExceptions: true
      });
      const fbParsed = JSON.parse(fbRes.getContentText() || "{}");
      recordTelegramDebug({
        step: fbParsed.ok ? "send_fallback_ok" : "send_failed",
        code: fbRes.getResponseCode(),
        error: fbParsed.ok ? "" : (fbParsed.description || parsed.description || "unknown")
      });
    }
  } catch (parseErr) {
    recordTelegramDebug({ step: "send_parse_error", error: String(parseErr.message || parseErr) });
  }
}

function answerCallbackQuery(callbackQueryId) {
  const token = getBotToken();
  if (!token || !callbackQueryId) return;
  UrlFetchApp.fetch("https://api.telegram.org/bot" + token + "/answerCallbackQuery", {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify({ callback_query_id: callbackQueryId }),
    muteHttpExceptions: true
  });
}

function formatTgName(fromObj) {
  if (!fromObj) return "";
  return [fromObj.first_name || "", fromObj.last_name || ""].join(" ").trim() || fromObj.username || "";
}

function escapeMd(str) {
  return String(str || "").replace(/([_*`\[])/g, "\\$1");
}
