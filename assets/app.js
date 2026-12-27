/* Personal Health Dashboard — Pure Offline Vanilla JS */
(function () {
  "use strict";

  var ACTION_STORAGE_KEY = "justin_health_actions_v1";
  var SESSION_UNLOCK_KEY = "hd_session_aes_key_v1";
  var SYNC_GROUP_NAME = "garminRecoverySync";

  var state = {
    data: null,
    profiles: {},
    activeProfile: "justin",
    encryptedMode: false,
    activeTab: "overview",
    printExpanded: false,
    garminWindow: "recent_1y",
    monthlyMetric: "hours",
    treadmillView: "bucket",
    checkupFilters: {
      category: "all",
      keyword: "",
      abnormal: "all",
      direction: "all"
    },
    actionState: {},
    storageAvailable: true,
    storageErrorMsg: "",
    charts: {},
    syncCharts: [],
    garminRenderedFor: null,
    lastChartMobileMode: null,
    confirmResetActions: false,
    glossaryFilters: {
      category: "all",
      keyword: ""
    },
    glossaryReturn: null,
    glossaryReturnDismissed: false,
    glossaryIndex: null,
    activeModalTerm: null,
    unlockBound: false
  };

  function isMobileChartMode() {
    return !state.printExpanded && window.innerWidth <= 640;
  }

  function base64ToBytes(b64) {
    var bin = window.atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  function bytesToBase64(bytes) {
    var arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    var bin = "";
    for (var i = 0; i < arr.length; i++) {
      bin += String.fromCharCode(arr[i]);
    }
    return window.btoa(bin);
  }

  /* --------------------------------------------------------------------------
   * Helpers & Escaping
   * -------------------------------------------------------------------------- */
  function esc(val) {
    if (val === null || val === undefined) return "";
    return String(val)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /* Ensure zero half-width tilde in displayed text */
  function safeText(val, fallback) {
    if (val === null || val === undefined || val === "") {
      return fallback !== undefined ? fallback : "—";
    }
    return String(val).replace(/\u007e/g, " 至 ");
  }

  function isFiniteNum(v) {
    return typeof v === "number" && isFinite(v);
  }

  function toNum(v) {
    if (typeof v === "number" && isFinite(v)) return v;
    if (typeof v === "string" && v.trim() !== "") {
      var n = Number(v);
      if (isFinite(n)) return n;
    }
    return null;
  }

  function fmtNum(v, digits) {
    var n = toNum(v);
    if (n === null) return "—";
    if (digits === undefined) {
      if (Math.abs(n) >= 100) digits = 0;
      else if (Math.abs(n) >= 10) digits = 1;
      else digits = 2;
    }
    return n.toLocaleString("zh-Hant-TW", {
      minimumFractionDigits: 0,
      maximumFractionDigits: digits
    });
  }

  function fmtSignedNum(v, digits) {
    var n = toNum(v);
    if (n === null) return "不適用";
    var prefix = n > 0 ? "+" : "";
    return prefix + fmtNum(n, digits);
  }

  function fmtPct(v, digits) {
    var n = toNum(v);
    if (n === null) return "不適用";
    return fmtNum(n, digits === undefined ? 1 : digits) + "%";
  }

  function fmtSignedPct(v, baseNum) {
    if (baseNum === 0 || baseNum === null || baseNum === undefined) {
      if (toNum(v) === null) return "不適用";
    }
    var n = toNum(v);
    if (n === null) return "不適用";
    var prefix = n > 0 ? "+" : "";
    return prefix + fmtNum(n, 1) + "%";
  }

  function asArray(v) {
    return Array.isArray(v) ? v : [];
  }

  function byId(id) {
    return document.getElementById(id);
  }

  function getNested(obj, path, fallback) {
    var cur = obj;
    for (var i = 0; i < path.length; i++) {
      if (cur === null || cur === undefined || typeof cur !== "object") {
        return fallback;
      }
      cur = cur[path[i]];
    }
    return cur === undefined ? fallback : cur;
  }

  /* --------------------------------------------------------------------------
   * Status & Label Mapping (Always Color + Text)
   * -------------------------------------------------------------------------- */
  function abnormalMeta(flag) {
    var f = String(flag || "unknown").toLowerCase();
    if (f === "normal") return { cls: "badge-good", label: "● 正常", group: "normal" };
    if (f === "high") return { cls: "badge-bad", label: "▲ 偏高", group: "abnormal" };
    if (f === "low") return { cls: "badge-warn", label: "▼ 偏低", group: "abnormal" };
    if (f === "abnormal" || f === "abnormal_qualitative") {
      return { cls: "badge-bad", label: "! 異常", group: "abnormal" };
    }
    return { cls: "badge-neutral", label: "? 未知", group: "unknown" };
  }

  function directionMeta(dir) {
    var d = String(dir || "").toLowerCase();
    if (d === "improved" || d === "改善") return { cls: "badge-good", label: "↗ 改善", key: "改善" };
    if (d === "stable" || d === "flat" || d === "持平") return { cls: "badge-info", label: "→ 持平", key: "持平" };
    if (d === "worsened" || d === "worse" || d === "惡化") return { cls: "badge-bad", label: "↘ 惡化", key: "惡化" };
    return { cls: "badge-neutral", label: "— 無法判定", key: "無法判定" };
  }

  function severityMeta(sev) {
    var s = String(sev || "warning").toLowerCase();
    if (s === "high" || s === "critical" || s === "urgent" || s === "p0" || s === "高" || s === "緊急") {
      return { cls: "badge-bad", itemCls: "sev-high", label: "高優先就醫評估" };
    }
    if (s === "info" || s === "low" || s === "低" || s === "參考") {
      return { cls: "badge-info", itemCls: "sev-info", label: "追蹤參考" };
    }
    return { cls: "badge-warn", itemCls: "sev-warning", label: "建議複檢確認" };
  }

  function priorityMeta(p) {
    var v = String(p || "P2").toUpperCase();
    if (v === "P0") {
      return { code: "P0", cls: "badge-bad", cardCls: "prio-p0", title: "P0 醫療追蹤與複檢" };
    }
    if (v === "P1") {
      return { code: "P1", cls: "badge-info", cardCls: "prio-p1", title: "P1 有氧與 Zone 2 至 3、心肺、阻力與恢復" };
    }
    return { code: "P2", cls: "badge-teal", cardCls: "prio-p2", title: "P2 飲食、睡眠與壓力" };
  }

  function examStatusLabel(status) {
    var s = String(status || "missing").toLowerCase();
    if (s === "verified") return { cls: "badge-good", label: "已驗證" };
    if (s === "ambiguous") return { cls: "badge-warn", label: "日期不明確" };
    if (s === "conflicting") return { cls: "badge-bad", label: "日期矛盾" };
    return { cls: "badge-neutral", label: "日期缺漏" };
  }

  function getActionStorageKey() {
    if (!state.activeProfile || state.activeProfile === "justin") {
      return ACTION_STORAGE_KEY;
    }
    return state.activeProfile + "_health_actions_v1";
  }

  function hasGarminData(dataObj) {
    var d = dataObj || state.data;
    if (!d || typeof d !== "object") return false;
    if (d.has_garmin === false) return false;
    if (getNested(d, ["analysis_report", "has_garmin"]) === false) return false;
    var gs = d.garmin_summary;
    return Boolean(gs && typeof gs === "object" && Object.keys(gs).length > 0);
  }

  function getActiveSubjectName() {
    var d = state.data || {};
    return d.subject || getNested(d, ["analysis_report", "subject"]) || (state.activeProfile === "rosita" ? "Rosita" : "Justin");
  }

  /* --------------------------------------------------------------------------
   * localStorage (with strict try/catch fallback)
   * -------------------------------------------------------------------------- */
  function initActionStorage() {
    var testKey = "__justin_ls_test__";
    try {
      if (typeof window.localStorage === "undefined" || window.localStorage === null) {
        throw new Error("瀏覽器未提供 localStorage 物件");
      }
      window.localStorage.setItem(testKey, "1");
      var back = window.localStorage.getItem(testKey);
      window.localStorage.removeItem(testKey);
      if (back !== "1") throw new Error("localStorage 讀寫驗證失敗");
      state.storageAvailable = true;
      loadActionStorageForActiveProfile();
    } catch (err) {
      state.storageAvailable = false;
      state.storageErrorMsg = err && err.message ? err.message : "localStorage 存取受限";
      state.actionState = {};
    }
  }

  function loadActionStorageForActiveProfile() {
    if (!state.storageAvailable) {
      state.actionState = {};
      return;
    }
    try {
      var raw = window.localStorage.getItem(getActionStorageKey());
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          var clean = {};
          Object.keys(parsed).forEach(function (k) {
            clean[k] = Boolean(parsed[k]);
          });
          state.actionState = clean;
          return;
        }
      }
      state.actionState = {};
    } catch (err) {
      state.actionState = {};
    }
  }

  function saveActionStorage() {
    if (!state.storageAvailable) return;
    try {
      window.localStorage.setItem(getActionStorageKey(), JSON.stringify(state.actionState));
    } catch (err) {
      state.storageAvailable = false;
      state.storageErrorMsg = err && err.message ? err.message : "localStorage 寫入失敗";
      renderActionsTab();
    }
  }

  /* --------------------------------------------------------------------------
   * Data Extraction & Normalization (Defensive)
   * -------------------------------------------------------------------------- */
  function getGarminWindowObj(winKey) {
    var gs = state.data && state.data.garmin_summary;
    if (!gs || typeof gs !== "object") return null;
    if (gs.windows && gs.windows[winKey]) return gs.windows[winKey];
    if (gs[winKey]) return gs[winKey];
    return null;
  }

  function getOverviewDates() {
    var d = state.data || {};
    var c23 = d.checkup_2023 || {};
    var c26 = d.checkup_2026 || {};
    var arDates = getNested(d, ["analysis_report", "overview", "checkup_dates"], {}) || {};
    var prevDate = arDates.prev || c23.exam_date || null;
    var currDate = arDates.curr || c26.exam_date || null;
    var prevStatus = arDates.prev_status || c23.exam_date_status || (prevDate ? "verified" : "missing");
    var currStatus = arDates.curr_status || c26.exam_date_status || (currDate ? "verified" : "missing");
    var intervalDays = arDates.interval_days;
    if (!isFiniteNum(intervalDays) && prevDate && currDate && prevStatus === "verified" && currStatus === "verified") {
      var t1 = Date.parse(prevDate + "T00:00:00Z");
      var t2 = Date.parse(currDate + "T00:00:00Z");
      if (isFinite(t1) && isFinite(t2)) {
        intervalDays = Math.round((t2 - t1) / 86400000);
      }
    }
    var showGarmin = hasGarminData(d);
    var betweenWin = showGarmin ? getGarminWindowObj("between_checkups") : null;
    var disabledReason = "";
    if (showGarmin && betweenWin && betweenWin.enabled === false) {
      disabledReason = betweenWin.disabled_reason || "兩次體檢區間尚未啟用";
    } else if (prevStatus !== "verified" || currStatus !== "verified" || !prevDate || !currDate) {
      var reasons = [];
      if (prevStatus !== "verified" || !prevDate) reasons.push("2023 健檢日：" + examStatusLabel(prevStatus).label);
      if (currStatus !== "verified" || !currDate) reasons.push("2026 健檢日：" + examStatusLabel(currStatus).label);
      disabledReason = reasons.join("；") + "，因此暫不計算兩次體檢區間";
    }
    var prevLabel = arDates.prev_label || (prevDate ? ("2023 健檢（" + prevDate + "）") : "2023 健檢");
    var currLabel = arDates.curr_label || (currDate ? ("2026 健檢（" + currDate + "）") : "2026 健檢");
    return {
      prevDate: prevDate,
      currDate: currDate,
      prevLabel: prevLabel,
      currLabel: currLabel,
      prevStatus: prevStatus,
      currStatus: currStatus,
      prevNote: c23.exam_date_note || "",
      currNote: c26.exam_date_note || "",
      intervalDays: isFiniteNum(intervalDays) ? intervalDays : null,
      intervalNote: arDates.note || "",
      betweenEnabled: showGarmin ? Boolean(betweenWin ? betweenWin.enabled !== false : (!disabledReason)) : Boolean(!disabledReason),
      disabledReason: disabledReason || arDates.note || ""
    };
  }

  function buildCheckupComparisonData() {
    var d = state.data || {};
    var arComp = getNested(d, ["analysis_report", "checkup_comparison"], null);
    if (arComp && typeof arComp === "object") {
      return {
        comparable: asArray(arComp.comparable_items),
        singlePeriod: asArray(arComp.single_period_items),
        nonComparable: asArray(arComp.non_comparable_items),
        pendingReview: asArray(arComp.pending_review_items || arComp.needs_review_items)
      };
    }

    /* Defensive fallback when analysis_report.checkup_comparison is absent */
    var items23 = asArray(getNested(d, ["checkup_2023", "items"], []));
    var items26 = asArray(getNested(d, ["checkup_2026", "items"], []));
    var map23 = {};
    var map26 = {};
    var pending = [];

    items23.forEach(function (it) {
      if (it && it.item_key) map23[it.item_key] = it;
      if (it && it.needs_review) {
        pending.push({
          report_year: "前次健檢",
          item_key: it.item_key,
          original_name: it.original_name,
          value_raw: it.value_raw,
          source_images: asArray(it.source_images),
          review_reason: it.review_reason || "判讀待確認"
        });
      }
    });
    items26.forEach(function (it) {
      if (it && it.item_key) map26[it.item_key] = it;
      if (it && it.needs_review) {
        pending.push({
          report_year: "本次健檢",
          item_key: it.item_key,
          original_name: it.original_name,
          value_raw: it.value_raw,
          source_images: asArray(it.source_images),
          review_reason: it.review_reason || "判讀待確認"
        });
      }
    });

    var comparable = [];
    var singlePeriod = [];
    var nonComparable = [];
    var seen = {};

    Object.keys(map23).forEach(function (k) {
      seen[k] = true;
      var a = map23[k];
      var b = map26[k];
      if (!b) {
        singlePeriod.push({
          report_year: "前次健檢",
          item_key: k,
          category: a.category,
          original_name: a.original_name,
          value_raw: a.value_raw,
          unit: a.unit,
          ref_range_raw: a.ref_range_raw || a.ref_text,
          abnormal_flag: a.abnormal_flag,
          source_images: asArray(a.source_images)
        });
        return;
      }
      var sameUnit = (a.unit || "") === (b.unit || "");
      var bothExact = a.value_operator === "=" && b.value_operator === "=" && isFiniteNum(a.value_num) && isFiniteNum(b.value_num);
      var diff = (sameUnit && bothExact) ? (b.value_num - a.value_num) : null;
      var pct = (sameUnit && bothExact && a.value_num !== 0) ? ((b.value_num - a.value_num) / Math.abs(a.value_num) * 100) : null;
      if (!sameUnit) {
        nonComparable.push({
          item_key: k,
          category: b.category || a.category,
          original_name: b.original_name || a.original_name,
          prev_raw: (a.value_raw || "") + (a.unit ? " " + a.unit : ""),
          curr_raw: (b.value_raw || "") + (b.unit ? " " + b.unit : ""),
          reason: "兩期單位不一致，未直接換算比較"
        });
      }
      comparable.push({
        item_key: k,
        category: b.category || a.category,
        original_name: b.original_name || a.original_name,
        unit: b.unit || a.unit,
        prev_raw: a.value_raw,
        prev_num: a.value_operator === "=" ? toNum(a.value_num) : null,
        prev_operator: a.value_operator,
        prev_ref_raw: a.ref_range_raw || a.ref_text,
        prev_ref_low: toNum(a.ref_low),
        prev_ref_high: toNum(a.ref_high),
        prev_abnormal_flag: a.abnormal_flag,
        abnormal_2023: a.abnormal_flag,
        curr_raw: b.value_raw,
        curr_num: b.value_operator === "=" ? toNum(b.value_num) : null,
        curr_operator: b.value_operator,
        curr_ref_raw: b.ref_range_raw || b.ref_text,
        curr_ref_low: toNum(b.ref_low),
        curr_ref_high: toNum(b.ref_high),
        curr_abnormal_flag: b.abnormal_flag,
        abnormal_2026: b.abnormal_flag,
        diff: diff,
        pct_change: pct,
        direction: "無法判定",
        status_label: "待分析報告判定",
        pct_over_10_reviewed: false,
        source_images_prev: asArray(a.source_images),
        source_images_curr: asArray(b.source_images)
      });
    });

    Object.keys(map26).forEach(function (k) {
      if (seen[k]) return;
      var b = map26[k];
      singlePeriod.push({
        report_year: "本次健檢",
        item_key: k,
        category: b.category,
        original_name: b.original_name,
        value_raw: b.value_raw,
        unit: b.unit,
        ref_range_raw: b.ref_range_raw || b.ref_text,
        abnormal_flag: b.abnormal_flag,
        source_images: asArray(b.source_images)
      });
    });

    return {
      comparable: comparable,
      singlePeriod: singlePeriod,
      nonComparable: nonComparable,
      pendingReview: pending
    };
  }

  /* --------------------------------------------------------------------------
   * Header Metadata & Profile Switcher
   * -------------------------------------------------------------------------- */
  function updateProfileUi() {
    var d = state.data || {};
    var subject = getActiveSubjectName();
    var showGarmin = hasGarminData(d);
    var titleText = subject + " 個人健康數據追蹤報告";
    document.title = titleText;

    var titleEl = byId("site-title");
    if (titleEl) titleEl.textContent = titleText;

    var footBrand = byId("footer-brand");
    if (footBrand) {
      var modeLabel = state.encryptedMode ? "加密發布版" : "離線版";
      footBrand.textContent = titleText + "（" + modeLabel + "）｜本報告僅供個人健康數據追蹤參考，非醫療診斷";
    }

    /* Configure visible tabs & numbering (6 tabs with Garmin, 4 tabs without) */
    var tabDefs = showGarmin
      ? [
          ["overview", "1. 總覽"],
          ["checkup", "2. 健檢比較"],
          ["garmin", "3. Garmin 成果"],
          ["correlations", "4. 關聯解讀"],
          ["actions", "5. 行動清單"],
          ["glossary", "6. 專有名詞解釋"]
        ]
      : [
          ["overview", "1. 總覽"],
          ["checkup", "2. 健檢比較"],
          ["actions", "3. 行動清單"],
          ["glossary", "4. 專有名詞解釋"]
        ];
    var visibleMap = {};
    tabDefs.forEach(function (pair) {
      visibleMap[pair[0]] = pair[1];
      TAB_DISPLAY_NAMES[pair[0]] = pair[1];
    });

    document.querySelectorAll(".tab-btn").forEach(function (btn) {
      var key = btn.getAttribute("data-tab");
      var lbl = visibleMap[key];
      if (lbl) {
        btn.classList.remove("is-profile-hidden");
        btn.textContent = lbl;
      } else {
        btn.classList.add("is-profile-hidden");
      }
    });
    document.querySelectorAll(".tab-panel").forEach(function (panel) {
      var key = panel.getAttribute("data-panel");
      var lbl = visibleMap[key];
      if (lbl) {
        panel.classList.remove("is-profile-hidden");
        var h2 = panel.querySelector(".section-print-header h2");
        if (h2) h2.textContent = lbl;
      } else {
        panel.classList.add("is-profile-hidden");
      }
    });

    var printInfoSpan = document.querySelector("#print-mode-banner .print-mode-info span");
    if (printInfoSpan) {
      var printScopeText = showGarmin ? ("全部 " + tabDefs.length + " 個分頁與圖表") : ("全部 " + tabDefs.length + " 個分頁");
      printInfoSpan.textContent = "下方已展開" + printScopeText + "。請點選「立即列印／另存 PDF」或使用瀏覽器列印快捷鍵（Ctrl+P ／ Cmd+P），目的地選擇「另存為 PDF」，建議勾選「背景圖形」。";
    }
  }

  function renderProfileSwitcher() {
    var wrap = byId("profile-switcher");
    if (!wrap) return;
    var keys = Object.keys(state.profiles || {});
    if (keys.length <= 1) {
      wrap.hidden = true;
      wrap.innerHTML = "";
      return;
    }
    var html = "";
    keys.forEach(function (k) {
      var pObj = state.profiles[k] || {};
      var label = pObj.subject || getNested(pObj, ["analysis_report", "subject"]) || k;
      var active = k === state.activeProfile ? " is-active" : "";
      html += '<button type="button" class="profile-btn' + active + '" data-profile="' + esc(k) + '" aria-pressed="' + (k === state.activeProfile ? "true" : "false") + '">' + esc(label) + '</button>';
    });
    wrap.innerHTML = html;
    wrap.hidden = false;
    wrap.querySelectorAll(".profile-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var nextKey = btn.getAttribute("data-profile");
        if (nextKey && nextKey !== state.activeProfile) {
          switchProfile(nextKey);
        }
      });
    });
  }

  function switchProfile(profileKey) {
    if (!state.profiles[profileKey]) return;
    closeTermModal({ keepHistory: true, skipFocus: true });
    if (state.printExpanded) {
      setPrintExpanded(false);
    }
    disposeAllGarminCharts();
    state.activeProfile = profileKey;
    state.data = state.profiles[profileKey];
    state.garminWindow = "recent_1y";
    state.garminRenderedFor = null;
    state.lastChartMobileMode = null;
    state.checkupFilters = { category: "all", keyword: "", abnormal: "all", direction: "all" };
    state.glossaryFilters = { category: "all", keyword: "" };
    state.glossaryReturn = null;
    state.glossaryReturnDismissed = false;
    state.confirmResetActions = false;
    updateGlossaryFloatingReturn();
    loadActionStorageForActiveProfile();

    updateProfileUi();
    renderProfileSwitcher();
    renderHeaderMeta();
    buildGlossaryIndex();
    renderOverviewTab();
    renderCheckupTab();
    if (hasGarminData(state.data)) {
      renderGarminTab();
      renderCorrelationsTab();
    } else {
      var gEl = byId("garmin-content");
      var cEl = byId("correlations-content");
      if (gEl) gEl.innerHTML = "";
      if (cEl) cEl.innerHTML = "";
    }
    renderActionsTab();
    renderGlossaryTab();
    switchTab("overview");
    setTimeout(updateTabNavScrollHints, 60);
  }

  function renderHeaderMeta() {
    var d = state.data || {};
    var showGarmin = hasGarminData(d);
    var gen = d.generated_at || getNested(d, ["analysis_report", "generated_at"]) || getNested(d, ["garmin_summary", "generated_at"]) || "未標註";
    var dates = getOverviewDates();
    var checkupStr = (dates.prevDate && dates.currDate)
      ? (dates.prevLabel + " 至 " + dates.currLabel)
      : "待確認體檢日期";
    var metaEl = byId("header-meta");
    if (metaEl) {
      if (showGarmin) {
        var r1 = getGarminWindowObj("recent_1y");
        var rRange = (r1 && r1.start_date && r1.end_date) ? (r1.start_date + " 至 " + r1.end_date) : "尚未載入";
        metaEl.textContent = "資料產生時間：" + safeText(gen) + "｜健檢涵蓋：" + checkupStr + "｜Garmin 近一年：" + rRange;
      } else {
        metaEl.textContent = "資料產生時間：" + safeText(gen) + "｜健檢涵蓋：" + checkupStr + "｜僅兩期健檢比較（無穿戴裝置資料）";
      }
    }
    var footEl = byId("footer-meta");
    if (footEl) {
      if (showGarmin) {
        var ver = (window.echarts && window.echarts.version) ? window.echarts.version : "5";
        footEl.textContent = "圖表引擎：Apache ECharts " + ver + "（本地離線授權）｜無執行期外連";
      } else {
        footEl.textContent = "本受檢者僅含兩期健檢比較｜無執行期外連";
      }
    }
  }

  /* --------------------------------------------------------------------------
   * Tab 1: Overview
   * -------------------------------------------------------------------------- */
  function renderWindowMiniSummary(title, winObj, disabledReason) {
    if (!winObj || winObj.enabled === false) {
      return (
        '<div class="window-compare-col">' +
          '<div class="window-compare-head">' +
            '<strong>' + esc(title) + '</strong>' +
            '<span class="badge badge-warn">停用</span>' +
          '</div>' +
          '<div class="notice notice-warn" style="margin-bottom:0">' +
            '<div class="notice-title">無法計算此區間</div>' +
            '<div>' + esc(safeText((winObj && winObj.disabled_reason) || disabledReason, "體檢日期尚未完全驗證")) + '</div>' +
          '</div>' +
        '</div>'
      );
    }
    var act = winObj.activity_summary || {};
    var rec = winObj.recovery_and_health || {};
    var zip = winObj.zip_metrics || {};
    var period = winObj.range_note || ((winObj.start_date && winObj.end_date) ? (winObj.start_date + " 至 " + winObj.end_date) : "—");
    var fg = winObj.front_gap_summary;
    var fgHtml = fg
      ? '<div class="item-name-sub" style="margin-top:8px; color:var(--warn);"><strong>覆蓋提醒：</strong>' + esc(safeText(fg.start_date)) + ' 至 ' + esc(safeText(fg.end_date)) + ' 共 ' + esc(fmtNum(fg.days, 0)) + ' 天（' + esc(fmtPct(fg.pct_of_window, 1)) + '）無 Garmin DB 紀錄</div>'
      : '';
    var movingHrs = isFiniteNum(act.total_moving_hours) ? fmtNum(act.total_moving_hours, 1) + " 小時" : (isFiniteNum(act.total_moving_sec) ? fmtNum(act.total_moving_sec / 3600, 1) + " 小時" : "—");
    var distKm = isFiniteNum(act.total_distance_km) ? fmtNum(act.total_distance_km, 1) + " km" : "—";
    var totalCnt = act.total_count !== undefined ? act.total_count : act.total_activities;
    var rhrVal = getNested(rec, ["rhr_bpm", "avg"], getNested(rec, ["rhr", "avg"], getNested(rec, ["resting_hr", "avg"])));
    var rhrAvg = isFiniteNum(rhrVal) ? fmtNum(rhrVal, 1) + " bpm" : "—";
    var hrvVal = getNested(rec, ["hrv", "last_night_avg_ms", "avg"], getNested(rec, ["hrv", "last_night_avg"]));
    var hrvAvg = isFiniteNum(hrvVal) ? fmtNum(hrvVal, 1) + " ms" : "—";
    var sleepVal = getNested(rec, ["sleep", "total_hours", "avg"], getNested(rec, ["sleep", "avg_hours"]));
    var sleepAvg = isFiniteNum(sleepVal) ? fmtNum(sleepVal, 2) + " 小時" : "—";
    var vo2Recs = asArray(getNested(zip, ["vo2_max", "records"], []));
    var vo2Last = getNested(zip, ["vo2_max", "latest_value"], vo2Recs.length ? vo2Recs[vo2Recs.length - 1].vo2_max : getNested(zip, ["vo2_max", "stats", "avg"]));
    var vo2Val = isFiniteNum(vo2Last) ? fmtNum(vo2Last, 1) : "—";
    var freqRaw = act.weekly_frequency_all_weeks !== undefined ? act.weekly_frequency_all_weeks : (act.avg_sessions_per_week_all !== undefined ? act.avg_sessions_per_week_all : act.sessions_per_week);
    var freq = isFiniteNum(freqRaw) ? fmtNum(freqRaw, 2) + " 次／週" : "—";

    return (
      '<div class="window-compare-col">' +
        '<div class="window-compare-head">' +
          '<strong>' + esc(title) + '</strong>' +
          '<span class="badge badge-info">' + esc(period) + '</span>' +
        '</div>' +
        '<div class="mini-stat-grid">' +
          '<div class="mini-stat"><div class="mini-stat-label">總活動次數</div><div class="mini-stat-val">' + esc(fmtNum(totalCnt, 0)) + ' 次</div></div>' +
          '<div class="mini-stat"><div class="mini-stat-label">運動日數</div><div class="mini-stat-val">' + esc(fmtNum(act.active_days, 0)) + ' 天</div></div>' +
          '<div class="mini-stat"><div class="mini-stat-label">總移動時數</div><div class="mini-stat-val">' + esc(movingHrs) + '</div></div>' +
          '<div class="mini-stat"><div class="mini-stat-label">總距離</div><div class="mini-stat-val">' + esc(distKm) + '</div></div>' +
          '<div class="mini-stat"><div class="mini-stat-label">每週頻率</div><div class="mini-stat-val">' + esc(freq) + '</div></div>' +
          '<div class="mini-stat"><div class="mini-stat-label">靜止心率平均</div><div class="mini-stat-val">' + esc(rhrAvg) + '</div></div>' +
          '<div class="mini-stat"><div class="mini-stat-label">HRV（昨夜平均）</div><div class="mini-stat-val">' + esc(hrvAvg) + '</div></div>' +
          '<div class="mini-stat"><div class="mini-stat-label">睡眠時長／VO2 Max</div><div class="mini-stat-val">' + esc(sleepAvg) + ' ／ ' + esc(vo2Val) + '</div></div>' +
        '</div>' +
        fgHtml +
      '</div>'
    );
  }

  function renderOverviewTab() {
    var root = byId("overview-content");
    if (!root) return;
    var d = state.data || {};
    var ov = getNested(d, ["analysis_report", "overview"], {}) || {};
    var dates = getOverviewDates();
    var pStat = examStatusLabel(dates.prevStatus);
    var cStat = examStatusLabel(dates.currStatus);

    var html = "";

    /* 0. Data Sources & Coverage Disclosure Card (dynamic, no hardcoded legacy text) */
    var dsc = ov.data_sources_and_coverage;
    if (dsc && typeof dsc === "object") {
      var dscLabels = {
        checkup_scope: "健檢報告範圍與影像數",
        folder_year_discrepancy: "健檢日期核對說明",
        non_subject_exclusion: "資料篩選與排除說明",
        checkup_page_gaps: "健檢報告缺頁與待補項目",
        garmin_coverage_gaps: "Garmin 覆蓋缺口與截止日",
        wearable_scope: "穿戴裝置資料涵蓋說明"
      };
      var dscEntries = [];
      Object.keys(dsc).forEach(function (k) {
        if (dsc[k]) {
          dscEntries.push({
            title: dscLabels[k] || k,
            text: dsc[k]
          });
        }
      });
      if (dscEntries.length > 0) {
        html += '<div class="card disclosure-card">';
        html += '  <div class="card-header" style="margin-bottom:10px">';
        html += '    <div><h3 class="card-title">資料來源與涵蓋說明（閱讀報告前請先確認）</h3><p class="card-subtitle">全站一律以報告原文「實際體檢日」為主標籤，並如實揭露報告缺頁與穿戴裝置覆蓋缺口。</p></div>';
        html += '    <span class="badge badge-warn">重要資料邊界</span>';
        html += '  </div>';
        html += '  <div class="grid-2 disclosure-grid">';
        dscEntries.forEach(function (ent, idx) {
          html += '    <div class="disclosure-item"><strong>' + (idx + 1) + '. ' + esc(ent.title) + '</strong><p>' + esc(safeText(ent.text)) + '</p></div>';
        });
        html += '  </div>';
        html += '</div>';
      }
    }

    /* 1. Checkup dates & interval KPI row */
    html += '<div class="grid-3" style="margin-bottom:16px">';
    html += '<div class="kpi-card">';
    html += '  <div class="kpi-label">' + esc(dates.prevLabel) + '</div>';
    html += '  <div class="kpi-value">' + esc(safeText(dates.prevDate, "待確認")) + '</div>';
    html += '  <div class="kpi-sub"><span class="badge ' + pStat.cls + '">' + esc(pStat.label) + '</span> ' + esc(safeText(dates.prevNote, "")) + '</div>';
    html += '</div>';

    html += '<div class="kpi-card">';
    html += '  <div class="kpi-label">' + esc(dates.currLabel) + '</div>';
    html += '  <div class="kpi-value">' + esc(safeText(dates.currDate, "待確認")) + '</div>';
    html += '  <div class="kpi-sub"><span class="badge ' + cStat.cls + '">' + esc(cStat.label) + '</span> ' + esc(safeText(dates.currNote, "")) + '</div>';
    html += '</div>';

    html += '<div class="kpi-card">';
    html += '  <div class="kpi-label">兩次體檢間隔天數</div>';
    if (dates.intervalDays !== null && dates.betweenEnabled) {
      html += '  <div class="kpi-value">' + esc(fmtNum(dates.intervalDays, 0)) + ' 天</div>';
      var okBadge = hasGarminData(d) ? "區間比較已啟用" : "兩期日期已驗證";
      html += '  <div class="kpi-sub"><span class="badge badge-good">' + okBadge + '</span> ' + esc(safeText(dates.intervalNote, "")) + '</div>';
    } else {
      html += '  <div class="kpi-value">暫不計算</div>';
      html += '  <div class="kpi-sub"><span class="badge badge-warn">區間已停用</span> ' + esc(safeText(dates.disabledReason, "日期未完整驗證")) + '</div>';
    }
    html += '</div>';
    html += '</div>';

    /* 2. Medical Alerts */
    var alerts = asArray(ov.medical_alerts);
    html += '<div class="section-heading"><h3>異常與就醫評估提示</h3></div>';
    if (alerts.length > 0) {
      html += '<div class="card" style="border-color:var(--bad-border); background:#fffafa;">';
      html += '<div class="alert-list">';
      alerts.forEach(function (al) {
        if (typeof al === "string") {
          html += '<div class="alert-item"><div class="alert-item-head"><span class="badge badge-warn">提醒</span><span>' + esc(safeText(al)) + '</span></div></div>';
          return;
        }
        var sm = severityMeta(al.severity);
        html += '<div class="alert-item ' + sm.itemCls + '">';
        html += '  <div class="alert-item-head">';
        html += '    <span class="badge ' + sm.cls + '">' + esc(sm.label) + '</span>';
        html += '    <span>' + esc(safeText(al.title, "追蹤提醒")) + '</span>';
        if (al.source_ref) {
          html += '    <span class="badge badge-neutral">圖號 ' + esc(safeText(al.source_ref)) + '</span>';
        }
        html += '  </div>';
        if (al.detail) html += '  <p class="alert-item-body">' + esc(safeText(al.detail)) + '</p>';
        if (al.action) html += '  <p class="alert-item-body" style="margin-top:4px;"><strong>建議追蹤：</strong>' + esc(safeText(al.action)) + '</p>';
        html += '</div>';
      });
      html += '</div></div>';
    } else {
      html += '<div class="notice notice-neutral"><div class="notice-title">目前無高優先警示項目</div><div>仍請於「健檢比較」分頁逐項確認異常標記與待確認項目，非醫療診斷。</div></div>';
    }

    /* 3. Key Changes */
    var keyChanges = asArray(ov.key_changes);
    html += '<div class="section-heading"><h3>關鍵健康指標變化</h3></div>';
    if (keyChanges.length > 0) {
      html += '<div class="grid-auto-card">';
      keyChanges.forEach(function (kc) {
        var dm = directionMeta(kc.direction);
        var am = abnormalMeta(kc.abnormal_flag);
        var prevTxt = safeText(kc.prev_value_raw !== undefined ? kc.prev_value_raw : kc.prev_raw);
        var currTxt = safeText(kc.curr_value_raw !== undefined ? kc.curr_value_raw : kc.curr_raw);
        var diffTxt = isFiniteNum(toNum(kc.diff)) ? fmtSignedNum(kc.diff, 2) : safeText(kc.diff, "不適用");
        var pctTxt = fmtSignedPct(kc.pct_change, toNum(kc.prev_value_num !== undefined ? kc.prev_value_num : kc.prev_num));

        html += '<div class="change-card">';
        html += '  <div class="change-card-head">';
        html += '    <div>';
        html += '      <div class="change-card-title">' + esc(safeText(kc.label || kc.original_name || kc.item_key)) + '</div>';
        if (kc.category) html += '      <div class="change-card-cat">' + esc(safeText(kc.category)) + '</div>';
        html += '    </div>';
        html += '    <span class="badge ' + am.cls + '">' + esc(am.label) + '</span>';
        html += '  </div>';
        html += '  <div class="change-values">';
        html += '    <span class="change-prev num">' + esc(prevTxt) + '</span>';
        html += '    <span class="change-arrow">→</span>';
        html += '    <span class="change-curr num">' + esc(currTxt) + '</span>';
        if (kc.unit) html += '    <span class="change-unit">' + esc(safeText(kc.unit)) + '</span>';
        html += '  </div>';
        html += '  <div class="change-meta">';
        html += '    <span class="badge ' + dm.cls + '">' + esc(safeText(kc.status_label || dm.label)) + '</span>';
        html += '    <span class="num">差值：' + esc(diffTxt) + '</span>';
        html += '    <span class="num">變化率：' + esc(pctTxt) + '</span>';
        html += '  </div>';
        if (kc.note) {
          html += '  <div class="item-name-sub">' + esc(safeText(kc.note)) + '</div>';
        }
        html += '</div>';
      });
      html += '</div>';
    } else {
      html += '<div class="notice notice-neutral">尚未提供關鍵變化摘要。</div>';
    }

    /* 4. Garmin Summary side-by-side (only when subject has Garmin data) */
    if (hasGarminData(d)) {
      html += '<div class="section-heading"><h3>運動與恢復成果摘要（近一年 vs 體檢區間）</h3></div>';
      html += '<div class="card"><div class="grid-2">';
      html += renderWindowMiniSummary("近一年（365 天）", getGarminWindowObj("recent_1y"), "尚未載入近一年 Garmin 摘要");
      html += renderWindowMiniSummary("兩次體檢區間", getGarminWindowObj("between_checkups"), dates.disabledReason);
      html += '</div></div>';
    }

    /* 5. Priority 3 Actions */
    var prioActions = asArray(ov.priority_actions);
    if (prioActions.length === 0) {
      prioActions = asArray(getNested(d, ["analysis_report", "action_plan"], [])).slice(0, 3);
    }
    html += '<div class="section-heading"><h3>優先三項行動</h3></div>';
    if (prioActions.length > 0) {
      html += '<div class="grid-3">';
      prioActions.slice(0, 3).forEach(function (act) {
        var pm = priorityMeta(act.priority);
        var targetId = act.action_id || act.id || "";
        html += '<div class="priority-preview-card ' + pm.cardCls + '">';
        html += '  <div><span class="badge ' + pm.cls + '">' + esc(pm.code) + '</span></div>';
        html += '  <div class="card-title" style="font-size:0.98rem;">' + esc(safeText(act.title)) + '</div>';
        html += '  <div style="font-size:0.86rem; color:var(--text-secondary);">' + esc(safeText(act.summary || act.rationale)) + '</div>';
        if (act.target || act.measurable_target) {
          html += '  <div class="item-name-sub"><strong>目標：</strong>' + esc(safeText(act.target || act.measurable_target)) + '</div>';
        }
        html += '  <div class="priority-preview-footer">';
        html += '    <button type="button" class="btn btn-secondary btn-sm js-jump-action" data-action-id="' + esc(targetId) + '">前往行動清單 →</button>';
        html += '  </div>';
        html += '</div>';
      });
      html += '</div>';
    } else {
      html += '<div class="notice notice-neutral">尚未設定優先行動卡片。</div>';
    }

    root.innerHTML = html;
    linkifyGlossaryTerms(root);

    root.querySelectorAll(".js-jump-action").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var aid = btn.getAttribute("data-action-id");
        switchTab("actions");
        if (aid) {
          setTimeout(function () {
            var target = document.querySelector('[data-action-item-id="' + aid.replace(/"/g, "") + '"]');
            if (target) {
              target.scrollIntoView({ behavior: "smooth", block: "center" });
              target.classList.add("is-highlight");
              setTimeout(function () { target.classList.remove("is-highlight"); }, 1800);
            }
          }, 80);
        }
      });
    });
  }

  /* --------------------------------------------------------------------------
   * Tab 2: Checkup Comparison + Pure SVG Reference Range Bar
   * -------------------------------------------------------------------------- */
  function renderRangeBarSvg(row) {
    var refLow = toNum(row.curr_ref_low !== undefined ? row.curr_ref_low : row.ref_low);
    var refHigh = toNum(row.curr_ref_high !== undefined ? row.curr_ref_high : row.ref_high);
    if (refLow === null && refHigh === null) {
      refLow = toNum(row.prev_ref_low);
      refHigh = toNum(row.prev_ref_high);
    }
    var vPrev = (row.prev_operator && row.prev_operator !== "=") ? null : toNum(row.prev_num);
    var vCurr = (row.curr_operator && row.curr_operator !== "=") ? null : toNum(row.curr_num);

    if ((refLow === null && refHigh === null) || (vPrev === null && vCurr === null)) {
      return '<span class="range-bar-na">定性／無數值區間</span>';
    }

    var pts = [];
    if (refLow !== null) pts.push(refLow);
    if (refHigh !== null) pts.push(refHigh);
    if (vPrev !== null) pts.push(vPrev);
    if (vCurr !== null) pts.push(vCurr);

    var minV = Math.min.apply(null, pts);
    var maxV = Math.max.apply(null, pts);
    var span = maxV - minV;
    if (span <= 0) span = Math.abs(maxV) * 0.4 || 10;
    var pad = span * 0.16;
    var domainMin = minV - pad;
    var domainMax = maxV + pad;
    if (refLow !== null && refLow >= 0 && domainMin < 0 && minV >= 0) {
      domainMin = 0;
    }
    var totalSpan = domainMax - domainMin || 1;

    var W = 172;
    var xLeft = 8;
    var xRight = 164;
    var trackW = xRight - xLeft;
    function mapX(val) {
      var r = (val - domainMin) / totalSpan;
      if (r < 0) r = 0;
      if (r > 1) r = 1;
      return xLeft + r * trackW;
    }

    var safeX1 = refLow !== null ? mapX(refLow) : xLeft;
    var safeX2 = refHigh !== null ? mapX(refHigh) : xRight;
    if (safeX2 < safeX1) {
      var tmp = safeX1; safeX1 = safeX2; safeX2 = tmp;
    }
    var safeW = Math.max(2, safeX2 - safeX1);

    var svg = '<div class="range-bar-wrap">';
    svg += '<svg class="range-bar-svg" viewBox="0 0 ' + W + ' 36" role="img" aria-label="參考區間視覺條">';
    /* Background out-of-range track */
    svg += '<rect x="' + xLeft + '" y="14" width="' + trackW + '" height="8" rx="4" fill="#fee2e2" stroke="#fca5a5" stroke-width="0.6" />';
    /* Normal reference band */
    svg += '<rect x="' + safeX1.toFixed(1) + '" y="14" width="' + safeW.toFixed(1) + '" height="8" rx="3" fill="#bbf7d0" stroke="#4ade80" stroke-width="0.6" />';

    /* Reference ticks */
    if (refLow !== null) {
      svg += '<line x1="' + mapX(refLow).toFixed(1) + '" y1="11" x2="' + mapX(refLow).toFixed(1) + '" y2="25" stroke="#15803d" stroke-width="1.2" />';
    }
    if (refHigh !== null) {
      svg += '<line x1="' + mapX(refHigh).toFixed(1) + '" y1="11" x2="' + mapX(refHigh).toFixed(1) + '" y2="25" stroke="#15803d" stroke-width="1.2" />';
    }

    /* Connecting line between prev and curr */
    if (vPrev !== null && vCurr !== null) {
      svg += '<line x1="' + mapX(vPrev).toFixed(1) + '" y1="18" x2="' + mapX(vCurr).toFixed(1) + '" y2="18" stroke="#334155" stroke-width="1.5" stroke-dasharray="2,2" />';
    }

    /* Previous marker (hollow circle) */
    if (vPrev !== null) {
      var px = mapX(vPrev).toFixed(1);
      svg += '<circle cx="' + px + '" cy="18" r="4.5" fill="#ffffff" stroke="#475569" stroke-width="2"><title>前次：' + esc(fmtNum(vPrev, 2)) + '</title></circle>';
      svg += '<text x="' + px + '" y="9" text-anchor="middle" font-size="8" fill="#475569">前</text>';
    }

    /* Current marker (solid dot colored by abnormal flag) */
    if (vCurr !== null) {
      var cx = mapX(vCurr).toFixed(1);
      var ab = String(row.abnormal_2026 || row.curr_abnormal_flag || "normal").toLowerCase();
      var fill = "#15803d";
      if (ab === "high" || ab === "abnormal" || ab === "abnormal_qualitative") fill = "#b91c1c";
      else if (ab === "low") fill = "#b45309";
      else if (ab === "unknown") fill = "#475569";
      svg += '<circle cx="' + cx + '" cy="18" r="5" fill="' + fill + '" stroke="#ffffff" stroke-width="1.4"><title>本次：' + esc(fmtNum(vCurr, 2)) + '</title></circle>';
      svg += '<text x="' + cx + '" y="34" text-anchor="middle" font-size="8" font-weight="bold" fill="' + fill + '">今</text>';
    }

    svg += '</svg>';
    var loLbl = refLow !== null ? fmtNum(refLow, 1) : "無下限";
    var hiLbl = refHigh !== null ? fmtNum(refHigh, 1) : "無上限";
    svg += '<div class="range-bar-legend"><span>下限 ' + esc(loLbl) + '</span><span>上限 ' + esc(hiLbl) + '</span></div>';
    svg += '</div>';
    return svg;
  }

  function renderCheckupTab() {
    var root = byId("checkup-content");
    if (!root) return;
    var comp = buildCheckupComparisonData();

    /* Collect unique categories */
    var catSet = {};
    comp.comparable.forEach(function (r) { if (r.category) catSet[r.category] = true; });
    comp.singlePeriod.forEach(function (r) { if (r.category) catSet[r.category] = true; });
    var categories = Object.keys(catSet).sort();

    var dates = getOverviewDates();
    var html = "";
    /* Filter bar */
    html += '<div class="filter-bar no-print">';
    html += '  <div class="filter-field">';
    html += '    <label for="flt-cat">科別</label>';
    html += '    <select id="flt-cat"><option value="all">全部科別</option>';
    categories.forEach(function (c) {
      var sel = state.checkupFilters.category === c ? " selected" : "";
      html += '<option value="' + esc(c) + '"' + sel + '>' + esc(c) + '</option>';
    });
    html += '    </select>';
    html += '  </div>';

    html += '  <div class="filter-field filter-field-search">';
    html += '    <label for="flt-kw">項目名稱關鍵字</label>';
    html += '    <input type="search" id="flt-kw" placeholder="輸入項目名稱或代碼…" value="' + esc(state.checkupFilters.keyword) + '" />';
    html += '  </div>';

    html += '  <div class="filter-field">';
    html += '    <label for="flt-abn">異常狀態</label>';
    html += '    <select id="flt-abn">';
    [
      ["all", "全部"],
      ["abnormal", "異常（偏高／偏低／定性異常）"],
      ["normal", "正常"],
      ["unknown", "未知"]
    ].forEach(function (opt) {
      var sel = state.checkupFilters.abnormal === opt[0] ? " selected" : "";
      html += '<option value="' + opt[0] + '"' + sel + '>' + opt[1] + '</option>';
    });
    html += '    </select>';
    html += '  </div>';

    html += '  <div class="filter-field">';
    html += '    <label for="flt-dir">變化方向</label>';
    html += '    <select id="flt-dir">';
    [
      ["all", "全部"],
      ["改善", "改善"],
      ["持平", "持平"],
      ["惡化", "惡化"],
      ["無法判定", "無法判定"]
    ].forEach(function (opt) {
      var sel = state.checkupFilters.direction === opt[0] ? " selected" : "";
      html += '<option value="' + opt[0] + '"' + sel + '>' + opt[1] + '</option>';
    });
    html += '    </select>';
    html += '  </div>';

    html += '  <div class="filter-actions-row">';
    html += '    <button type="button" id="btn-reset-checkup-filters" class="btn btn-secondary btn-sm">重設篩選</button>';
    html += '    <div class="filter-summary" id="checkup-filter-summary"></div>';
    html += '  </div>';
    html += '</div>';

    /* Comparable Table (desktop/tablet) + Mobile Cards */
    html += '<div class="card">';
    html += '  <div class="card-header">';
    html += '    <div>';
    html += '      <h3 class="card-title">兩期可比項目比較表</h3>';
    html += '      <p class="card-subtitle">參考區間視覺條：空心圓「前」為前次結果、實心圓「今」為本次結果、綠帶為當期參考區間。備註：變化幅度超過 10% 僅供複核標記，不等同臨床顯著異常。</p>';
    html += '    </div>';
    html += '  </div>';
    html += '  <div class="table-scroll checkup-desktop-table"><table class="data-table">';
    html += '    <thead><tr>';
    html += '      <th>項目／科別</th>';
    html += '      <th>參考區間視覺條</th>';
    html += '      <th>前次：' + esc(dates.prevLabel) + '</th>';
    html += '      <th>本次：' + esc(dates.currLabel) + '</th>';
    html += '      <th class="num">差值</th>';
    html += '      <th class="num">變化率</th>';
    html += '      <th>方向／狀態</th>';
    html += '      <th>異常／複核標記</th>';
    html += '    </tr></thead>';
    html += '    <tbody id="checkup-comparable-tbody"></tbody>';
    html += '  </table></div>';
    html += '  <div id="checkup-comparable-cards" class="checkup-mobile-cards" aria-label="兩期可比項目卡片列表"></div>';
    html += '</div>';

    /* Single period, non-comparable, pending review */
    html += '<div class="grid-2">';

    html += '<div class="card">';
    html += '  <div class="card-header"><h3 class="card-title">單期項目（' + comp.singlePeriod.length + ' 項）</h3></div>';
    if (comp.singlePeriod.length > 0) {
      html += '<div class="table-scroll"><table class="data-table responsive-stack-table"><thead><tr><th>報告年度</th><th>項目／科別</th><th>結果</th><th>狀態</th><th>圖號</th></tr></thead><tbody>';
      comp.singlePeriod.forEach(function (it) {
        var am = abnormalMeta(it.abnormal_flag);
        var refs = asArray(it.source_images).join("、") || "—";
        html += '<tr>';
        html += '  <td data-label="報告年度"><span class="badge badge-neutral badge-wrap">' + esc(safeText(it.report_year)) + '</span></td>';
        html += '  <td data-label="項目／科別"><div><div class="item-name-main">' + esc(safeText(it.original_name || it.item_key)) + '</div><div class="item-name-sub">' + esc(safeText(it.category)) + '</div></div></td>';
        html += '  <td class="num" data-label="結果"><div>' + esc(safeText(it.value_raw)) + (it.unit ? " " + esc(safeText(it.unit)) : "") + (it.ref_range_raw ? '<div class="ref-sub">參考：' + esc(safeText(it.ref_range_raw)) + '</div>' : "") + '</div></td>';
        html += '  <td data-label="狀態"><span class="badge ' + am.cls + '">' + esc(am.label) + '</span></td>';
        html += '  <td data-label="圖號">' + esc(refs) + '</td>';
        html += '</tr>';
      });
      html += '</tbody></table></div>';
    } else {
      html += '<div class="notice notice-neutral" style="margin-bottom:0">無僅出現於單期的項目。</div>';
    }
    html += '</div>';

    html += '<div class="card">';
    html += '  <div class="card-header"><h3 class="card-title">不可比項目（' + comp.nonComparable.length + ' 項）</h3></div>';
    if (comp.nonComparable.length > 0) {
      html += '<div class="table-scroll"><table class="data-table responsive-stack-table"><thead><tr><th>項目</th><th>前次／本次</th><th>不可比原因</th></tr></thead><tbody>';
      comp.nonComparable.forEach(function (it) {
        html += '<tr>';
        html += '  <td data-label="項目"><div><div class="item-name-main">' + esc(safeText(it.original_name || it.item_key)) + '</div><div class="item-name-sub">' + esc(safeText(it.category)) + '</div></div></td>';
        html += '  <td data-label="前次／本次"><div>前：' + esc(safeText(it.prev_raw)) + '<br/>今：' + esc(safeText(it.curr_raw)) + '</div></td>';
        html += '  <td data-label="不可比原因">' + esc(safeText(it.reason, "檢測方法、單位或定性規格不同")) + '</td>';
        html += '</tr>';
      });
      html += '</tbody></table></div>';
    } else {
      html += '<div class="notice notice-neutral" style="margin-bottom:0">無不可比項目。</div>';
    }
    html += '</div>';

    html += '</div>';

    /* Pending review */
    html += '<div class="card">';
    html += '  <div class="card-header"><h3 class="card-title">待確認項目（' + comp.pendingReview.length + ' 項）</h3><span class="card-subtitle">影像判讀模糊、數值疑義或需人工對照原報告紙本之項目</span></div>';
    if (comp.pendingReview.length > 0) {
      html += '<div class="table-scroll"><table class="data-table responsive-stack-table"><thead><tr><th>年度</th><th>項目</th><th>判讀文字</th><th>來源圖號</th><th>待確認原因</th></tr></thead><tbody>';
      comp.pendingReview.forEach(function (it) {
        var refs = asArray(it.source_images).join("、") || "—";
        html += '<tr>';
        html += '  <td data-label="年度"><span class="badge badge-warn badge-wrap">' + esc(safeText(it.report_year)) + '</span></td>';
        html += '  <td class="item-name-main" data-label="項目">' + esc(safeText(it.original_name || it.item_key)) + '</td>';
        html += '  <td class="num" data-label="判讀文字">' + esc(safeText(it.value_raw)) + '</td>';
        html += '  <td data-label="來源圖號">' + esc(refs) + '</td>';
        html += '  <td data-label="待確認原因">' + esc(safeText(it.review_reason, "請對照原報告")) + '</td>';
        html += '</tr>';
      });
      html += '</tbody></table></div>';
    } else {
      html += '<div class="notice notice-good" style="margin-bottom:0">目前無待確認之判讀疑義項目。</div>';
    }
    html += '</div>';

    /* Physician summaries */
    var ps23 = asArray(getNested(state.data, ["checkup_2023", "physician_summary"], []));
    var ps26 = asArray(getNested(state.data, ["checkup_2026", "physician_summary"], []));
    html += '<div class="section-heading"><h3>醫師總評與建議（已去識別）</h3></div>';
    html += '<div class="grid-2">';
    html += renderPhysicianSummaryBox(dates.prevLabel + " 醫師總評", ps23);
    html += renderPhysicianSummaryBox(dates.currLabel + " 醫師總評", ps26);
    html += '</div>';

    root.innerHTML = html;
    linkifyGlossaryTerms(root);

    /* Wire filter events */
    var fCat = byId("flt-cat");
    var fKw = byId("flt-kw");
    var fAbn = byId("flt-abn");
    var fDir = byId("flt-dir");
    var fReset = byId("btn-reset-checkup-filters");

    function applyFilters() {
      state.checkupFilters.category = fCat ? fCat.value : "all";
      state.checkupFilters.keyword = fKw ? fKw.value : "";
      state.checkupFilters.abnormal = fAbn ? fAbn.value : "all";
      state.checkupFilters.direction = fDir ? fDir.value : "all";
      renderCheckupComparableRows(comp.comparable);
    }

    if (fCat) fCat.addEventListener("change", applyFilters);
    if (fKw) fKw.addEventListener("input", applyFilters);
    if (fAbn) fAbn.addEventListener("change", applyFilters);
    if (fDir) fDir.addEventListener("change", applyFilters);
    if (fReset) {
      fReset.addEventListener("click", function () {
        if (fCat) fCat.value = "all";
        if (fKw) fKw.value = "";
        if (fAbn) fAbn.value = "all";
        if (fDir) fDir.value = "all";
        applyFilters();
      });
    }

    renderCheckupComparableRows(comp.comparable);
  }

  function renderPhysicianSummaryBox(title, list) {
    var html = '<details class="summary-details" open><summary>' + esc(title) + '（' + list.length + ' 段）</summary><div class="summary-details-body">';
    if (list.length === 0) {
      html += '<div class="item-name-sub">本年度報告未摘錄醫師總評段落。</div>';
    } else {
      list.forEach(function (n) {
        var refs = asArray(n.source_images).join("、");
        html += '<div class="physician-note">';
        html += '  <div class="physician-note-title"><span>' + esc(safeText(n.section, "總評")) + '</span>' + (refs ? '<span class="badge badge-neutral">圖號 ' + esc(refs) + '</span>' : '') + '</div>';
        html += '  <p class="physician-note-text">' + esc(safeText(n.text)) + '</p>';
        html += '</div>';
      });
    }
    html += '</div></details>';
    return html;
  }

  function renderCheckupComparableRows(rows) {
    var tbody = byId("checkup-comparable-tbody");
    var cardsEl = byId("checkup-comparable-cards");
    var summary = byId("checkup-filter-summary");
    if (!tbody) return;

    var flt = state.checkupFilters;
    var kw = flt.keyword.trim().toLowerCase();

    var filtered = rows.filter(function (r) {
      if (flt.category !== "all" && (r.category || "") !== flt.category) return false;
      if (kw) {
        var hay = [r.original_name, r.item_key, r.category].join(" ").toLowerCase();
        if (hay.indexOf(kw) === -1) return false;
      }
      if (flt.abnormal !== "all") {
        var amCurr = abnormalMeta(r.abnormal_2026 || r.curr_abnormal_flag);
        var amPrev = abnormalMeta(r.abnormal_2023 || r.prev_abnormal_flag);
        if (flt.abnormal === "abnormal" && amCurr.group !== "abnormal" && amPrev.group !== "abnormal") return false;
        if (flt.abnormal === "normal" && amCurr.group !== "normal") return false;
        if (flt.abnormal === "unknown" && amCurr.group !== "unknown") return false;
      }
      if (flt.direction !== "all") {
        var dm = directionMeta(r.direction);
        if (dm.key !== flt.direction) return false;
      }
      return true;
    });

    if (summary) {
      summary.textContent = "顯示 " + filtered.length + " ／ " + rows.length + " 項";
    }

    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding:24px; color:var(--text-muted);">沒有符合目前篩選條件的可比項目。</td></tr>';
      if (cardsEl) {
        cardsEl.innerHTML = '<div class="notice notice-neutral" style="margin:0; text-align:center;">沒有符合目前篩選條件的可比項目。</div>';
      }
      return;
    }

    var dates = getOverviewDates();
    var prevShort = dates.prevDate ? dates.prevDate.slice(0, 4) : "前次";
    var currShort = dates.currDate ? dates.currDate.slice(0, 4) : "本次";
    var html = "";
    var cardsHtml = "";
    filtered.forEach(function (r) {
      var dm = directionMeta(r.direction);
      var amCurr = abnormalMeta(r.abnormal_2026 || r.curr_abnormal_flag);
      var amPrev = abnormalMeta(r.abnormal_2023 || r.prev_abnormal_flag);
      var unit = r.unit ? " " + r.unit : "";
      var prevRaw = safeText(r.prev_raw !== undefined ? r.prev_raw : r.prev_value_raw);
      var currRaw = safeText(r.curr_raw !== undefined ? r.curr_raw : r.curr_value_raw);
      var prevNumForPct = toNum(r.prev_num !== undefined ? r.prev_num : r.prev_value_num);
      var diffStr = isFiniteNum(toNum(r.diff)) ? fmtSignedNum(r.diff, 2) : safeText(r.diff, "不適用");
      var pctStr = fmtSignedPct(r.pct_change, prevNumForPct);
      var refsPrev = asArray(r.source_images_prev).join("、");
      var refsCurr = asArray(r.source_images_curr).join("、");
      var rangeSvg = renderRangeBarSvg(r);

      html += '<tr>';
      html += '  <td><div class="item-name-main">' + esc(safeText(r.original_name || r.item_key)) + '</div>';
      html += '      <div class="item-name-sub">' + esc(safeText(r.category)) + (r.item_key ? ' · <code>' + esc(r.item_key) + '</code>' : '') + '</div></td>';
      html += '  <td>' + rangeSvg + '</td>';
      html += '  <td><div class="num" style="font-weight:600">' + esc(prevRaw + unit) + '</div>';
      html += '      <div class="ref-sub">參考：' + esc(safeText(r.prev_ref_raw || r.prev_ref_text, "未提供")) + '</div>';
      html += '      <div class="ref-sub"><span class="badge ' + amPrev.cls + '" style="margin-top:2px">' + esc(amPrev.label) + '</span>' + (refsPrev ? ' 圖號 ' + esc(refsPrev) : '') + '</div></td>';
      html += '  <td><div class="num" style="font-weight:700">' + esc(currRaw + unit) + '</div>';
      html += '      <div class="ref-sub">參考：' + esc(safeText(r.curr_ref_raw || r.curr_ref_text, "未提供")) + '</div>';
      if (refsCurr) html += '      <div class="ref-sub">圖號 ' + esc(refsCurr) + '</div>';
      html += '  </td>';
      html += '  <td class="num">' + esc(diffStr) + '</td>';
      html += '  <td class="num">' + esc(pctStr) + '</td>';
      html += '  <td><div class="cell-badges"><span class="badge ' + dm.cls + '">' + esc(dm.label) + '</span>';
      if (r.status_label) html += '<span class="item-name-sub">' + esc(safeText(r.status_label)) + '</span>';
      html += '  </div></td>';
      html += '  <td><div class="cell-badges"><span class="badge ' + amCurr.cls + '">' + esc(amCurr.label) + '</span>';
      if (r.pct_over_10_reviewed) {
        html += '<span class="badge badge-warn" title="10% 門檻僅供人工複核提醒">已複核 &gt;10%</span>';
        if (r.review_note) html += '<span class="item-name-sub">' + esc(safeText(r.review_note)) + '</span>';
      }
      html += '  </div></td>';
      html += '</tr>';

      /* Mobile stacked card markup */
      cardsHtml += '<article class="checkup-mobile-card">';
      cardsHtml += '  <div class="checkup-mcard-head">';
      cardsHtml += '    <div class="checkup-mcard-title-wrap">';
      cardsHtml += '      <div class="checkup-mcard-name">' + esc(safeText(r.original_name || r.item_key)) + '</div>';
      cardsHtml += '      <div class="checkup-mcard-cat">' + esc(safeText(r.category)) + (r.item_key ? ' · <code>' + esc(r.item_key) + '</code>' : '') + '</div>';
      cardsHtml += '    </div>';
      cardsHtml += '    <span class="badge ' + amCurr.cls + '">' + esc(amCurr.label) + '</span>';
      cardsHtml += '  </div>';

      cardsHtml += '  <div class="checkup-mcard-badges">';
      cardsHtml += '    <span class="badge ' + dm.cls + '">' + esc(dm.label) + '</span>';
      if (r.status_label) cardsHtml += '    <span class="badge badge-neutral badge-wrap">' + esc(safeText(r.status_label)) + '</span>';
      if (r.pct_over_10_reviewed) cardsHtml += '    <span class="badge badge-warn">已複核 &gt;10%</span>';
      cardsHtml += '  </div>';

      cardsHtml += '  <div class="checkup-mcard-values">';
      cardsHtml += '    <div class="checkup-mcard-val-col is-prev">';
      cardsHtml += '      <div class="checkup-mcard-period">' + esc(prevShort) + ' 前次</div>';
      cardsHtml += '      <div class="checkup-mcard-num">' + esc(prevRaw + unit) + '</div>';
      cardsHtml += '    </div>';
      cardsHtml += '    <div class="checkup-mcard-arrow" aria-hidden="true">→</div>';
      cardsHtml += '    <div class="checkup-mcard-val-col is-curr">';
      cardsHtml += '      <div class="checkup-mcard-period">' + esc(currShort) + ' 本次</div>';
      cardsHtml += '      <div class="checkup-mcard-num">' + esc(currRaw + unit) + '</div>';
      cardsHtml += '    </div>';
      cardsHtml += '    <div class="checkup-mcard-delta">';
      cardsHtml += '      <span>差值：<strong>' + esc(diffStr) + '</strong></span>';
      cardsHtml += '      <span>變化率：<strong>' + esc(pctStr) + '</strong></span>';
      cardsHtml += '    </div>';
      cardsHtml += '  </div>';

      cardsHtml += '  <div class="checkup-mcard-range">' + rangeSvg + '</div>';

      cardsHtml += '  <div class="checkup-mcard-meta">';
      cardsHtml += '    <div><strong>參考區間：</strong>' + esc(prevShort) + '：' + esc(safeText(r.prev_ref_raw || r.prev_ref_text, "未提供")) + '｜' + esc(currShort) + '：' + esc(safeText(r.curr_ref_raw || r.curr_ref_text, "未提供")) + '</div>';
      if (refsPrev || refsCurr) {
        cardsHtml += '    <div><strong>圖號：</strong>前 ' + esc(refsPrev || "—") + ' ／ 今 ' + esc(refsCurr || "—") + '</div>';
      }
      if (r.review_note) {
        cardsHtml += '    <div><strong>複核備註：</strong>' + esc(safeText(r.review_note)) + '</div>';
      }
      cardsHtml += '  </div>';
      cardsHtml += '</article>';
    });
    tbody.innerHTML = html;
    linkifyGlossaryTerms(tbody);
    if (cardsEl) {
      cardsEl.innerHTML = cardsHtml;
      linkifyGlossaryTerms(cardsEl);
    }
  }

  /* --------------------------------------------------------------------------
   * Tab 3: Garmin Achievements (ECharts 5)
   * -------------------------------------------------------------------------- */
  function disposeAllGarminCharts() {
    Object.keys(state.charts).forEach(function (k) {
      var ch = state.charts[k];
      if (ch && typeof ch.dispose === "function") {
        try { ch.dispose(); } catch (e) { /* noop */ }
      }
    });
    state.charts = {};
    state.syncCharts = [];
  }

  function resizeAllCharts() {
    Object.keys(state.charts).forEach(function (k) {
      var ch = state.charts[k];
      if (ch && typeof ch.resize === "function") {
        try { ch.resize(); } catch (e) { /* noop */ }
      }
    });
  }

  function initChart(domId) {
    if (!window.echarts) return null;
    var el = byId(domId);
    if (!el || el.clientWidth === 0) return null;
    var ch = window.echarts.init(el, null, { renderer: "canvas" });
    state.charts[domId] = ch;
    return ch;
  }

  function buildCheckupMarkLines(winObj, xAxisDates) {
    var markers = asArray(winObj && winObj.checkup_markers);
    var mobile = isMobileChartMode();
    var lines = [];
    var dateSet = {};
    asArray(xAxisDates).forEach(function (d) { dateSet[d] = true; });
    /* MarkLine positioning: keep inside plot edges */
    markers.forEach(function (m, idx) {
      var dt = typeof m === "string" ? m : m.date;
      var lbl = (typeof m === "object" && m.label) ? m.label : ("體檢 " + dt);
      if (mobile && lbl.length > 10) {
        lbl = dt ? ("體檢 " + dt.slice(5)) : lbl.slice(0, 10);
      }
      var posIdx = asArray(xAxisDates).indexOf(dt);
      if (dt && posIdx !== -1) {
        var nearLeft = posIdx < xAxisDates.length * 0.15;
        var nearRight = posIdx > xAxisDates.length * 0.85;
        lines.push({
          xAxis: dt,
          lineStyle: { color: "#b91c1c", type: "dashed", width: mobile ? 1.2 : 1.5 },
          label: {
            show: true,
            position: "end",
            rotate: 0,
            align: nearLeft ? "left" : (nearRight ? "right" : "center"),
            verticalAlign: "top",
            offset: nearLeft ? [4, 10] : (nearRight ? [-4, 10] : [0, 10]),
            formatter: safeText(lbl),
            color: "#b91c1c",
            backgroundColor: "#fef2f2",
            borderColor: "#fca5a5",
            borderWidth: 1,
            borderRadius: 3,
            padding: mobile ? [1, 4] : [2, 6],
            fontSize: mobile ? 10 : 11
          }
        });
      }
    });
    if (lines.length === 0) return undefined;
    return {
      symbol: ["none", "none"],
      silent: true,
      data: lines
    };
  }

  function renderGarminTab() {
    var root = byId("garmin-content");
    if (!root) return;

    disposeAllGarminCharts();

    var betweenWin = getGarminWindowObj("between_checkups");
    var betweenEnabled = Boolean(betweenWin && betweenWin.enabled !== false);
    if (state.garminWindow === "between_checkups" && !betweenEnabled) {
      /* Keep user selection if explicitly clicked so they can see disabled reason */
    }
    var winObj = getGarminWindowObj(state.garminWindow);

    var html = "";
    /* Window switcher */
    html += '<div class="window-switcher-bar">';
    html += '  <div class="segmented no-print" role="group" aria-label="Garmin 時間窗切換">';
    html += '    <button type="button" class="segmented-btn ' + (state.garminWindow === "recent_1y" ? "is-active" : "") + '" data-win="recent_1y">近一年（365 天）</button>';
    html += '    <button type="button" class="segmented-btn ' + (state.garminWindow === "between_checkups" ? "is-active" : "") + (!betweenEnabled ? " is-disabled" : "") + '" data-win="between_checkups">兩次體檢區間' + (!betweenEnabled ? "（停用）" : "") + '</button>';
    html += '  </div>';
    html += '  <div style="font-size:0.86rem; color:var(--text-secondary);">';
    if (winObj && winObj.enabled !== false && winObj.start_date && winObj.end_date) {
      var wDays = winObj.calendar_days !== undefined ? winObj.calendar_days : winObj.window_days;
      var rangeDisplay = winObj.range_note || (winObj.start_date + " 至 " + winObj.end_date + (isFiniteNum(wDays) ? ("（共 " + fmtNum(wDays, 0) + " 天）") : ""));
      html += '目前檢視區間：<strong>' + esc(safeText(rangeDisplay)) + '</strong>';
    } else {
      html += '目前檢視：<strong>' + (state.garminWindow === "recent_1y" ? "近一年（365 天）" : "兩次體檢區間（停用）") + '</strong>';
    }
    html += '  </div>';
    html += '</div>';

    if (!winObj || winObj.enabled === false) {
      var reason = (winObj && winObj.disabled_reason) || getOverviewDates().disabledReason || "尚未載入對應時間窗資料";
      html += '<div class="notice notice-warn">';
      html += '  <div class="notice-title"><span class="badge badge-warn">時間窗停用</span><span>無法顯示「' + (state.garminWindow === "between_checkups" ? "兩次體檢區間" : "近一年") + '」數據</span></div>';
      html += '  <div>' + esc(safeText(reason)) + '</div>';
      html += '</div>';
      root.innerHTML = html;
      bindGarminWindowButtons();
      return;
    }

    /* Front gap notice (e.g., 586 days without Garmin DB before 2025-07-01) */
    if (winObj.front_gap_summary && winObj.front_gap_summary.note) {
      html += '<div class="notice notice-warn">';
      html += '  <div class="notice-title"><span class="badge badge-warn">前段資料缺口</span><span>' + esc(safeText(winObj.front_gap_summary.start_date)) + ' 至 ' + esc(safeText(winObj.front_gap_summary.end_date)) + ' 共 ' + esc(fmtNum(winObj.front_gap_summary.days, 0)) + ' 天（' + esc(fmtPct(winObj.front_gap_summary.pct_of_window, 1)) + '）無 Garmin DB 紀錄</span></div>';
      html += '  <div>' + esc(safeText(winObj.front_gap_summary.note)) + ' 下方趨勢圖於無資料區間一律留白斷線，絕不補零。</div>';
      html += '</div>';
    }

    /* Outside checkup notes */
    var outsideNotes = asArray(winObj.outside_checkup_notes);
    if (outsideNotes.length > 0) {
      html += '<div class="notice notice-info">';
      html += '  <div class="notice-title">體檢日窗外註記（不強行拉寬圖表時間軸）</div>';
      outsideNotes.forEach(function (note) {
        var txt = typeof note === "string" ? note : (note.note || note.text || (note.date ? (note.label || "體檢日") + "：" + note.date : ""));
        html += '  <div>• ' + esc(safeText(txt)) + '</div>';
      });
      html += '</div>';
    }

    /* Coverage table (supports both object map and array) */
    var covRaw = winObj.coverage;
    var cov = Array.isArray(covRaw)
      ? covRaw
      : (covRaw && typeof covRaw === "object"
        ? Object.keys(covRaw).map(function (k) { return Object.assign({ metric: k }, covRaw[k]); })
        : []);
    html += '<div class="card">';
    html += '  <div class="card-header"><div><h3 class="card-title">指標涵蓋率與缺口明細</h3><p class="card-subtitle">記錄各來源指標之首末有效日、有效日數／分母天數、涵蓋率與缺口說明（含 ZIP 匯出截止日）。</p></div></div>';
    if (cov.length > 0) {
      html += '  <div class="table-scroll"><table class="data-table"><thead><tr><th>指標</th><th>首末有效日</th><th class="num">有效／分母</th><th style="min-width:130px">涵蓋率</th><th class="num">缺口天數</th><th>缺口與截止日註記</th></tr></thead><tbody>';
      cov.forEach(function (c) {
        var pct = toNum(c.coverage_pct);
        var pCls = pct === null ? "" : (pct >= 85 ? "is-good" : (pct >= 50 ? "is-warn" : "is-bad"));
        var rangeTxt = (c.first_valid_date && c.last_valid_date) ? (c.first_valid_date + " 至 " + c.last_valid_date) : "無有效紀錄";
        var noteParts = [];
        if (c.gap_note) noteParts.push(safeText(c.gap_note));
        if (c.data_cutoff_note) noteParts.push(safeText(c.data_cutoff_note));
        html += '<tr>';
        html += '  <td class="item-name-main">' + esc(safeText(c.label || c.metric)) + '</td>';
        html += '  <td class="num">' + esc(rangeTxt) + '</td>';
        html += '  <td class="num">' + esc(fmtNum(c.valid_days, 0)) + ' ／ ' + esc(fmtNum(c.denominator_days, 0)) + '</td>';
        html += '  <td><div style="display:flex;align-items:center;gap:8px;"><div class="progress-track"><div class="progress-fill ' + pCls + '" style="width:' + Math.max(0, Math.min(100, pct || 0)) + '%"></div></div><span class="num" style="min-width:44px;text-align:right">' + esc(fmtPct(pct, 1)) + '</span></div></td>';
        html += '  <td class="num">' + esc(fmtNum(c.gap_days, 0)) + ' 天</td>';
        html += '  <td>' + esc(noteParts.join("；") || "—") + '</td>';
        html += '</tr>';
      });
      html += '  </tbody></table></div>';
    } else {
      html += '  <div class="notice notice-neutral" style="margin-bottom:0">尚無涵蓋率明細。</div>';
    }
    html += '</div>';

    /* Activity summary KPIs + category pie */
    var act = winObj.activity_summary || {};
    var movingHrs = isFiniteNum(act.total_moving_hours) ? act.total_moving_hours : (isFiniteNum(act.total_moving_sec) ? act.total_moving_sec / 3600 : null);
    var elapsedHrs = isFiniteNum(act.total_elapsed_hours) ? act.total_elapsed_hours : (isFiniteNum(act.total_elapsed_sec) ? act.total_elapsed_sec / 3600 : null);
    var noActNoWear = toNum(act.no_activity_days_without_wear !== undefined ? act.no_activity_days_without_wear : act.inactive_days_no_wear);
    var noActWorn = toNum(act.no_activity_days_with_wear !== undefined ? act.no_activity_days_with_wear : act.inactive_days_worn);
    var noActTotal = toNum(act.no_activity_days !== undefined ? act.no_activity_days : act.inactive_days_total);
    if (noActTotal === null && (noActNoWear !== null || noActWorn !== null)) {
      noActTotal = (noActNoWear || 0) + (noActWorn || 0);
    }
    var totalActCount = act.total_count !== undefined ? act.total_count : act.total_activities;
    var freqAll = act.weekly_frequency_all_weeks !== undefined ? act.weekly_frequency_all_weeks : (act.avg_sessions_per_week_all !== undefined ? act.avg_sessions_per_week_all : act.sessions_per_week);
    var freqFull = act.weekly_frequency_full_weeks_only !== undefined ? act.weekly_frequency_full_weeks_only : act.avg_sessions_per_week_complete;

    html += '<div class="grid-kpi" style="margin-bottom:16px">';
    html += '  <div class="kpi-card"><div class="kpi-label">總活動次數</div><div class="kpi-value">' + esc(fmtNum(totalActCount, 0)) + ' 次</div><div class="kpi-sub">運動日數：' + esc(fmtNum(act.active_days, 0)) + ' 天</div></div>';
    html += '  <div class="kpi-card"><div class="kpi-label">無活動紀錄日數</div><div class="kpi-value">' + esc(fmtNum(noActTotal, 0)) + ' 天</div><div class="kpi-sub">無穿戴 ' + esc(fmtNum(noActNoWear, 0)) + ' 天｜有穿戴無活動 ' + esc(fmtNum(noActWorn, 0)) + ' 天</div></div>';
    html += '  <div class="kpi-card"><div class="kpi-label">每週活動頻率</div><div class="kpi-value">' + esc(fmtNum(freqAll, 2)) + ' 次／週</div><div class="kpi-sub">排除首尾不完整週：' + esc(fmtNum(freqFull, 2)) + ' 次／週</div></div>';
    html += '  <div class="kpi-card"><div class="kpi-label">無活動紀錄週數</div><div class="kpi-value">' + esc(fmtNum(act.zero_activity_weeks, 0)) + ' 週</div><div class="kpi-sub">含首尾週統計註記</div></div>';
    html += '  <div class="kpi-card"><div class="kpi-label">經過 ／ 移動時數</div><div class="kpi-value">' + esc(fmtNum(elapsedHrs, 1)) + ' ／ ' + esc(fmtNum(movingHrs, 1)) + ' 時</div><div class="kpi-sub">總距離：' + esc(fmtNum(act.total_distance_km, 1)) + ' km</div></div>';
    html += '</div>';

    /* Category Breakdown + Monthly Volume */
    html += '<div class="grid-2">';
    html += '  <div class="card">';
    html += '    <div class="card-header"><div><h3 class="card-title">四類別運動占比</h3><p class="card-subtitle">跑步機／其他跑步／阻力訓練／其他（依移動時數與次數）</p></div></div>';
    html += '    <div id="chart-category-share" class="chart-box-sm"></div>';
    html += '    <div id="category-table-wrap" style="margin-top:8px"></div>';
    html += '  </div>';

    html += '  <div class="card">';
    html += '    <div class="card-header">';
    html += '      <div><h3 class="card-title">月訓練量（堆疊長條圖）</h3><p class="card-subtitle">依四類活動分層呈現月度次數與移動時數</p></div>';
    html += '      <div class="segmented no-print">';
    html += '        <button type="button" class="segmented-btn ' + (state.monthlyMetric === "hours" ? "is-active" : "") + '" data-monthly="hours">時數</button>';
    html += '        <button type="button" class="segmented-btn ' + (state.monthlyMetric === "count" ? "is-active" : "") + '" data-monthly="count">次數</button>';
    html += '      </div>';
    html += '    </div>';
    html += '    <div id="chart-monthly-volume" class="chart-box"></div>';
    html += '  </div>';
    html += '</div>';

    /* HR Zones */
    html += '<div class="card">';
    html += '  <div class="card-header"><div><h3 class="card-title">心率區間 Zone 1 至 5 分佈</h3><p class="card-subtitle">依運動類型與 HR Zone 門檻變動分組統計；清楚列出未分區差額與缺值限制</p></div></div>';
    html += '  <div id="hr-zones-wrap"></div>';
    html += '</div>';

    /* Treadmill Efficiency */
    html += '<div class="card">';
    html += '  <div class="card-header"><div><h3 class="card-title">跑步機效率（相近配速／速度桶平均心率比較）</h3><p class="card-subtitle">每桶顯示樣本數 n；若 n &lt; 5 明確標示「樣本不足」，不作改善或退步結論。</p></div></div>';
    html += '  <div id="chart-treadmill-eff" class="chart-box"></div>';
    html += '  <div id="treadmill-table-wrap" style="margin-top:10px"></div>';
    html += '</div>';

    /* Synchronized Recovery & Load Group */
    html += '<div class="section-heading">';
    html += '  <h3>恢復與訓練負荷共用時間軸趨勢（連動 tooltip 與 dataZoom 縮放）</h3>';
    html += '  <span class="badge badge-info">缺資料留空不連成零</span>';
    html += '</div>';

    html += '<div class="card">';
    html += '  <div class="card-header"><div><h3 class="card-title">A. 靜止心率 (RHR) 與 HRV</h3><p class="card-subtitle">HRV 以昨夜平均（last_night_avg）為主，原廠週趨勢（weekly_avg）以虛線標示；右側附 HRV 狀態分布條圖。</p></div></div>';
    html += '  <div class="grid-2" style="grid-template-columns: 2.3fr 1fr;">';
    html += '    <div id="chart-sync-rhr-hrv" class="chart-box"></div>';
    html += '    <div id="chart-hrv-status" class="chart-box"></div>';
    html += '  </div>';
    html += '</div>';

    html += '<div class="card">';
    html += '  <div class="card-header"><div><h3 class="card-title">B. 睡眠結構與睡眠分數</h3><p class="card-subtitle">已排除 total_sleep 為 00:00:00 且分數為空值之偽零缺值，缺日留空不當 0 小時。</p></div></div>';
    html += '  <div id="chart-sync-sleep" class="chart-box"></div>';
    html += '</div>';

    html += '<div class="card">';
    html += '  <div class="card-header"><div><h3 class="card-title">C. 體重、壓力平均與 Body Battery</h3><p class="card-subtitle">壓力已轉台灣日期（UTC+8）並排除負值；Body Battery 顯示當日最高／最低與充電量。</p></div></div>';
    html += '  <div id="chart-sync-body" class="chart-box"></div>';
    html += '</div>';

    var vo2Cutoff = getNested(winObj, ["zip_metrics", "vo2_max", "global_cutoff_date"]) || getNested(winObj, ["zip_metrics", "vo2_max", "last_date"]) || getNested(winObj, ["zip_metrics", "vo2_max", "last_valid_date"]) || "未標註";
    var atlCutoff = getNested(winObj, ["zip_metrics", "acute_training_load", "global_cutoff_date"]) || getNested(winObj, ["zip_metrics", "acute_training_load", "last_date"]) || getNested(winObj, ["zip_metrics", "acute_training_load", "last_valid_date"]) || "未標註";

    html += '<div class="card">';
    html += '  <div class="card-header"><div><h3 class="card-title">D. 有氧／無氧 TE、訓練負荷與 VO2 Max 趨勢</h3><p class="card-subtitle"><strong>重要：</strong>活動負荷（training_load）與 ZIP 急性／慢性負荷定義不同，<strong>絕不加總</strong>。VO2 Max 有效截止日：' + esc(safeText(vo2Cutoff)) + '｜ZIP 負荷有效截止日：' + esc(safeText(atlCutoff)) + '。</p></div></div>';
    html += '  <div id="chart-sync-load" class="chart-box-tall"></div>';
    html += '  <p class="chart-footnote">資料來源註記：拖曳底部滑桿或使用滑鼠滾輪可同步縮放上方 A 至 D 四張時間軸趨勢圖。缺值區間以斷線留白表示。</p>';
    html += '</div>';

    root.innerHTML = html;
    linkifyGlossaryTerms(root);

    bindGarminWindowButtons();
    root.querySelectorAll("[data-monthly]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.monthlyMetric = btn.getAttribute("data-monthly");
        root.querySelectorAll("[data-monthly]").forEach(function (b) {
          b.classList.toggle("is-active", b.getAttribute("data-monthly") === state.monthlyMetric);
        });
        renderMonthlyChart(winObj);
      });
    });

    /* Render charts when container has layout width */
    requestAnimationFrame(function () {
      if (!byId("chart-category-share") || byId("chart-category-share").clientWidth === 0) {
        return;
      }
      renderCategorySection(winObj);
      renderMonthlyChart(winObj);
      renderHrZonesSection(winObj);
      renderTreadmillSection(winObj);
      renderSyncCharts(winObj);
      state.garminRenderedFor = state.garminWindow;
      state.lastChartMobileMode = isMobileChartMode();
    });
  }

  function bindGarminWindowButtons() {
    document.querySelectorAll("[data-win]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var next = btn.getAttribute("data-win");
        if (next && next !== state.garminWindow) {
          state.garminWindow = next;
          state.garminRenderedFor = null;
          renderGarminTab();
        }
      });
    });
  }

  function extractCategoryList(winObj) {
    var byCat = getNested(winObj, ["activity_summary", "by_category"], {});
    var defs = [
      ["treadmill", "跑步機", "#0369a1"],
      ["other_running", "其他跑步", "#0ea5e9"],
      ["strength", "阻力訓練", "#0f766e"],
      ["other", "其他", "#64748b"]
    ];
    return defs.map(function (def) {
      var item = byCat[def[0]] || {};
      var hrs = isFiniteNum(item.moving_hours) ? item.moving_hours : (isFiniteNum(item.moving_sec) ? item.moving_sec / 3600 : 0);
      return {
        key: def[0],
        label: def[1],
        color: def[2],
        count: toNum(item.count) || 0,
        hours: Number(hrs.toFixed(2)),
        sharePct: toNum(item.moving_hours_pct !== undefined ? item.moving_hours_pct : (item.moving_pct !== undefined ? item.moving_pct : item.share_pct)),
        countPct: toNum(item.count_pct)
      };
    });
  }

  function renderCategorySection(winObj) {
    var list = extractCategoryList(winObj);
    var totalHrs = list.reduce(function (s, x) { return s + x.hours; }, 0);
    var totalCnt = list.reduce(function (s, x) { return s + x.count; }, 0);
    var mobile = isMobileChartMode();
    var ch = initChart("chart-category-share");
    if (ch) {
      if (totalCnt === 0 && totalHrs === 0) {
        byId("chart-category-share").innerHTML = '<div class="chart-empty">本區間無活動紀錄</div>';
      } else {
        ch.setOption({
          tooltip: {
            trigger: "item",
            confine: true,
            formatter: function (p) {
              return esc(p.name) + "<br/>移動時數：" + fmtNum(p.value, 2) + " 小時（" + fmtNum(p.percent, 1) + "%）";
            }
          },
          legend: {
            bottom: 0,
            left: "center",
            itemWidth: mobile ? 10 : 14,
            itemHeight: mobile ? 8 : 10,
            itemGap: mobile ? 8 : 10,
            textStyle: { fontSize: mobile ? 11 : 12 }
          },
          series: [{
            type: "pie",
            radius: mobile ? ["36%", "60%"] : ["42%", "68%"],
            center: mobile ? ["50%", "40%"] : ["50%", "44%"],
            avoidLabelOverlap: true,
            itemStyle: { borderRadius: 4, borderColor: "#fff", borderWidth: 2 },
            label: {
              formatter: mobile ? "{b}\n{d}%" : "{b}\n{d}%",
              fontSize: mobile ? 11 : 12
            },
            labelLine: { length: mobile ? 8 : 15, length2: mobile ? 6 : 12 },
            data: list.map(function (c) {
              return { name: c.label, value: c.hours, itemStyle: { color: c.color } };
            })
          }]
        });
      }
    }
    var tw = byId("category-table-wrap");
    if (tw) {
      var th = '<table class="data-table"><thead><tr><th>類別</th><th class="num">次數</th><th class="num">移動時數</th><th class="num">時數占比</th></tr></thead><tbody>';
      list.forEach(function (c) {
        var sp = c.sharePct !== null ? c.sharePct : (totalHrs > 0 ? c.hours / totalHrs * 100 : null);
        th += '<tr><td><span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:' + c.color + ';margin-right:6px"></span>' + esc(c.label) + '</td><td class="num">' + fmtNum(c.count, 0) + '</td><td class="num">' + fmtNum(c.hours, 1) + '</td><td class="num">' + fmtPct(sp, 1) + '</td></tr>';
      });
      th += '</tbody></table>';
      tw.innerHTML = th;
    }
  }

  function renderMonthlyChart(winObj) {
    var monthly = asArray(getNested(winObj, ["series", "monthly"], []));
    var old = state.charts["chart-monthly-volume"];
    if (old) { try { old.dispose(); } catch (e) { /* noop */ } }
    var el = byId("chart-monthly-volume");
    if (!el) return;
    if (monthly.length === 0) {
      el.innerHTML = '<div class="chart-empty">尚無月訓練量資料</div>';
      return;
    }
    var ch = initChart("chart-monthly-volume");
    if (!ch) return;

    var mobile = isMobileChartMode();
    var months = monthly.map(function (m) { return m.month || m.label; });
    var isHours = state.monthlyMetric === "hours";
    var defs = [
      ["treadmill", "跑步機", "#0369a1"],
      ["other_running", "其他跑步", "#0ea5e9"],
      ["strength", "阻力訓練", "#0f766e"],
      ["other", "其他", "#64748b"]
    ];

    var series = defs.map(function (def) {
      var data = monthly.map(function (m) {
        if (isHours && m.moving_hours_by_category && m.moving_hours_by_category[def[0]] !== undefined) {
          return Number((toNum(m.moving_hours_by_category[def[0]]) || 0).toFixed(2));
        }
        if (!isHours && m.counts_by_category && m.counts_by_category[def[0]] !== undefined) {
          return toNum(m.counts_by_category[def[0]]) || 0;
        }
        var cat = m.by_category ? m.by_category[def[0]] : null;
        if (!cat) {
          var fallbackKey = def[0] + (isHours ? "_hours" : "_count");
          return toNum(m[fallbackKey]) !== null ? toNum(m[fallbackKey]) : 0;
        }
        if (isHours) {
          var h = isFiniteNum(cat.moving_hours) ? cat.moving_hours : (isFiniteNum(cat.moving_sec) ? cat.moving_sec / 3600 : 0);
          return Number(h.toFixed(2));
        }
        return toNum(cat.count) || 0;
      });
      return {
        name: def[1],
        type: "bar",
        stack: "total",
        barMaxWidth: mobile ? 20 : 34,
        itemStyle: { color: def[2] },
        data: data
      };
    });

    ch.setOption({
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, confine: true },
      legend: mobile
        ? { bottom: 0, left: "center", itemWidth: 10, itemHeight: 8, itemGap: 8, textStyle: { fontSize: 11 } }
        : { top: 0, textStyle: { fontSize: 12 } },
      grid: mobile
        ? { top: 28, right: 10, bottom: 78, left: 42 }
        : { top: 36, right: 16, bottom: 44, left: 50 },
      xAxis: {
        type: "category",
        data: months,
        axisLabel: {
          fontSize: mobile ? 10 : 11,
          rotate: mobile ? 40 : (months.length > 8 ? 30 : 0),
          hideOverlap: true,
          formatter: mobile ? function (v) { return v && v.length >= 7 ? v.slice(2) : v; } : undefined
        }
      },
      yAxis: { type: "value", name: isHours ? (mobile ? "時" : "小時") : "次", nameTextStyle: { fontSize: 11 }, axisLabel: { fontSize: mobile ? 10 : 11 } },
      series: series
    });
  }

  function renderHrZonesSection(winObj) {
    var wrap = byId("hr-zones-wrap");
    if (!wrap) return;
    var hz = winObj.hr_zones || {};
    var groups = asArray(hz.threshold_groups || hz.groups);
    var notesList = asArray(hz.notes);
    var note = hz.note || hz.threshold_change_note || (notesList.length ? notesList.join("；") : "");

    var html = "";
    if (note) {
      html += '<div class="notice notice-warn" style="margin-bottom:12px"><div class="notice-title">HR Zone 門檻變動與缺值說明</div><div>' + esc(safeText(note)) + '</div></div>';
    }
    var missingDates = asArray(hz.missing_zone_dates);
    if (missingDates.length > 0) {
      html += '<div class="item-name-sub" style="margin:-6px 0 12px">無分區紀錄日期：' + esc(missingDates.join("、")) + '</div>';
    }

    var hasByCat = hz.by_category && typeof hz.by_category === "object" && Object.keys(hz.by_category).length > 0;
    if (hasByCat) {
      html += '<div class="hr-group-card">';
      html += '  <div class="hr-group-head"><div><strong>各運動類型心率區間分布（合計時數與占比）</strong></div></div>';
      html += '  <div id="chart-hrz-by-cat" class="chart-box-sm"></div>';
      html += '</div>';
    }

    if (groups.length === 0 && !hasByCat) {
      wrap.innerHTML = html + '<div class="chart-empty">尚無心率區間分組資料</div>';
      return;
    }

    groups.forEach(function (g, idx) {
      var domId = "chart-hrz-" + idx;
      var s = g.summary || g;
      var label = g.group_label || g.label || (g.group_id ? ("門檻組別 " + g.group_id) : ("門檻組別 " + (idx + 1)));
      var range = g.thresholds_label || (asArray(g.thresholds_bpm).length ? (g.thresholds_bpm.join(" / ") + " bpm") : (asArray(g.thresholds).length ? g.thresholds.join(" 至 ") : ""));
      var dateSpan = (g.first_date && g.last_date) ? (g.first_date + " 至 " + g.last_date) : "";
      var unzonedSec = s.unzoned_vs_moving_sec !== undefined ? s.unzoned_vs_moving_sec : s.unzoned_moving_sec;
      var unzonedMin = isFiniteNum(unzonedSec) ? (unzonedSec / 60) : (isFiniteNum(s.unzoned_moving_hours) ? s.unzoned_moving_hours * 60 : null);
      var unzonedElapsedSec = s.unzoned_vs_elapsed_sec !== undefined ? s.unzoned_vs_elapsed_sec : s.unzoned_elapsed_sec;
      var unzonedElapsedMin = isFiniteNum(unzonedElapsedSec) ? (unzonedElapsedSec / 60) : null;
      var missCnt = s.missing_zone_activity_count !== undefined ? s.missing_zone_activity_count : s.missing_zone_count;
      html += '<div class="hr-group-card">';
      html += '  <div class="hr-group-head">';
      html += '    <div><strong>' + esc(safeText(label)) + '</strong>' + (dateSpan ? ' <span class="badge badge-neutral">' + esc(dateSpan) + '</span>' : '') + (range && !g.label ? ' <span class="badge badge-info">' + esc(safeText(range)) + '</span>' : '') + '</div>';
      html += '    <div style="font-size:0.8rem; color:var(--text-secondary);">';
      if (isFiniteNum(s.activity_count)) html += '活動筆數：' + fmtNum(s.activity_count, 0) + '｜';
      if (isFiniteNum(missCnt) && missCnt > 0) html += '<span class="badge badge-warn">無分區 ' + fmtNum(missCnt, 0) + ' 筆</span> ';
      if (unzonedMin !== null) html += '未分區差額（移動）：' + fmtNum(unzonedMin, 1) + ' 分';
      if (unzonedElapsedMin !== null) html += '（經過：' + fmtNum(unzonedElapsedMin, 1) + ' 分）';
      html += '    </div>';
      html += '  </div>';
      html += '  <div id="' + domId + '" class="chart-box-compact"></div>';
      html += '</div>';
    });

    wrap.innerHTML = html;

    var mobile = isMobileChartMode();
    var zNames = mobile
      ? ["Z1 恢復", "Z2 有氧", "Z3 節奏", "Z4 閾值", "Z5 最大"]
      : ["Zone 1（恢復）", "Zone 2（有氧基礎）", "Zone 3（節奏）", "Zone 4（閾值）", "Zone 5（最大）"];
    var zColors = ["#94a3b8", "#38bdf8", "#22c55e", "#f59e0b", "#ef4444"];
    var sportLabelMap = { treadmill: "跑步機", other_running: "其他跑步", strength: "阻力訓練", other: "其他運動", all: "合計" };

    if (hasByCat) {
      var chCat = initChart("chart-hrz-by-cat");
      if (chCat) {
        var catKeys = Object.keys(hz.by_category);
        var catSeries = zNames.map(function (zn, zi) {
          return {
            name: zn,
            type: "bar",
            stack: "hr",
            itemStyle: { color: zColors[zi] },
            data: catKeys.map(function (ck) {
              var zArr = asArray(getNested(hz.by_category, [ck, "zones"], []));
              var zObj = zArr[zi];
              return zObj ? Number((toNum(zObj.hours) || 0).toFixed(2)) : 0;
            })
          };
        });
        chCat.setOption({
          tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, confine: true },
          legend: mobile
            ? { bottom: 0, left: "center", itemWidth: 10, itemHeight: 8, itemGap: 6, textStyle: { fontSize: 11 } }
            : { top: 0, textStyle: { fontSize: 11 } },
          grid: mobile
            ? { top: 20, right: 16, bottom: 78, left: 66 }
            : { top: 32, right: 18, bottom: 28, left: 82 },
          xAxis: { type: "value", name: mobile ? "時" : "小時", nameTextStyle: { fontSize: 11 }, axisLabel: { fontSize: mobile ? 10 : 11 } },
          yAxis: { type: "category", data: catKeys.map(function (c) { return sportLabelMap[c] || c; }), axisLabel: { fontSize: mobile ? 11 : 12 } },
          series: catSeries
        });
      }
    }

    groups.forEach(function (g, idx) {
      var domId = "chart-hrz-" + idx;
      var ch = initChart(domId);
      if (!ch) return;
      var s = g.summary || g;
      var zones = s.zones || {};
      var zKeys = ["z1", "z2", "z3", "z4", "z5"];

      if (Array.isArray(zones)) {
        var arrVals = zNames.map(function (zn, zi) {
          var zObj = zones[zi] || {};
          var h = toNum(zObj.hours) !== null ? toNum(zObj.hours) : (isFiniteNum(zObj.seconds) ? zObj.seconds / 3600 : 0);
          var pct = toNum(zObj.pct_of_zoned_time);
          return {
            value: Number(h.toFixed(2)),
            pct: pct,
            itemStyle: { color: zColors[zi] }
          };
        });
        ch.setOption({
          tooltip: {
            trigger: "axis",
            axisPointer: { type: "shadow" },
            confine: true,
            formatter: function (params) {
              var p = params[0];
              var pct = p.data && p.data.pct !== null && p.data.pct !== undefined ? ("（" + fmtPct(p.data.pct, 1) + "）") : "";
              return esc(p.name) + "<br/>" + fmtNum(p.value, 2) + " 小時" + pct;
            }
          },
          grid: mobile
            ? { top: 28, right: 10, bottom: 34, left: 42 }
            : { top: 22, right: 16, bottom: 30, left: 52 },
          xAxis: { type: "category", data: zNames, axisLabel: { fontSize: mobile ? 10 : 11, interval: 0 } },
          yAxis: { type: "value", name: mobile ? "時" : "小時", nameTextStyle: { fontSize: 11 }, axisLabel: { fontSize: mobile ? 10 : 11 } },
          series: [{
            name: "時數",
            type: "bar",
            barMaxWidth: mobile ? 30 : 48,
            label: {
              show: !mobile,
              position: "top",
              fontSize: 11,
              formatter: function (p) { return p.data && p.data.pct !== null ? (fmtNum(p.value, 1) + "h (" + fmtNum(p.data.pct, 0) + "%)") : (fmtNum(p.value, 1) + "h"); }
            },
            data: arrVals
          }]
        });
      } else {
        var vals = zKeys.map(function (zk, zi) {
          var h = zones[zk + "_hours"] !== undefined ? zones[zk + "_hours"] : (isFiniteNum(zones[zk + "_sec"]) ? zones[zk + "_sec"] / 3600 : (toNum(zones[zk]) || 0));
          return { value: Number((toNum(h) || 0).toFixed(2)), itemStyle: { color: zColors[zi] } };
        });
        ch.setOption({
          tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, confine: true },
          grid: mobile
            ? { top: 28, right: 10, bottom: 34, left: 42 }
            : { top: 20, right: 16, bottom: 30, left: 52 },
          xAxis: { type: "category", data: zNames, axisLabel: { fontSize: mobile ? 10 : 11, interval: 0 } },
          yAxis: { type: "value", name: mobile ? "時" : "小時", nameTextStyle: { fontSize: 11 }, axisLabel: { fontSize: mobile ? 10 : 11 } },
          series: [{ name: "時數", type: "bar", barMaxWidth: mobile ? 30 : 48, data: vals }]
        });
      }
    });
  }

  function renderTreadmillSection(winObj) {
    var el = byId("chart-treadmill-eff");
    var tw = byId("treadmill-table-wrap");
    if (!el) return;
    var te = winObj.treadmill_efficiency || {};
    var buckets = asArray(te.buckets);
    if (buckets.length === 0) {
      el.innerHTML = '<div class="chart-empty">本區間內無足夠條件可比之跑步機紀錄（需滿足合理時長與有效心率／速度）。</div>';
      if (tw) tw.innerHTML = "";
      return;
    }

    var mobile = isMobileChartMode();
    var ch = initChart("chart-treadmill-eff");
    function getBucketEarlyHr(b) { return toNum(b.early_half ? b.early_half.avg_hr : b.early_avg_hr); }
    function getBucketLateHr(b) { return toNum(b.late_half ? b.late_half.avg_hr : b.late_avg_hr); }
    function getBucketLabel(b) { return b.speed_range_label || b.bucket_label || b.speed_bucket || "未命名桶"; }

    if (ch) {
      var labels = buckets.map(function (b) {
        var lbl = getBucketLabel(b);
        var n = toNum(b.n);
        if (mobile) {
          return safeText(lbl).replace(/\s*km\/h/i, "") + "\n(n=" + (n !== null ? n : "?") + ")";
        }
        return safeText(lbl) + "\n(n=" + (n !== null ? n : "?") + (n !== null && n < 5 ? " 不足" : "") + ")";
      });
      var hasEarlyLate = buckets.some(function (b) { return getBucketEarlyHr(b) !== null || getBucketLateHr(b) !== null; });

      var series = [];
      if (hasEarlyLate) {
        series.push({
          name: "前期平均心率",
          type: "bar",
          barMaxWidth: mobile ? 18 : 28,
          itemStyle: { color: "#60a5fa" },
          data: buckets.map(function (b) {
            var insufficient = (b.early_late_comparable === false) || (toNum(b.n) !== null && b.n < 5);
            return {
              value: getBucketEarlyHr(b),
              itemStyle: { color: insufficient ? "#cbd5e1" : "#60a5fa", borderColor: insufficient ? "#94a3b8" : "transparent", borderType: "dashed", borderWidth: insufficient ? 1 : 0 }
            };
          })
        });
        series.push({
          name: "後期平均心率",
          type: "bar",
          barMaxWidth: mobile ? 18 : 28,
          itemStyle: { color: "#0369a1" },
          data: buckets.map(function (b) {
            var insufficient = (b.early_late_comparable === false) || (toNum(b.n) !== null && b.n < 5);
            return {
              value: getBucketLateHr(b),
              itemStyle: { color: insufficient ? "#e2e8f0" : "#0369a1", borderColor: insufficient ? "#94a3b8" : "transparent", borderType: "dashed", borderWidth: insufficient ? 1 : 0 }
            };
          })
        });
      } else {
        series.push({
          name: "平均心率",
          type: "bar",
          barMaxWidth: mobile ? 24 : 34,
          data: buckets.map(function (b) {
            var insufficient = toNum(b.n) !== null && b.n < 5;
            return {
              value: toNum(b.avg_hr),
              itemStyle: { color: insufficient ? "#cbd5e1" : "#0f766e" }
            };
          })
        });
      }

      ch.setOption({
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow" },
          confine: true,
          formatter: function (params) {
            var idx = params[0].dataIndex;
            var b = buckets[idx];
            var lines = ["<strong>" + esc(safeText(getBucketLabel(b))) + "</strong>（n=" + esc(fmtNum(b.n, 0)) + "）"];
            if (b.avg_pace_min_per_km) lines.push("平均配速：" + esc(b.avg_pace_min_per_km) + " /km");
            if (toNum(b.n) !== null && b.n < 5) lines.push("<span style='color:#b45309'>⚠ 樣本不足（n &lt; 5），不作比較結論</span>");
            else if (b.early_late_comparable === false) lines.push("<span style='color:#b45309'>⚠ 前期或後期樣本不足（n &lt; 5），不作前後期比較</span>");
            params.forEach(function (p) {
              if (p.value !== null && p.value !== undefined) {
                lines.push(esc(p.seriesName) + "：" + fmtNum(p.value, 1) + " bpm");
              }
            });
            return lines.join("<br/>");
          }
        },
        legend: mobile
          ? { bottom: 0, left: "center", itemWidth: 10, itemHeight: 8, itemGap: 10, textStyle: { fontSize: 11 } }
          : { top: 0, textStyle: { fontSize: 12 } },
        grid: mobile
          ? { top: 34, right: 10, bottom: 76, left: 42 }
          : { top: 36, right: 20, bottom: 50, left: 52 },
        xAxis: {
          type: "category",
          data: labels,
          axisLabel: { fontSize: mobile ? 10 : 11, interval: mobile ? "auto" : 0, rotate: mobile ? 22 : 0, hideOverlap: true }
        },
        yAxis: { type: "value", name: "bpm", scale: true, nameTextStyle: { fontSize: 11 }, axisLabel: { fontSize: mobile ? 10 : 11 } },
        series: series
      });
    }

    if (tw) {
      var th = '<div class="table-scroll"><table class="data-table"><thead><tr><th>速度／配速桶</th><th class="num">樣本數 n</th><th class="num">平均心率</th><th class="num">前期平均 HR</th><th class="num">後期平均 HR</th><th class="num">差值（後−前）</th><th>可比狀態</th></tr></thead><tbody>';
      buckets.forEach(function (b) {
        var n = toNum(b.n);
        var lowN = n !== null && n < 5;
        var eHr = getBucketEarlyHr(b);
        var lHr = getBucketLateHr(b);
        var eN = b.early_half ? b.early_half.n : null;
        var lN = b.late_half ? b.late_half.n : null;
        var dHr = toNum(b.delta_hr_late_minus_early);
        th += '<tr>';
        th += '  <td class="item-name-main">' + esc(safeText(getBucketLabel(b))) + (b.avg_pace_min_per_km ? '<div class="item-name-sub">均速 ' + esc(fmtNum(b.avg_speed_kmh, 2)) + ' km/h · 配速 ' + esc(b.avg_pace_min_per_km) + '</div>' : '') + '</td>';
        th += '  <td class="num">' + esc(fmtNum(n, 0)) + (eN !== null && lN !== null ? '<div class="item-name-sub">前 ' + eN + ' ／ 後 ' + lN + '</div>' : '') + '</td>';
        th += '  <td class="num">' + esc(fmtNum(b.avg_hr, 1)) + ' bpm</td>';
        th += '  <td class="num">' + (eHr !== null ? esc(fmtNum(eHr, 1)) : '—') + '</td>';
        th += '  <td class="num">' + (lHr !== null ? esc(fmtNum(lHr, 1)) : '—') + '</td>';
        th += '  <td class="num">' + (dHr !== null ? esc(fmtSignedNum(dHr, 2)) : '—') + '</td>';
        th += '  <td>' + (lowN ? '<span class="badge badge-warn">樣本不足 (n &lt; 5)</span>' : (b.early_late_comparable === false ? '<span class="badge badge-warn">單側樣本不足</span>' : '<span class="badge badge-good">可參考比較</span>')) + '</td>';
        th += '</tr>';
      });
      th += '</tbody></table></div>';
      var tNote = te.limitation_note || te.note || "";
      if (tNote) th += '<p class="chart-footnote">' + esc(safeText(tNote)) + '</p>';
      tw.innerHTML = th;
      linkifyGlossaryTerms(tw);
    }
  }

  function renderSyncCharts(winObj) {
    var daily = asArray(getNested(winObj, ["series", "daily"], []));
    if (daily.length === 0) {
      ["chart-sync-rhr-hrv", "chart-hrv-status", "chart-sync-sleep", "chart-sync-body", "chart-sync-load"].forEach(function (id) {
        var el = byId(id);
        if (el) el.innerHTML = '<div class="chart-empty">尚無每日時間序列資料</div>';
      });
      return;
    }

    var mobile = isMobileChartMode();
    var dates = daily.map(function (d) { return d.date; });
    var isLongSpan = dates.length > 400;
    var xAxisFmt = mobile
      ? function (v) {
          if (!v || v.length < 10) return v || "";
          return isLongSpan ? v.slice(2, 7) : v.slice(5);
        }
      : undefined;
    var markLine = buildCheckupMarkLines(winObj, dates);
    var sharedZoomInside = { type: "inside", xAxisIndex: 0, filterMode: "none" };
    var sharedZoomSlider = { type: "slider", xAxisIndex: 0, height: mobile ? 16 : 18, bottom: mobile ? 4 : 6, filterMode: "none" };
    var mobileLegendBase = { bottom: 0, left: "center", itemWidth: 10, itemHeight: 8, itemGap: 6, textStyle: { fontSize: 10.5 } };

    /* Chart A: RHR + HRV */
    var chA = initChart("chart-sync-rhr-hrv");
    if (chA) {
      chA.setOption({
        tooltip: { trigger: "axis", axisPointer: { type: "cross" }, confine: true },
        legend: mobile ? mobileLegendBase : { top: 0, textStyle: { fontSize: 11.5 } },
        grid: mobile ? { top: 30, right: 42, bottom: 70, left: 42 } : { top: 50, right: 52, bottom: 50, left: 50 },
        xAxis: { type: "category", data: dates, boundaryGap: false, axisLabel: { fontSize: mobile ? 10 : 11, hideOverlap: true, formatter: xAxisFmt } },
        yAxis: [
          { type: "value", name: mobile ? "bpm" : "RHR (bpm)", scale: true, nameTextStyle: { fontSize: mobile ? 10 : 11 }, axisLabel: { fontSize: mobile ? 10 : 11 } },
          { type: "value", name: mobile ? "ms" : "HRV (ms)", scale: true, nameTextStyle: { fontSize: mobile ? 10 : 11 }, axisLabel: { fontSize: mobile ? 10 : 11 }, splitLine: { show: false } }
        ],
        dataZoom: [sharedZoomInside, { type: "slider", xAxisIndex: 0, show: false, filterMode: "none" }],
        series: [
          {
            name: "靜止心率 (RHR)",
            type: "line",
            yAxisIndex: 0,
            showSymbol: false,
            connectNulls: false,
            lineStyle: { color: "#dc2626", width: 2 },
            itemStyle: { color: "#dc2626" },
            data: daily.map(function (d) { return toNum(d.rhr !== undefined ? d.rhr : d.resting_hr); }),
            markLine: markLine
          },
          {
            name: "HRV 昨夜平均",
            type: "line",
            yAxisIndex: 1,
            showSymbol: false,
            connectNulls: false,
            lineStyle: { color: "#0369a1", width: 2 },
            itemStyle: { color: "#0369a1" },
            data: daily.map(function (d) { return toNum(d.hrv_last_night_avg !== undefined ? d.hrv_last_night_avg : d.hrv); })
          },
          {
            name: "HRV 原廠週平均",
            type: "line",
            yAxisIndex: 1,
            showSymbol: false,
            connectNulls: false,
            lineStyle: { color: "#0f766e", width: 1.6, type: "dashed" },
            itemStyle: { color: "#0f766e" },
            data: daily.map(function (d) { return toNum(d.hrv_weekly_avg); })
          }
        ]
      });
    }

    /* HRV Status Distribution bar */
    var chHrvStatus = initChart("chart-hrv-status");
    if (chHrvStatus) {
      var dist = getNested(winObj, ["recovery_and_health", "hrv", "status_distribution"], null);
      if (!dist || typeof dist !== "object") {
        dist = {};
        daily.forEach(function (d) {
          if (d.hrv_status) {
            dist[d.hrv_status] = (dist[d.hrv_status] || 0) + 1;
          }
        });
      }
      var statusOrder = [
        ["BALANCED", "平衡", "#15803d"],
        ["UNBALANCED", "不平衡", "#d97706"],
        ["LOW", "偏低", "#b91c1c"],
        ["NONE", "無狀態", "#94a3b8"]
      ];
      var sCats = [];
      var sVals = [];
      statusOrder.forEach(function (s) {
        sCats.push(s[1]);
        sVals.push({ value: toNum(dist[s[0]]) || 0, itemStyle: { color: s[2] } });
      });
      chHrvStatus.setOption({
        title: { text: "HRV 狀態分布（天數）", left: "center", top: 2, textStyle: { fontSize: 13, fontWeight: 700, color: "#0f172a" } },
        tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, confine: true },
        grid: mobile ? { top: 36, right: 30, bottom: 28, left: 54 } : { top: 42, right: 36, bottom: 34, left: 62 },
        xAxis: { type: "value", name: "天", nameTextStyle: { fontSize: 11 }, axisLabel: { fontSize: mobile ? 10 : 11 } },
        yAxis: { type: "category", data: sCats, axisLabel: { fontSize: mobile ? 11 : 12 } },
        series: [{ name: "天數", type: "bar", barMaxWidth: 26, label: { show: true, position: "right", fontSize: 11 }, data: sVals }]
      });
    }

    /* Chart B: Sleep */
    var chB = initChart("chart-sync-sleep");
    if (chB) {
      chB.setOption({
        tooltip: { trigger: "axis", axisPointer: { type: "cross" }, confine: true },
        legend: mobile ? mobileLegendBase : { top: 0, textStyle: { fontSize: 11.5 } },
        grid: mobile ? { top: 30, right: 42, bottom: 70, left: 42 } : { top: 50, right: 52, bottom: 50, left: 50 },
        xAxis: { type: "category", data: dates, boundaryGap: false, axisLabel: { fontSize: mobile ? 10 : 11, hideOverlap: true, formatter: xAxisFmt } },
        yAxis: [
          { type: "value", name: mobile ? "時" : "小時", nameTextStyle: { fontSize: mobile ? 10 : 11 }, axisLabel: { fontSize: mobile ? 10 : 11 } },
          { type: "value", name: mobile ? "分" : "分數", min: 0, max: 100, nameTextStyle: { fontSize: mobile ? 10 : 11 }, axisLabel: { fontSize: mobile ? 10 : 11 }, splitLine: { show: false } }
        ],
        dataZoom: [sharedZoomInside, { type: "slider", xAxisIndex: 0, show: false, filterMode: "none" }],
        series: [
          {
            name: "總睡眠時數",
            type: "line",
            yAxisIndex: 0,
            showSymbol: false,
            connectNulls: false,
            lineStyle: { color: "#1d4ed8", width: 2 },
            itemStyle: { color: "#1d4ed8" },
            data: daily.map(function (d) { return toNum(d.sleep_hours !== undefined ? d.sleep_hours : d.total_sleep_hours); }),
            markLine: markLine
          },
          {
            name: "深睡時數",
            type: "bar",
            yAxisIndex: 0,
            stack: "sleep_stages",
            barMaxWidth: 8,
            itemStyle: { color: "rgba(30, 64, 175, 0.45)" },
            data: daily.map(function (d) { return toNum(d.deep_hours !== undefined ? d.deep_hours : d.deep_sleep_hours); })
          },
          {
            name: "REM 時數",
            type: "bar",
            yAxisIndex: 0,
            stack: "sleep_stages",
            barMaxWidth: 8,
            itemStyle: { color: "rgba(14, 165, 233, 0.45)" },
            data: daily.map(function (d) { return toNum(d.rem_hours !== undefined ? d.rem_hours : d.rem_sleep_hours); })
          },
          {
            name: "睡眠分數",
            type: "line",
            yAxisIndex: 1,
            showSymbol: false,
            connectNulls: false,
            lineStyle: { color: "#0f766e", width: 1.8, type: "dashed" },
            itemStyle: { color: "#0f766e" },
            data: daily.map(function (d) { return toNum(d.sleep_score); })
          }
        ]
      });
    }

    /* Chart C: Weight, Stress, Body Battery */
    var chC = initChart("chart-sync-body");
    if (chC) {
      chC.setOption({
        tooltip: { trigger: "axis", axisPointer: { type: "cross" }, confine: true },
        legend: mobile ? mobileLegendBase : { top: 0, textStyle: { fontSize: 11.5 } },
        grid: mobile ? { top: 30, right: 42, bottom: 80, left: 42 } : { top: 50, right: 52, bottom: 50, left: 50 },
        xAxis: { type: "category", data: dates, boundaryGap: false, axisLabel: { fontSize: mobile ? 10 : 11, hideOverlap: true, formatter: xAxisFmt } },
        yAxis: [
          { type: "value", name: mobile ? "指數" : "指數 (0 至 100)", min: 0, max: 100, nameTextStyle: { fontSize: mobile ? 10 : 11 }, axisLabel: { fontSize: mobile ? 10 : 11 } },
          { type: "value", name: mobile ? "kg" : "體重 (kg)", scale: true, nameTextStyle: { fontSize: mobile ? 10 : 11 }, axisLabel: { fontSize: mobile ? 10 : 11 }, splitLine: { show: false } }
        ],
        dataZoom: [sharedZoomInside, { type: "slider", xAxisIndex: 0, show: false, filterMode: "none" }],
        series: [
          {
            name: "壓力平均",
            type: "line",
            yAxisIndex: 0,
            showSymbol: false,
            connectNulls: false,
            lineStyle: { color: "#d97706", width: 1.8 },
            itemStyle: { color: "#d97706" },
            data: daily.map(function (d) { return toNum(d.stress_avg); }),
            markLine: markLine
          },
          {
            name: "BB 最高",
            type: "line",
            yAxisIndex: 0,
            showSymbol: false,
            connectNulls: false,
            lineStyle: { color: "#15803d", width: 1.5 },
            itemStyle: { color: "#15803d" },
            data: daily.map(function (d) { return toNum(d.bb_max !== undefined ? d.bb_max : d.body_battery_max); })
          },
          {
            name: "BB 最低",
            type: "line",
            yAxisIndex: 0,
            showSymbol: false,
            connectNulls: false,
            lineStyle: { color: "#94a3b8", width: 1.2, type: "dotted" },
            itemStyle: { color: "#94a3b8" },
            data: daily.map(function (d) { return toNum(d.bb_min !== undefined ? d.bb_min : d.body_battery_min); })
          },
          {
            name: "BB 充電",
            type: "bar",
            yAxisIndex: 0,
            barMaxWidth: 6,
            itemStyle: { color: "rgba(22, 163, 74, 0.25)" },
            data: daily.map(function (d) { return toNum(d.bb_charged !== undefined ? d.bb_charged : d.body_battery_charged); })
          },
          {
            name: "體重 (kg)",
            type: "line",
            yAxisIndex: 1,
            showSymbol: true,
            symbolSize: 4,
            connectNulls: false,
            lineStyle: { color: "#4f46e5", width: 2 },
            itemStyle: { color: "#4f46e5" },
            data: daily.map(function (d) { return toNum(d.weight_kg !== undefined ? d.weight_kg : d.weight); })
          }
        ]
      });
    }

    /* Chart D: TE, Activity Load vs ZIP Acute/Chronic Load, VO2 Max */
    var chD = initChart("chart-sync-load");
    if (chD) {
      chD.setOption({
        tooltip: { trigger: "axis", axisPointer: { type: "cross" }, confine: true },
        legend: mobile
          ? { bottom: 26, left: "center", itemWidth: 10, itemHeight: 8, itemGap: 6, textStyle: { fontSize: 10 } }
          : { top: 0, textStyle: { fontSize: 11.5 } },
        grid: mobile ? { top: 30, right: 42, bottom: 114, left: 42 } : { top: 56, right: 56, bottom: 58, left: 52 },
        xAxis: { type: "category", data: dates, boundaryGap: false, axisLabel: { fontSize: mobile ? 10 : 11, hideOverlap: true, formatter: xAxisFmt } },
        yAxis: [
          { type: "value", name: "負荷", nameTextStyle: { fontSize: mobile ? 10 : 11 }, axisLabel: { fontSize: mobile ? 10 : 11 } },
          { type: "value", name: mobile ? "VO2/TE" : "VO2 Max ／ TE", scale: true, nameTextStyle: { fontSize: mobile ? 10 : 11 }, axisLabel: { fontSize: mobile ? 10 : 11 }, splitLine: { show: false } }
        ],
        dataZoom: [sharedZoomInside, sharedZoomSlider],
        series: [
          {
            name: "當日活動負荷（非急性）",
            type: "bar",
            yAxisIndex: 0,
            barMaxWidth: 8,
            itemStyle: { color: "rgba(14, 165, 233, 0.55)" },
            data: daily.map(function (d) { return toNum(d.activity_training_load_sum !== undefined ? d.activity_training_load_sum : (d.activity_training_load !== undefined ? d.activity_training_load : d.training_load)); }),
            markLine: markLine
          },
          {
            name: "ZIP 急性負荷",
            type: "line",
            yAxisIndex: 0,
            showSymbol: false,
            connectNulls: false,
            lineStyle: { color: "#b91c1c", width: 2 },
            itemStyle: { color: "#b91c1c" },
            data: daily.map(function (d) { return toNum(d.atl_acute !== undefined ? d.atl_acute : (d.acute_load !== undefined ? d.acute_load : d.daily_training_load_acute)); })
          },
          {
            name: "ZIP 慢性負荷",
            type: "line",
            yAxisIndex: 0,
            showSymbol: false,
            connectNulls: false,
            lineStyle: { color: "#475569", width: 1.8, type: "dashed" },
            itemStyle: { color: "#475569" },
            data: daily.map(function (d) { return toNum(d.atl_chronic !== undefined ? d.atl_chronic : (d.chronic_load !== undefined ? d.chronic_load : d.daily_training_load_chronic)); })
          },
          {
            name: "VO2 Max",
            type: "line",
            yAxisIndex: 1,
            showSymbol: true,
            symbolSize: 4,
            connectNulls: false,
            lineStyle: { color: "#0f766e", width: 2.2 },
            itemStyle: { color: "#0f766e" },
            data: daily.map(function (d) { return toNum(d.vo2_max); })
          },
          {
            name: "有氧 TE（當日最大）",
            type: "scatter",
            yAxisIndex: 1,
            symbolSize: 6,
            itemStyle: { color: "rgba(3, 105, 161, 0.7)" },
            data: daily.map(function (d) { return toNum(d.aerobic_te_max !== undefined ? d.aerobic_te_max : d.aerobic_te); })
          },
          {
            name: "無氧 TE（當日最大）",
            type: "scatter",
            yAxisIndex: 1,
            symbol: "diamond",
            symbolSize: 6,
            itemStyle: { color: "rgba(180, 83, 9, 0.75)" },
            data: daily.map(function (d) { return toNum(d.anaerobic_te_max !== undefined ? d.anaerobic_te_max : d.anaerobic_te); })
          }
        ]
      });
    }

    /* Connect charts so tooltip and dataZoom stay synchronized */
    var connected = [chA, chB, chC, chD].filter(Boolean);
    if (window.echarts && connected.length > 1) {
      connected.forEach(function (c) { c.group = SYNC_GROUP_NAME; });
      window.echarts.connect(SYNC_GROUP_NAME);
      state.syncCharts = connected;
    }
  }

  /* --------------------------------------------------------------------------
   * Tab 4: Correlations
   * -------------------------------------------------------------------------- */
  function renderCorrelationsTab() {
    var root = byId("correlations-content");
    if (!root) return;
    var corr = getNested(state.data, ["analysis_report", "correlations"], {}) || {};
    var topics = asArray(corr.topics);
    if (topics.length === 0) {
      topics = asArray(getNested(state.data, ["analysis_report", "correlation_insights"], [])).map(function (it) {
        return {
          id: it.id,
          title: it.title,
          timeframe_note: it.timeframe_note,
          verified_facts: asArray(it.facts || it.verified_facts),
          inferences: asArray(it.inferences),
          limitations: asArray(it.limitations)
        };
      });
    }

    var html = "";
    html += '<div class="notice notice-info">';
    html += '  <div class="notice-title">體檢區間內 Garmin 涵蓋範圍與解讀原則</div>';
    html += '  <div><strong>實際涵蓋指標：</strong>' + esc(safeText(corr.covered_metrics_summary, "請以 Garmin 成果分頁之指標涵蓋率明細表為準")) + '</div>';
    if (corr.cutoff_note) html += '  <div style="margin-top:4px"><strong>截止日說明：</strong>' + esc(safeText(corr.cutoff_note)) + '</div>';
    html += '  <div style="margin-top:4px">嚴格區分「已驗證事實」、「推論（非因果）」與「資料限制」，不將相關性解讀為醫療因果。</div>';
    html += '</div>';

    if (topics.length === 0) {
      html += '<div class="notice notice-neutral">尚未提供關聯解讀主題內容。</div>';
      root.innerHTML = html;
      return;
    }

    topics.forEach(function (t) {
      var facts = asArray(t.verified_facts);
      var infers = asArray(t.inferences);
      var limits = asArray(t.limitations);
      html += '<div class="corr-card">';
      html += '  <div class="corr-card-head">';
      html += '    <h3 class="corr-card-title">' + esc(safeText(t.title)) + '</h3>';
      if (t.timeframe_note) html += '    <span class="badge badge-neutral">' + esc(safeText(t.timeframe_note)) + '</span>';
      html += '  </div>';
      html += '  <div class="corr-grid">';

      html += '    <div class="corr-col corr-col-facts">';
      html += '      <div class="corr-col-title">● 已驗證事實</div>';
      html += renderCorrList(facts, "尚無列示事實");
      html += '    </div>';

      html += '    <div class="corr-col corr-col-infer">';
      html += '      <div class="corr-col-title">◐ 推論（非因果）</div>';
      html += renderCorrList(infers, "尚無列示推論");
      html += '    </div>';

      html += '    <div class="corr-col corr-col-limit">';
      html += '      <div class="corr-col-title">! 資料限制</div>';
      html += renderCorrList(limits, "尚無列示限制");
      html += '    </div>';

      html += '  </div>';
      html += '</div>';
    });

    root.innerHTML = html;
    linkifyGlossaryTerms(root);
  }

  function renderCorrList(arr, emptyTxt) {
    if (!arr.length) return '<p class="item-name-sub" style="margin:0">' + esc(emptyTxt) + '</p>';
    return '<ul class="corr-list">' + arr.map(function (s) { return '<li>' + esc(safeText(s)) + '</li>'; }).join("") + '</ul>';
  }

  /* --------------------------------------------------------------------------
   * Tab 5: Action Plan
   * -------------------------------------------------------------------------- */
  function renderActionsTab() {
    var root = byId("actions-content");
    if (!root) return;
    var items = asArray(getNested(state.data, ["analysis_report", "action_plan"], []));

    var html = "";
    if (!state.storageAvailable) {
      html += '<div class="notice notice-warn">';
      html += '  <div class="notice-title"><span class="badge badge-warn">記憶體模式</span><span>瀏覽器限制 <code>localStorage</code> 存取</span></div>';
      html += '  <div>偵測到本頁環境無法存取 <code>localStorage</code>（原因：' + esc(safeText(state.storageErrorMsg, "安全限制")) + '）。勾選狀態已自動切換至當次記憶體模式，關閉或重新整理頁面後將會重設。</div>';
      html += '</div>';
    }

    var total = items.length;
    var doneCount = 0;
    var byPrio = { P0: { total: 0, done: 0 }, P1: { total: 0, done: 0 }, P2: { total: 0, done: 0 } };
    items.forEach(function (it, idx) {
      var id = it.id || ("action-" + idx);
      var p = String(it.priority || "P2").toUpperCase();
      if (!byPrio[p]) byPrio[p] = { total: 0, done: 0 };
      byPrio[p].total += 1;
      if (state.actionState[id]) {
        doneCount += 1;
        byPrio[p].done += 1;
      }
    });
    var pct = total > 0 ? Math.round(doneCount / total * 100) : 0;

    html += '<div class="action-summary-bar">';
    html += '  <div class="action-summary-top">';
    html += '    <div>';
    html += '      <strong>整體執行進度：</strong><span class="num">' + doneCount + ' ／ ' + total + ' 項（' + pct + '%）</span>';
    html += '      <span style="margin-left:12px; font-size:0.84rem; color:var(--text-secondary);">';
    html += '        <span class="badge badge-bad">P0</span> ' + byPrio.P0.done + '／' + byPrio.P0.total + ' · ';
    html += '        <span class="badge badge-info">P1</span> ' + byPrio.P1.done + '／' + byPrio.P1.total + ' · ';
    html += '        <span class="badge badge-teal">P2</span> ' + byPrio.P2.done + '／' + byPrio.P2.total;
    html += '      </span>';
    html += '    </div>';
    html += '    <div class="action-toolbar no-print">';
    if (state.confirmResetActions) {
      html += '      <span class="inline-confirm">確定清除全部勾選？';
      html += '        <button type="button" class="btn btn-danger-ghost btn-sm" id="btn-confirm-clear-yes">確定清除</button>';
      html += '        <button type="button" class="btn btn-secondary btn-sm" id="btn-confirm-clear-no">取消</button>';
      html += '      </span>';
    } else {
      html += '      <button type="button" class="btn btn-secondary btn-sm" id="btn-clear-actions">清除全部勾選</button>';
    }
    html += '    </div>';
    html += '  </div>';
    html += '  <div class="progress-track"><div class="progress-fill is-good" style="width:' + pct + '%"></div></div>';
    html += '</div>';

    if (items.length === 0) {
      html += '<div class="notice notice-neutral">尚未提供行動清單項目。</div>';
      root.innerHTML = html;
      return;
    }

    var groups = ["P0", "P1", "P2"];
    groups.forEach(function (prio) {
      var groupItems = [];
      items.forEach(function (it, idx) {
        if (String(it.priority || "P2").toUpperCase() === prio) {
          groupItems.push({ item: it, id: it.id || ("action-" + idx) });
        }
      });
      if (groupItems.length === 0) return;
      var pm = priorityMeta(prio);
      html += '<div class="action-group">';
      html += '  <div class="action-group-header">';
      html += '    <h3><span class="badge ' + pm.cls + '">' + esc(pm.code) + '</span><span>' + esc(pm.title.replace(/^P\d\s*/, "")) + '</span></h3>';
      html += '    <span class="item-name-sub">' + byPrio[prio].done + ' ／ ' + byPrio[prio].total + ' 已完成</span>';
      html += '  </div>';

      groupItems.forEach(function (entry) {
        var it = entry.item;
        var id = entry.id;
        var checked = Boolean(state.actionState[id]);
        var stepsHtml = "";
        if (Array.isArray(it.steps)) {
          stepsHtml = "<ul>" + it.steps.map(function (st) { return "<li>" + esc(safeText(st)) + "</li>"; }).join("") + "</ul>";
        } else {
          stepsHtml = esc(safeText(it.steps || it.how_to));
        }

        html += '<div class="action-item ' + (checked ? "is-done" : "") + '" data-action-item-id="' + esc(id) + '">';
        html += '  <div><input type="checkbox" class="action-checkbox" data-action-id="' + esc(id) + '"' + (checked ? " checked" : "") + ' aria-label="標記完成：' + esc(safeText(it.title)) + '" /></div>';
        html += '  <div>';
        html += '    <div class="action-item-head">';
        html += '      <span class="badge ' + pm.cls + '">' + esc(pm.code) + '</span>';
        if (it.category) html += '      <span class="badge badge-neutral">' + esc(safeText(it.category)) + '</span>';
        html += '      <span class="action-item-title">' + esc(safeText(it.title)) + '</span>';
        if (checked) html += '      <span class="badge badge-good">已完成</span>';
        html += '    </div>';
        html += '    <div class="action-meta-grid">';
        html += '      <div class="action-meta-block"><span class="action-meta-label">依據</span><div class="action-meta-text">' + esc(safeText(it.rationale || it.evidence)) + '</div></div>';
        html += '      <div class="action-meta-block"><span class="action-meta-label">可衡量目標</span><div class="action-meta-text">' + esc(safeText(it.measurable_target || it.target)) + '</div></div>';
        html += '      <div class="action-meta-block"><span class="action-meta-label">具體做法</span><div class="action-meta-text">' + stepsHtml + '</div></div>';
        html += '      <div class="action-meta-block"><span class="action-meta-label">複核時間與指引出處</span><div class="action-meta-text">複核：' + esc(safeText(it.review_timeline || it.review_date)) + (it.reference ? '<br/>出處：' + esc(safeText(it.reference)) : '') + '</div></div>';
        html += '    </div>';
        html += '  </div>';
        html += '</div>';
      });

      html += '</div>';
    });

    root.innerHTML = html;
    linkifyGlossaryTerms(root);

    root.querySelectorAll(".action-checkbox").forEach(function (cb) {
      cb.addEventListener("change", function () {
        var id = cb.getAttribute("data-action-id");
        state.actionState[id] = Boolean(cb.checked);
        saveActionStorage();
        renderActionsTab();
      });
    });

    var btnClear = byId("btn-clear-actions");
    if (btnClear) {
      btnClear.addEventListener("click", function () {
        state.confirmResetActions = true;
        renderActionsTab();
      });
    }
    var btnYes = byId("btn-confirm-clear-yes");
    if (btnYes) {
      btnYes.addEventListener("click", function () {
        state.actionState = {};
        state.confirmResetActions = false;
        saveActionStorage();
        renderActionsTab();
      });
    }
    var btnNo = byId("btn-confirm-clear-no");
    if (btnNo) {
      btnNo.addEventListener("click", function () {
        state.confirmResetActions = false;
        renderActionsTab();
      });
    }
  }

  /* --------------------------------------------------------------------------
   * Tab 6: Glossary & Safe Sitewide Term Linkification
   * -------------------------------------------------------------------------- */
  var GLOSSARY_SKIP_TAGS = {
    A: true,
    BUTTON: true,
    INPUT: true,
    SELECT: true,
    TEXTAREA: true,
    SVG: true,
    CANVAS: true,
    CODE: true,
    SCRIPT: true,
    STYLE: true,
    OPTION: true
  };

  var TAB_DISPLAY_NAMES = {
    overview: "1. 總覽",
    checkup: "2. 健檢比較",
    garmin: "3. Garmin 成果",
    correlations: "4. 關聯解讀",
    actions: "5. 行動清單",
    glossary: "6. 專有名詞解釋"
  };

  function normalizeTermAnchorId(rawId) {
    var s = String(rawId || "").trim();
    if (!s) return "";
    return s.indexOf("term-") === 0 ? s : ("term-" + s);
  }

  function escapeRegex(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function isAsciiWordLike(str) {
    return /^[A-Za-z0-9][A-Za-z0-9\s\-/\.]*$/.test(str);
  }

  function buildGlossaryIndex() {
    var list = asArray(getNested(state.data, ["analysis_report", "glossary"], []));
    var aliasMap = {};
    var entries = [];
    var byAnchor = {};

    list.forEach(function (item, idx) {
      if (!item || typeof item !== "object") return;
      var anchorId = normalizeTermAnchorId(item.id || ("g-" + idx));
      var term = safeText(item.term, "");
      if (!term) return;
      var entry = {
        anchorId: anchorId,
        rawId: item.id || anchorId,
        term: term,
        shortLabel: item.short_label ? safeText(item.short_label, "") : "",
        category: item.category ? safeText(item.category, "其他") : "其他",
        aliases: asArray(item.aliases),
        summary: safeText(item.summary, ""),
        explanation: safeText(item.explanation, ""),
        referenceContext: item.reference_context ? safeText(item.reference_context, "") : ""
      };
      entries.push(entry);
      byAnchor[anchorId] = entry;

      var candidates = [entry.term];
      if (entry.shortLabel && entry.shortLabel.length >= 2) candidates.push(entry.shortLabel);
      entry.aliases.forEach(function (al) {
        if (al !== null && al !== undefined) candidates.push(String(al));
      });
      candidates.forEach(function (c) {
        var trimmed = c.trim();
        if (!trimmed || trimmed.length < 2) return;
        var key = isAsciiWordLike(trimmed) ? trimmed.toLowerCase() : trimmed;
        if (!aliasMap[key]) {
          aliasMap[key] = { text: trimmed, entry: entry, ascii: isAsciiWordLike(trimmed) };
        }
      });
    });

    var sortedAliases = Object.keys(aliasMap).map(function (k) { return aliasMap[k]; });
    sortedAliases.sort(function (a, b) {
      return b.text.length - a.text.length;
    });

    /* Build single-pass alternation regex (longest first) with ASCII boundary guard */
    var regex = null;
    if (sortedAliases.length > 0) {
      var parts = sortedAliases.map(function (item) {
        var escPat = escapeRegex(item.text);
        if (item.ascii) {
          return "(?<![A-Za-z0-9\\-])" + escPat + "(?![A-Za-z0-9\\-])";
        }
        return escPat;
      });
      try {
        regex = new RegExp("(" + parts.join("|") + ")", "gi");
      } catch (e) {
        /* Fallback without lookbehind if browser lacks support */
        var fbParts = sortedAliases.map(function (item) { return escapeRegex(item.text); });
        regex = new RegExp("(" + fbParts.join("|") + ")", "gi");
      }
    }

    state.glossaryIndex = {
      entries: entries,
      byAnchor: byAnchor,
      aliasMap: aliasMap,
      regex: regex
    };
    return state.glossaryIndex;
  }

  function lookupGlossaryEntry(matchedText) {
    if (!state.glossaryIndex) return null;
    var map = state.glossaryIndex.aliasMap;
    if (map[matchedText]) return map[matchedText].entry;
    var lower = matchedText.toLowerCase();
    if (map[lower]) return map[lower].entry;
    return null;
  }

  function shouldSkipNodeForLinkify(node) {
    var cur = node.parentNode;
    while (cur && cur.nodeType === 1) {
      var tag = (cur.tagName || "").toUpperCase();
      if (GLOSSARY_SKIP_TAGS[tag]) return true;
      if (cur.classList && (cur.classList.contains("no-term-link") || cur.classList.contains("term-link"))) {
        return true;
      }
      if (cur.id === "panel-glossary") return true;
      cur = cur.parentNode;
    }
    return false;
  }

  function linkifyGlossaryTerms(rootEl) {
    if (!rootEl || !state.glossaryIndex || !state.glossaryIndex.regex) return;
    if (typeof document.createTreeWalker !== "function" || typeof NodeFilter === "undefined") return;

    var rx = state.glossaryIndex.regex;
    var walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, null, false);
    var textNodes = [];
    var node;
    while ((node = walker.nextNode())) {
      if (!node.nodeValue || node.nodeValue.trim().length < 2) continue;
      if (shouldSkipNodeForLinkify(node)) continue;
      textNodes.push(node);
    }

    textNodes.forEach(function (tn) {
      var text = tn.nodeValue;
      rx.lastIndex = 0;
      if (!rx.test(text)) return;
      rx.lastIndex = 0;

      var frag = document.createDocumentFragment();
      var lastIdx = 0;
      var m;
      var changed = false;
      while ((m = rx.exec(text)) !== null) {
        var matched = m[0];
        var entry = lookupGlossaryEntry(matched);
        if (!entry) continue;

        /* Extra safety boundary guard for ASCII acronyms even under fallback regex */
        if (isAsciiWordLike(matched)) {
          var prevCh = m.index > 0 ? text.charAt(m.index - 1) : "";
          var nextCh = (m.index + matched.length) < text.length ? text.charAt(m.index + matched.length) : "";
          if (/[A-Za-z0-9\-]/.test(prevCh) || /[A-Za-z0-9\-]/.test(nextCh)) {
            continue;
          }
        }

        if (m.index > lastIdx) {
          frag.appendChild(document.createTextNode(text.slice(lastIdx, m.index)));
        }
        var a = document.createElement("a");
        a.setAttribute("href", "#" + entry.anchorId);
        a.setAttribute("data-term-id", entry.anchorId);
        a.className = "term-link";
        a.setAttribute("title", "查看專有名詞解釋：" + entry.term + (entry.summary ? ("｜" + entry.summary) : ""));
        a.textContent = matched;
        frag.appendChild(a);

        lastIdx = m.index + matched.length;
        changed = true;
        if (m[0].length === 0) rx.lastIndex++;
      }

      if (!changed) return;
      if (lastIdx < text.length) {
        frag.appendChild(document.createTextNode(text.slice(lastIdx)));
      }
      if (tn.parentNode) {
        tn.parentNode.replaceChild(frag, tn);
      }
    });
  }

  function updateGlossaryFloatingReturn() {
    var bar = byId("glossary-floating-return");
    var btnBack = byId("btn-glossary-floating-back");
    if (!bar) return;
    var show = Boolean(
      state.data &&
      state.activeTab === "glossary" &&
      state.glossaryReturn &&
      !state.glossaryReturnDismissed &&
      !state.printExpanded
    );
    bar.hidden = !show;
    document.body.classList.toggle("has-glossary-floating", show);
    if (show && btnBack && state.glossaryReturn) {
      btnBack.textContent = "← 返回「" + safeText(state.glossaryReturn.tabLabel) + "」原位置";
    }
  }

  function openTermModal(anchorId, clickedEl) {
    var idx = state.glossaryIndex || buildGlossaryIndex();
    var entry = idx.byAnchor[anchorId];
    if (!entry) {
      jumpToGlossaryTerm(anchorId, clickedEl);
      return;
    }

    var backdrop = byId("term-modal-backdrop");
    var titleEl = byId("term-modal-title");
    var catEl = byId("term-modal-category");
    var bodyEl = byId("term-modal-body");
    var dismissBtn = byId("btn-term-modal-dismiss");
    if (!backdrop || !titleEl || !bodyEl) {
      jumpToGlossaryTerm(anchorId, clickedEl);
      return;
    }

    var displayTitle = entry.term;
    if (entry.shortLabel && entry.term.toLowerCase().indexOf(entry.shortLabel.toLowerCase()) === -1) {
      displayTitle += "（" + entry.shortLabel + "）";
    }
    titleEl.textContent = displayTitle;
    if (catEl) catEl.textContent = entry.category || "專有名詞";

    var bodyHtml = "";
    if (entry.summary) {
      bodyHtml += '<p class="term-modal-summary">' + esc(entry.summary) + '</p>';
    }
    if (entry.explanation) {
      bodyHtml += '<p class="term-modal-explanation">' + esc(entry.explanation) + '</p>';
    }
    if (entry.referenceContext) {
      bodyHtml += '<div class="term-modal-ref"><strong>報告判讀脈絡：</strong>' + esc(entry.referenceContext) + '</div>';
    }
    if (entry.aliases && entry.aliases.length > 0) {
      bodyHtml += '<div class="term-modal-aliases">常見對應詞：' + esc(entry.aliases.join("、")) + '</div>';
    }
    bodyEl.innerHTML = bodyHtml;

    state.activeModalTerm = {
      anchorId: anchorId,
      fromTab: state.activeTab,
      scrollY: window.scrollY || window.pageYOffset || 0,
      triggerEl: clickedEl || null
    };

    backdrop.hidden = false;
    document.body.classList.add("modal-open");
    try {
      if (window.history && typeof window.history.pushState === "function") {
        window.history.pushState({ hdAction: "termModal", anchorId: anchorId }, "");
      }
    } catch (e) { /* noop */ }

    if (dismissBtn && typeof dismissBtn.focus === "function") {
      setTimeout(function () { dismissBtn.focus(); }, 20);
    }
  }

  function closeTermModal(opts) {
    var options = opts || {};
    var prev = state.activeModalTerm;
    state.activeModalTerm = null;

    var backdrop = byId("term-modal-backdrop");
    var bodyEl = byId("term-modal-body");
    if (backdrop) backdrop.hidden = true;
    if (bodyEl) bodyEl.innerHTML = "";
    document.body.classList.remove("modal-open");

    if (!options.fromPopstate && !options.keepHistory) {
      try {
        if (window.history && window.history.state && window.history.state.hdAction === "termModal") {
          window.history.back();
        }
      } catch (e) { /* noop */ }
    }

    if (!options.skipFocus && prev && prev.triggerEl && typeof prev.triggerEl.focus === "function") {
      try { prev.triggerEl.focus(); } catch (e) { /* noop */ }
    }
  }

  function returnFromGlossary(fromPopstate) {
    var ret = state.glossaryReturn;
    state.glossaryReturn = null;
    state.glossaryReturnDismissed = false;
    updateGlossaryFloatingReturn();

    if (!fromPopstate) {
      try {
        if (window.history && window.history.state && window.history.state.hdAction === "glossaryJump") {
          window.history.replaceState(null, "");
        }
      } catch (e) { /* noop */ }
    }

    if (ret && ret.tab) {
      switchTab(ret.tab);
      setTimeout(function () {
        window.scrollTo({ top: ret.scrollY || 0, behavior: "auto" });
      }, 50);
    }
  }

  function jumpToGlossaryTerm(anchorId, clickedEl, opts) {
    var options = opts || {};
    var idx = state.glossaryIndex || buildGlossaryIndex();
    var entry = idx.byAnchor[anchorId];
    var scrollBack = options.scrollY !== undefined ? options.scrollY : (window.scrollY || window.pageYOffset || 0);
    var fromTab = options.fromTab !== undefined ? options.fromTab : state.activeTab;

    if (state.printExpanded) {
      var targetPrint = byId(anchorId);
      if (targetPrint) {
        targetPrint.scrollIntoView({ behavior: "smooth", block: "center" });
        targetPrint.classList.remove("is-term-highlighted");
        void targetPrint.offsetWidth;
        targetPrint.classList.add("is-term-highlighted");
        setTimeout(function () { targetPrint.classList.remove("is-term-highlighted"); }, 2200);
      }
      return;
    }

    if (fromTab !== "glossary") {
      state.glossaryReturn = {
        tab: fromTab,
        tabLabel: TAB_DISPLAY_NAMES[fromTab] || fromTab,
        scrollY: scrollBack,
        termLabel: entry ? entry.term : (clickedEl ? clickedEl.textContent : "")
      };
      state.glossaryReturnDismissed = false;
      try {
        if (window.history && typeof window.history.replaceState === "function" && window.history.state && window.history.state.hdAction === "termModal") {
          window.history.replaceState({ hdAction: "glossaryJump", tab: fromTab, scrollY: scrollBack }, "");
        } else if (window.history && typeof window.history.pushState === "function") {
          window.history.pushState({ hdAction: "glossaryJump", tab: fromTab, scrollY: scrollBack }, "");
        }
      } catch (e) { /* noop */ }
    }

    state.glossaryFilters.category = "all";
    state.glossaryFilters.keyword = "";
    renderGlossaryTab();
    switchTab("glossary");
    updateGlossaryFloatingReturn();

    setTimeout(function () {
      var target = byId(anchorId);
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        target.classList.remove("is-term-highlighted");
        void target.offsetWidth;
        target.classList.add("is-term-highlighted");
        setTimeout(function () { target.classList.remove("is-term-highlighted"); }, 2400);
      }
    }, 90);
  }

  function renderGlossaryTab() {
    var root = byId("glossary-content");
    if (!root) return;
    var idx = state.glossaryIndex || buildGlossaryIndex();
    var entries = idx.entries;

    var catSet = {};
    entries.forEach(function (e) { catSet[e.category] = true; });
    var categories = Object.keys(catSet).sort();

    var html = "";
    if (state.glossaryReturn) {
      html += '<div class="glossary-return-bar no-print">';
      html += '  <span>已從 <strong>' + esc(state.glossaryReturn.tabLabel) + '</strong> 跳轉檢視詞條：<strong>' + esc(safeText(state.glossaryReturn.termLabel)) + '</strong></span>';
      html += '  <button type="button" class="btn btn-primary btn-sm" id="btn-glossary-return">← 返回原檢視位置</button>';
      html += '</div>';
    }

    html += '<div class="notice notice-info no-term-link">';
    html += '  <div class="notice-title">專有名詞解釋說明（全站點擊跳轉）</div>';
    html += '  <div>於前五個分頁內標示有藍色虛線底線的醫學、檢驗與 Garmin 數據術語，皆可直接點擊跳轉至本頁對應條目；本頁內容僅供數據閱讀參考，非醫療診斷。</div>';
    html += '</div>';

    if (entries.length === 0) {
      html += '<div class="notice notice-neutral">目前資料包尚未提供專有名詞解釋條目（<code>analysis_report.glossary</code>）。</div>';
      root.innerHTML = html;
      return;
    }

    html += '<div class="glossary-toolbar no-print">';
    html += '  <div class="glossary-search-row">';
    html += '    <input type="search" id="glossary-kw" placeholder="搜尋專有名詞、縮寫、別名或說明…" value="' + esc(state.glossaryFilters.keyword) + '" aria-label="搜尋專有名詞" />';
    html += '    <button type="button" class="btn btn-secondary btn-sm" id="btn-glossary-reset">重設</button>';
    html += '    <span class="filter-summary" id="glossary-summary"></span>';
    html += '  </div>';
    html += '  <div class="glossary-cat-pills" role="group" aria-label="名詞分類篩選">';
    html += '    <button type="button" class="pill-btn ' + (state.glossaryFilters.category === "all" ? "is-active" : "") + '" data-gcat="all">全部（' + entries.length + '）</button>';
    categories.forEach(function (c) {
      var cnt = entries.filter(function (e) { return e.category === c; }).length;
      html += '    <button type="button" class="pill-btn ' + (state.glossaryFilters.category === c ? "is-active" : "") + '" data-gcat="' + esc(c) + '">' + esc(c) + '（' + cnt + '）</button>';
    });
    html += '  </div>';
    html += '</div>';

    html += '<div class="glossary-grid" id="glossary-grid"></div>';
    root.innerHTML = html;

    var btnRet = byId("btn-glossary-return");
    if (btnRet) {
      btnRet.addEventListener("click", function () {
        returnFromGlossary(false);
      });
    }

    var kwEl = byId("glossary-kw");
    var resetEl = byId("btn-glossary-reset");
    function applyGlossaryFilter() {
      state.glossaryFilters.keyword = kwEl ? kwEl.value : "";
      renderGlossaryCards(entries);
    }
    if (kwEl) kwEl.addEventListener("input", applyGlossaryFilter);
    if (resetEl) {
      resetEl.addEventListener("click", function () {
        state.glossaryFilters.category = "all";
        state.glossaryFilters.keyword = "";
        if (kwEl) kwEl.value = "";
        root.querySelectorAll("[data-gcat]").forEach(function (b) {
          b.classList.toggle("is-active", b.getAttribute("data-gcat") === "all");
        });
        renderGlossaryCards(entries);
      });
    }
    root.querySelectorAll("[data-gcat]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.glossaryFilters.category = btn.getAttribute("data-gcat") || "all";
        root.querySelectorAll("[data-gcat]").forEach(function (b) {
          b.classList.toggle("is-active", b.getAttribute("data-gcat") === state.glossaryFilters.category);
        });
        renderGlossaryCards(entries);
      });
    });

    renderGlossaryCards(entries);
  }

  function renderGlossaryCards(entries) {
    var grid = byId("glossary-grid");
    var summary = byId("glossary-summary");
    if (!grid) return;
    var cat = state.glossaryFilters.category;
    var kw = state.glossaryFilters.keyword.trim().toLowerCase();

    var filtered = entries.filter(function (e) {
      if (cat !== "all" && e.category !== cat) return false;
      if (kw) {
        var hay = [e.term, e.shortLabel, e.category, e.summary, e.explanation, e.referenceContext].concat(e.aliases).join(" ").toLowerCase();
        if (hay.indexOf(kw) === -1) return false;
      }
      return true;
    });

    if (summary) summary.textContent = "顯示 " + filtered.length + " ／ " + entries.length + " 條";

    if (filtered.length === 0) {
      grid.innerHTML = '<div class="notice notice-neutral" style="grid-column:1 / -1; margin:0">沒有符合目前搜尋條件的專有名詞。</div>';
      return;
    }

    var html = "";
    filtered.forEach(function (e) {
      html += '<article class="glossary-card" id="' + esc(e.anchorId) + '">';
      html += '  <div class="glossary-card-head">';
      html += '    <h3 class="glossary-term-title">' + esc(e.term) + (e.shortLabel ? '<span class="glossary-short">' + esc(e.shortLabel) + '</span>' : '') + '</h3>';
      html += '    <span class="badge badge-info">' + esc(e.category) + '</span>';
      html += '  </div>';
      if (e.summary) html += '  <p class="glossary-summary">' + esc(e.summary) + '</p>';
      if (e.explanation) html += '  <p class="glossary-explanation">' + esc(e.explanation) + '</p>';
      if (e.referenceContext) html += '  <div class="glossary-ref"><strong>報告判讀脈絡：</strong>' + esc(e.referenceContext) + '</div>';
      if (e.aliases.length > 0) html += '  <div class="glossary-aliases">常見對應詞：' + esc(e.aliases.join("、")) + '</div>';
      html += '</article>';
    });
    grid.innerHTML = html;
  }

  /* --------------------------------------------------------------------------
   * Tab Switching, Scroll Hints & Print Expand Mode
   * -------------------------------------------------------------------------- */
  function updateTabNavScrollHints() {
    var nav = document.querySelector(".tab-nav");
    var inner = document.querySelector(".tab-nav-inner");
    if (!nav || !inner) return;
    var maxScroll = inner.scrollWidth - inner.clientWidth;
    nav.classList.toggle("can-scroll-left", inner.scrollLeft > 4);
    nav.classList.toggle("can-scroll-right", maxScroll - inner.scrollLeft > 4);
  }

  function switchTab(tabKey) {
    if (state.printExpanded) {
      setPrintExpanded(false);
    }
    state.activeTab = tabKey;
    var activeBtn = null;
    document.querySelectorAll(".tab-btn").forEach(function (btn) {
      var active = btn.getAttribute("data-tab") === tabKey;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
      if (active) activeBtn = btn;
    });
    document.querySelectorAll(".tab-panel").forEach(function (panel) {
      panel.classList.toggle("is-active", panel.getAttribute("data-panel") === tabKey);
    });

    if (activeBtn && typeof activeBtn.scrollIntoView === "function") {
      try {
        activeBtn.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
      } catch (e) {
        activeBtn.scrollIntoView();
      }
    }
    setTimeout(updateTabNavScrollHints, 120);

    if (tabKey === "garmin" && state.data) {
      ensureGarminChartsReady();
      setTimeout(resizeAllCharts, 80);
    }
    updateGlossaryFloatingReturn();
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  function ensureGarminChartsReady() {
    var winObj = getGarminWindowObj(state.garminWindow);
    if (!winObj || winObj.enabled === false) return;
    var targetMobileMode = isMobileChartMode();
    requestAnimationFrame(function () {
      var catEl = byId("chart-category-share");
      if (!catEl || catEl.clientWidth === 0) return;
      var needsRebuild =
        state.garminRenderedFor !== state.garminWindow ||
        state.lastChartMobileMode !== targetMobileMode ||
        Object.keys(state.charts).length === 0;
      if (needsRebuild) {
        disposeAllGarminCharts();
        renderCategorySection(winObj);
        renderMonthlyChart(winObj);
        renderHrZonesSection(winObj);
        renderTreadmillSection(winObj);
        renderSyncCharts(winObj);
        state.garminRenderedFor = state.garminWindow;
        state.lastChartMobileMode = targetMobileMode;
      } else {
        resizeAllCharts();
      }
    });
  }

  function setPrintExpanded(expand) {
    state.printExpanded = Boolean(expand);
    document.body.classList.toggle("print-expanded", state.printExpanded);
    var banner = byId("print-mode-banner");
    var lbl = byId("btn-toggle-print-label");
    var lblMobile = byId("btn-toggle-print-label-mobile");
    if (banner) banner.hidden = !state.printExpanded;
    if (lbl) lbl.textContent = state.printExpanded ? "返回分頁檢視" : "完整展開列印／另存 PDF";
    if (lblMobile) lblMobile.textContent = state.printExpanded ? "返回分頁" : "列印／PDF";

    if (state.data) {
      /* Open all collapsible physician summaries when expanding for print */
      if (state.printExpanded) {
        document.querySelectorAll("details.summary-details").forEach(function (d) { d.open = true; });
      }
      setTimeout(function () {
        ensureGarminChartsReady();
        setTimeout(resizeAllCharts, 120);
      }, 60);
    }
    updateGlossaryFloatingReturn();
  }

  /* --------------------------------------------------------------------------
   * Web Crypto API Unlock / Lock (Published Encrypted Mode)
   * -------------------------------------------------------------------------- */
  function setUnlockError(msg) {
    var el = byId("unlock-error");
    if (!el) return;
    if (!msg) {
      el.hidden = true;
      el.textContent = "";
    } else {
      el.hidden = false;
      el.textContent = msg;
    }
  }

  function deriveAesKey(passphrase, saltBytes, iterations, extractable) {
    var enc = new TextEncoder();
    return window.crypto.subtle.importKey(
      "raw",
      enc.encode(passphrase),
      "PBKDF2",
      false,
      ["deriveKey"]
    ).then(function (baseKey) {
      return window.crypto.subtle.deriveKey(
        {
          name: "PBKDF2",
          salt: saltBytes,
          iterations: iterations,
          hash: "SHA-256"
        },
        baseKey,
        { name: "AES-GCM", length: 256 },
        Boolean(extractable),
        ["decrypt"]
      );
    });
  }

  function decryptPayloadWithKey(encObj, aesKey) {
    var ivBytes = base64ToBytes(encObj.iv);
    var cipherBytes = base64ToBytes(encObj.ciphertext);
    return window.crypto.subtle.decrypt(
      { name: "AES-GCM", iv: ivBytes },
      aesKey,
      cipherBytes
    ).then(function (plainBuf) {
      var text = new TextDecoder("utf-8").decode(plainBuf);
      return JSON.parse(text);
    });
  }

  function clearDashboardDom() {
    ["overview-content", "checkup-content", "garmin-content", "correlations-content", "actions-content", "glossary-content"].forEach(function (id) {
      var el = byId(id);
      if (el) el.innerHTML = "";
    });
    var meta = byId("header-meta");
    if (meta) meta.textContent = "已鎖定";
  }

  function renderUnlockedDashboard(profilePayload, isEncryptedMode) {
    var profilesMap = {};
    var defaultKey = "justin";
    if (profilePayload && profilePayload.bundle_format === "multi_profile_v2" && profilePayload.profiles && typeof profilePayload.profiles === "object") {
      profilesMap = profilePayload.profiles;
      if (profilePayload.default_profile && profilesMap[profilePayload.default_profile]) {
        defaultKey = profilePayload.default_profile;
      } else {
        defaultKey = Object.keys(profilesMap)[0];
      }
    } else if (profilePayload && typeof profilePayload === "object") {
      profilesMap = { justin: profilePayload };
      defaultKey = "justin";
    }

    state.profiles = profilesMap;
    state.activeProfile = defaultKey;
    state.data = profilesMap[defaultKey];
    state.encryptedMode = Boolean(isEncryptedMode);
    loadActionStorageForActiveProfile();
    document.body.classList.remove("is-locked");

    var gate = byId("unlock-gate");
    var missing = byId("missing-data-banner");
    var root = byId("dashboard-root");
    var btnToggle = byId("btn-toggle-print");
    var btnLock = byId("btn-lock-dashboard");
    if (gate) gate.hidden = true;
    if (missing) missing.hidden = true;
    if (root) root.hidden = false;
    if (btnToggle) btnToggle.disabled = false;
    if (btnLock) btnLock.hidden = !state.encryptedMode;

    updateProfileUi();
    renderProfileSwitcher();
    renderHeaderMeta();
    buildGlossaryIndex();
    renderOverviewTab();
    renderCheckupTab();
    if (hasGarminData(state.data)) {
      renderGarminTab();
      renderCorrelationsTab();
    }
    renderActionsTab();
    renderGlossaryTab();
    setTimeout(updateTabNavScrollHints, 60);
  }

  function lockDashboard() {
    closeTermModal({ keepHistory: true, skipFocus: true });
    try {
      window.sessionStorage.removeItem(SESSION_UNLOCK_KEY);
    } catch (e) { /* noop */ }
    if (state.printExpanded) {
      setPrintExpanded(false);
    }
    disposeAllGarminCharts();
    state.data = null;
    state.profiles = {};
    state.activeProfile = "justin";
    state.glossaryIndex = null;
    state.garminRenderedFor = null;
    state.lastChartMobileMode = null;
    state.glossaryReturn = null;
    state.glossaryReturnDismissed = false;
    state.activeTab = "overview";
    updateGlossaryFloatingReturn();
    clearDashboardDom();
    var pWrap = byId("profile-switcher");
    if (pWrap) {
      pWrap.hidden = true;
      pWrap.innerHTML = "";
    }
    document.title = "個人健康儀表板";
    var tEl = byId("site-title");
    if (tEl) tEl.textContent = "個人健康儀表板";
    var fbEl = byId("footer-brand");
    if (fbEl) fbEl.textContent = "個人健康儀表板（加密發布版）｜本報告僅供個人健康數據追蹤參考，非醫療診斷";

    document.querySelectorAll(".tab-btn").forEach(function (btn) {
      var isFirst = btn.getAttribute("data-tab") === "overview";
      btn.classList.toggle("is-active", isFirst);
      btn.setAttribute("aria-selected", isFirst ? "true" : "false");
    });
    document.querySelectorAll(".tab-panel").forEach(function (panel) {
      panel.classList.toggle("is-active", panel.getAttribute("data-panel") === "overview");
    });

    var root = byId("dashboard-root");
    var gate = byId("unlock-gate");
    var btnLock = byId("btn-lock-dashboard");
    var input = byId("unlock-passphrase");
    var remember = byId("unlock-remember-session");
    if (root) root.hidden = true;
    if (btnLock) btnLock.hidden = true;
    if (gate) gate.hidden = false;
    if (remember) remember.checked = true;
    setUnlockError("");
    document.body.classList.add("is-locked");
    if (input) {
      input.value = "";
      input.type = "password";
      var tBtn = byId("btn-toggle-passphrase");
      if (tBtn) tBtn.textContent = "顯示";
      input.focus();
    }
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  function setupUnlockGate(encObj) {
    document.body.classList.add("is-locked");
    var gate = byId("unlock-gate");
    var missing = byId("missing-data-banner");
    var root = byId("dashboard-root");
    var btnToggle = byId("btn-toggle-print");
    var btnLock = byId("btn-lock-dashboard");
    if (missing) missing.hidden = true;
    if (root) root.hidden = true;
    if (btnToggle) btnToggle.disabled = true;
    if (btnLock) btnLock.hidden = true;
    if (gate) gate.hidden = false;

    var form = byId("unlock-form");
    var input = byId("unlock-passphrase");
    var toggleBtn = byId("btn-toggle-passphrase");
    var rememberCb = byId("unlock-remember-session");
    var submitBtn = byId("btn-unlock-submit");

    if (!state.unlockBound) {
      state.unlockBound = true;
      if (btnLock) {
        btnLock.addEventListener("click", lockDashboard);
      }
      if (toggleBtn && input) {
        toggleBtn.addEventListener("click", function () {
          var isPw = input.type === "password";
          input.type = isPw ? "text" : "password";
          toggleBtn.textContent = isPw ? "隱藏" : "顯示";
          input.focus();
        });
      }
      if (form) {
        form.addEventListener("submit", function (ev) {
          ev.preventDefault();
          var pw = input ? input.value : "";
          if (!pw) {
            setUnlockError("請先輸入解鎖口令。");
            if (input) input.focus();
            return;
          }
          var remember = Boolean(rememberCb && rememberCb.checked);
          setUnlockError("");
          if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.textContent = "解密中…";
          }
          var saltBytes = base64ToBytes(encObj.salt);
          var iterations = toNum(encObj.iterations) || 310000;
          deriveAesKey(pw, saltBytes, iterations, remember)
            .then(function (aesKey) {
              return decryptPayloadWithKey(encObj, aesKey).then(function (parsed) {
                if (remember) {
                  return window.crypto.subtle.exportKey("raw", aesKey).then(function (rawBuf) {
                    try {
                      window.sessionStorage.setItem(SESSION_UNLOCK_KEY, bytesToBase64(rawBuf));
                    } catch (e) { /* noop */ }
                    return parsed;
                  });
                }
                try { window.sessionStorage.removeItem(SESSION_UNLOCK_KEY); } catch (e) { /* noop */ }
                return parsed;
              });
            })
            .then(function (dataObj) {
              if (input) input.value = "";
              if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.textContent = "解鎖檢視";
              }
              renderUnlockedDashboard(dataObj, true);
            })
            .catch(function () {
              if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.textContent = "解鎖檢視";
              }
              setUnlockError("口令不正確或加密資料驗證失敗，請重新輸入。");
              if (input) {
                input.value = "";
                input.focus();
              }
            });
        });
      }
    }

    if (!window.crypto || !window.crypto.subtle) {
      setUnlockError("目前瀏覽器環境不支援 Web Crypto API，請改用 HTTPS 網址或 localhost 開啟。");
      if (submitBtn) submitBtn.disabled = true;
      return;
    }

    var savedKeyB64 = null;
    try {
      savedKeyB64 = window.sessionStorage.getItem(SESSION_UNLOCK_KEY);
    } catch (e) {
      savedKeyB64 = null;
    }
    if (savedKeyB64) {
      window.crypto.subtle.importKey(
        "raw",
        base64ToBytes(savedKeyB64),
        { name: "AES-GCM", length: 256 },
        false,
        ["decrypt"]
      ).then(function (aesKey) {
        return decryptPayloadWithKey(encObj, aesKey);
      }).then(function (dataObj) {
        renderUnlockedDashboard(dataObj, true);
      }).catch(function () {
        try { window.sessionStorage.removeItem(SESSION_UNLOCK_KEY); } catch (e) { /* noop */ }
        if (input) input.focus();
      });
    } else if (input) {
      input.focus();
    }
  }

  /* --------------------------------------------------------------------------
   * Bootstrap
   * -------------------------------------------------------------------------- */
  function bindGlobalEvents() {
    document.querySelectorAll(".tab-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        switchTab(btn.getAttribute("data-tab"));
      });
    });

    var tabNavInner = document.querySelector(".tab-nav-inner");
    if (tabNavInner) {
      tabNavInner.addEventListener("scroll", updateTabNavScrollHints, { passive: true });
    }

    var btnTogglePrint = byId("btn-toggle-print");
    if (btnTogglePrint) {
      btnTogglePrint.addEventListener("click", function () {
        setPrintExpanded(!state.printExpanded);
      });
    }

    var btnExitPrint = byId("btn-exit-print");
    if (btnExitPrint) {
      btnExitPrint.addEventListener("click", function () {
        setPrintExpanded(false);
      });
    }

    var btnPrintNow = byId("btn-print-now");
    if (btnPrintNow) {
      btnPrintNow.addEventListener("click", function () {
        ensureGarminChartsReady();
        setTimeout(function () {
          resizeAllCharts();
          window.print();
        }, 120);
      });
    }

    var resizeTimer = null;
    function handleViewportChange() {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        updateTabNavScrollHints();
        if (!state.data) return;
        var modeChanged = isMobileChartMode() !== state.lastChartMobileMode;
        if (modeChanged && (state.activeTab === "garmin" || state.printExpanded)) {
          state.garminRenderedFor = null;
          ensureGarminChartsReady();
        } else {
          resizeAllCharts();
        }
      }, 150);
    }

    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("orientationchange", handleViewportChange);

    window.addEventListener("beforeprint", function () {
      if (state.data) {
        document.querySelectorAll("details.summary-details").forEach(function (d) { d.open = true; });
        ensureGarminChartsReady();
        resizeAllCharts();
      }
    });

    window.addEventListener("afterprint", function () {
      setTimeout(resizeAllCharts, 120);
    });

    /* Term modal & floating return bar events */
    var modalBackdrop = byId("term-modal-backdrop");
    if (modalBackdrop) {
      modalBackdrop.addEventListener("click", function (ev) {
        if (ev.target === modalBackdrop) {
          closeTermModal();
        }
      });
    }
    var btnModalClose = byId("btn-term-modal-close");
    if (btnModalClose) {
      btnModalClose.addEventListener("click", function () { closeTermModal(); });
    }
    var btnModalDismiss = byId("btn-term-modal-dismiss");
    if (btnModalDismiss) {
      btnModalDismiss.addEventListener("click", function () { closeTermModal(); });
    }
    var btnModalGoto = byId("btn-term-modal-goto");
    if (btnModalGoto) {
      btnModalGoto.addEventListener("click", function () {
        var prev = state.activeModalTerm;
        if (!prev) {
          closeTermModal();
          return;
        }
        closeTermModal({ keepHistory: true, skipFocus: true });
        jumpToGlossaryTerm(prev.anchorId, null, { fromTab: prev.fromTab, scrollY: prev.scrollY });
      });
    }
    var btnFloatingBack = byId("btn-glossary-floating-back");
    if (btnFloatingBack) {
      btnFloatingBack.addEventListener("click", function () { returnFromGlossary(false); });
    }
    var btnFloatingDismiss = byId("btn-glossary-floating-dismiss");
    if (btnFloatingDismiss) {
      btnFloatingDismiss.addEventListener("click", function () {
        state.glossaryReturnDismissed = true;
        updateGlossaryFloatingReturn();
      });
    }

    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && state.activeModalTerm) {
        ev.preventDefault();
        closeTermModal();
      }
    });

    window.addEventListener("popstate", function () {
      if (state.activeModalTerm) {
        closeTermModal({ fromPopstate: true });
        return;
      }
      if (state.activeTab === "glossary" && state.glossaryReturn) {
        returnFromGlossary(true);
      }
    });

    document.addEventListener("click", function (ev) {
      var target = ev.target;
      while (target && target !== document) {
        if (target.classList && target.classList.contains("term-link")) {
          var anchorId = target.getAttribute("data-term-id");
          if (anchorId) {
            ev.preventDefault();
            openTermModal(anchorId, target);
          }
          return;
        }
        target = target.parentNode;
      }
    });
  }

  function boot() {
    initActionStorage();
    bindGlobalEvents();

    if (window.DASHBOARD_DATA && typeof window.DASHBOARD_DATA === "object") {
      var plainProfiles = { justin: window.DASHBOARD_DATA };
      if (window.ROSITA_DASHBOARD_DATA && typeof window.ROSITA_DASHBOARD_DATA === "object") {
        plainProfiles.rosita = window.ROSITA_DASHBOARD_DATA;
      }
      renderUnlockedDashboard({
        bundle_format: "multi_profile_v2",
        default_profile: "justin",
        profiles: plainProfiles
      }, false);
      return;
    }

    if (window.DASHBOARD_ENCRYPTED && typeof window.DASHBOARD_ENCRYPTED === "object") {
      setupUnlockGate(window.DASHBOARD_ENCRYPTED);
      return;
    }

    var missing = byId("missing-data-banner");
    var root = byId("dashboard-root");
    var meta = byId("header-meta");
    if (missing) missing.hidden = false;
    if (root) root.hidden = true;
    if (meta) meta.textContent = "尚未載入資料包（請先執行 --pack）";
    var btnToggle = byId("btn-toggle-print");
    if (btnToggle) btnToggle.disabled = true;
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
