/* Habit Log — app.js
   全ロジック。ES modules 不使用（file:// でも動く）。IIFE で包む。 */
(function () {
  "use strict";

  /* =========================================================
     定数
  ========================================================= */
  var STORAGE_KEY = "habitlog:v1";
  var SCHEMA_VERSION = 1;

  // プリセット8色
  var PRESET_COLORS = [
    "#4f8ef7", "#54c084", "#f7b955", "#e5715e",
    "#a06ff7", "#ef6fb0", "#3fb2c9", "#8a97a8"
  ];

  // 曜日: 0=日〜6=土。UIは月曜始まり。
  var WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // 月火水木金土日
  var WD_LABEL = ["日", "月", "火", "水", "木", "金", "土"];

  /* =========================================================
     日付ユーティリティ（すべて端末ローカルタイム）
  ========================================================= */
  function startOfDay(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }
  function today() {
    return startOfDay(new Date());
  }
  // ローカルタイムの YYYY-MM-DD。toISOString は使わない。
  function dateKey(d) {
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, "0");
    var day = String(d.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + day;
  }
  function addDays(d, n) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  }
  // 月曜始まりの、その週の月曜を返す
  function mondayOf(d) {
    var wd = d.getDay(); // 0=日..6=土
    var diff = (wd === 0) ? -6 : (1 - wd); // 月曜までの差
    return addDays(startOfDay(d), diff);
  }
  function formatTodayHeader(d) {
    return (d.getMonth() + 1) + "月" + d.getDate() + "日(" + WD_LABEL[d.getDay()] + ")";
  }

  /* =========================================================
     ストレージ
  ========================================================= */
  var state = { version: SCHEMA_VERSION, habits: [] };

  function genId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return "h_" + window.crypto.randomUUID().slice(0, 8);
    }
    return "h_" + Math.random().toString(36).slice(2, 10);
  }

  function load() {
    var raw;
    try {
      raw = localStorage.getItem(STORAGE_KEY);
    } catch (e) {
      showError("保存領域にアクセスできませんでした。");
      return;
    }
    if (raw == null) return; // 初回。空データのまま。
    var parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      showError("保存データを読み込めませんでした（形式エラー）。新規データで開始します。");
      return; // 既存値は上書きしない（保存しない）
    }
    if (!parsed || parsed.version !== SCHEMA_VERSION || !Array.isArray(parsed.habits)) {
      showError("保存データのバージョンが一致しません。新規データで開始します。");
      return;
    }
    state = { version: SCHEMA_VERSION, habits: parsed.habits };
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      showError("保存に失敗しました。");
    }
  }

  /* =========================================================
     チェック操作
  ========================================================= */
  function isDone(habit, key) {
    return habit.checks[key] === true;
  }
  function setCheck(habit, key, done) {
    if (done) habit.checks[key] = true;
    else delete habit.checks[key]; // false は保存しない
  }
  function toggleCheck(habit, key) {
    setCheck(habit, key, !isDone(habit, key));
    save();
  }

  /* =========================================================
     ロジック: ストリーク / 達成率
  ========================================================= */
  function isTargetDay(habit, d) {
    return habit.days.indexOf(d.getDay()) !== -1;
  }

  // 現在ストリーク: 今日から過去へ、対象日のみ数える。
  function currentStreak(habit) {
    var todayKey = dateKey(today());
    var d = today();
    var streak = 0;
    while (true) {
      var key = dateKey(d);
      if (key < habit.createdAt) break; // createdAt より前は数えない
      if (isTargetDay(habit, d)) {
        if (isDone(habit, key)) {
          streak++;
        } else if (key === todayKey) {
          // 今日が未チェックでも途切れ扱いにしない（数えず継続）
        } else {
          break;
        }
      }
      // 対象外日はスキップ（途切れない）
      d = addDays(d, -1);
    }
    return streak;
  }

  // 最長ストリーク: createdAt〜今日を走査。対象日のみ数える。
  function longestStreak(habit) {
    var t = today();
    var todayKey = dateKey(t);
    var start = parseKey(habit.createdAt);
    if (!start || start > t) return 0;
    var run = 0, best = 0;
    var d = start;
    while (d <= t) {
      if (isTargetDay(habit, d)) {
        var key = dateKey(d);
        if (isDone(habit, key)) {
          run++;
          if (run > best) best = run;
        } else if (key === todayKey) {
          // 今日未チェックは途切れ扱いにしない（連続を維持）
        } else {
          run = 0;
        }
      }
      d = addDays(d, 1);
    }
    return best;
  }

  function parseKey(key) {
    if (typeof key !== "string") return null;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  // 期間 [from, to]（両端含む、Dateオブジェクト）の達成率。
  // 対象日のうち createdAt 以降・今日以前を分母に。対象日0なら null。
  function rateInRange(habit, from, to) {
    var t = today();
    var created = parseKey(habit.createdAt);
    var lo = from;
    if (created && created > lo) lo = created;
    var hi = to;
    if (hi > t) hi = t; // 未来は数えない
    var total = 0, done = 0;
    var d = startOfDay(lo);
    var hiDay = startOfDay(hi);
    while (d <= hiDay) {
      if (isTargetDay(habit, d)) {
        total++;
        if (isDone(habit, dateKey(d))) done++;
      }
      d = addDays(d, 1);
    }
    if (total === 0) return null;
    return done / total;
  }

  function fmtRate(r) {
    if (r == null) return "—";
    return Math.round(r * 100) + "%";
  }

  /* =========================================================
     エラーバナー
  ========================================================= */
  var errorTimer = null;
  function showError(msg) {
    var el = document.getElementById("error-banner");
    el.textContent = msg;
    el.hidden = false;
    if (errorTimer) clearTimeout(errorTimer);
    errorTimer = setTimeout(function () { el.hidden = true; }, 6000);
  }

  /* =========================================================
     タブ切替
  ========================================================= */
  var currentTab = "today";
  function switchTab(name) {
    currentTab = name;
    ["today", "stats", "habits", "settings"].forEach(function (t) {
      document.getElementById("tab-" + t).hidden = (t !== name);
    });
    var btns = document.querySelectorAll(".tabbar-btn");
    btns.forEach(function (b) {
      b.classList.toggle("is-active", b.getAttribute("data-tab") === name);
    });
    renderCurrent();
  }
  function renderCurrent() {
    if (currentTab === "today") renderToday();
    else if (currentTab === "stats") renderStats();
    else if (currentTab === "habits") renderHabits();
    else if (currentTab === "settings") renderSettings();
  }

  /* =========================================================
     今日タブ
  ========================================================= */
  function renderToday() {
    var t = today();
    document.getElementById("today-date").textContent = formatTodayHeader(t);
    var body = document.getElementById("today-body");
    body.innerHTML = "";

    if (state.habits.length === 0) {
      var note = el("div", "empty-note", "習慣がありません。「習慣」タブから追加してください。");
      body.appendChild(note);
      return;
    }

    var onList = [];
    var offList = [];
    state.habits.forEach(function (h) {
      if (isTargetDay(h, t)) onList.push(h);
      else offList.push(h);
    });

    var todayKey = dateKey(t);

    // 祝いメッセージ
    if (onList.length > 0 && onList.every(function (h) { return isDone(h, todayKey); })) {
      body.appendChild(el("div", "today-message", "🎉 今日の習慣をすべて達成しました！"));
    }

    var list = el("div", "card-list");
    onList.forEach(function (h) { list.appendChild(todayCard(h, todayKey)); });
    body.appendChild(list);

    if (onList.length === 0) {
      body.appendChild(el("div", "today-message", "今日が対象の習慣はありません。"));
    }

    if (offList.length > 0) {
      body.appendChild(el("h3", "subheading", "今日は対象外の習慣"));
      var offWrap = el("div", "card-list off");
      offList.forEach(function (h) { offWrap.appendChild(todayCard(h, todayKey)); });
      body.appendChild(offWrap);
    }
  }

  function todayCard(habit, todayKey) {
    var done = isDone(habit, todayKey);
    var card = document.createElement("button");
    card.type = "button";
    card.className = "habit-card" + (done ? " done" : "");
    if (done) card.style.background = habit.color;

    var check = el("span", "card-check", done ? "✓" : "");
    var main = el("div", "card-main");
    main.appendChild(el("div", "card-name", habit.name));
    main.appendChild(el("div", "card-sub", "🔥 " + currentStreak(habit) + "日"));

    var dot = el("span", "card-dot");
    dot.style.background = habit.color;

    card.appendChild(check);
    card.appendChild(main);
    card.appendChild(dot);

    card.addEventListener("click", function () {
      toggleCheck(habit, todayKey);
      renderToday();
    });
    return card;
  }

  /* =========================================================
     統計タブ
  ========================================================= */
  var selectedHabitId = null;

  function getSelectedHabit() {
    if (state.habits.length === 0) return null;
    var h = state.habits.filter(function (x) { return x.id === selectedHabitId; })[0];
    if (!h) { h = state.habits[0]; selectedHabitId = h.id; }
    return h;
  }

  function renderStats() {
    var chips = document.getElementById("stats-chips");
    var body = document.getElementById("stats-body");
    chips.innerHTML = "";
    body.innerHTML = "";

    if (state.habits.length === 0) {
      body.appendChild(el("div", "empty-note", "習慣がありません。「習慣」タブから追加してください。"));
      return;
    }

    var sel = getSelectedHabit();

    // チップ
    state.habits.forEach(function (h) {
      var chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip" + (h.id === sel.id ? " is-active" : "");
      var dot = el("span", "chip-dot");
      dot.style.background = h.color;
      chip.appendChild(dot);
      chip.appendChild(document.createTextNode(h.name));
      chip.addEventListener("click", function () {
        selectedHabitId = h.id;
        renderStats();
      });
      chips.appendChild(chip);
    });

    // ヒートマップ
    body.appendChild(el("h3", "subheading", "ヒートマップ（直近15週）"));
    body.appendChild(buildHeatmap(sel));
    body.appendChild(buildLegend());

    // 週別棒グラフ
    body.appendChild(el("h3", "subheading", "週別達成率（直近8週）"));
    body.appendChild(buildBarChart(sel));

    // 達成率
    body.appendChild(el("h3", "subheading", "達成率"));
    body.appendChild(buildRateGrid(sel));

    // ストリーク
    body.appendChild(el("h3", "subheading", "ストリーク"));
    body.appendChild(buildStreakGrid(sel));
  }

  function buildLegend() {
    var wrap = el("div", "heatmap-legend");
    wrap.appendChild(el("span", null, "少"));
    wrap.appendChild(el("span", "lg lg-empty"));
    wrap.appendChild(el("span", "lg lg-miss"));
    wrap.appendChild(el("span", "lg lg-done"));
    wrap.appendChild(el("span", null, "達成"));
    return wrap;
  }

  // 直近15週 × 7日。行=曜日(月〜日)、列=週。
  function buildHeatmap(habit) {
    var WEEKS = 15;
    var grid = el("div", "heatmap");
    var t = today();
    var startMonday = addDays(mondayOf(t), -(WEEKS - 1) * 7);

    // 行: 0=月 .. 6=日。列: 0..14
    for (var r = 0; r < 7; r++) {
      for (var c = 0; c < WEEKS; c++) {
        var d = addDays(startMonday, c * 7 + r);
        var key = dateKey(d);
        var cell = document.createElement("button");
        cell.type = "button";
        cell.className = "heat-cell";
        cell.setAttribute("aria-label", key);

        if (d > t) {
          cell.classList.add("future"); // 未来: 空白・タップ不可
        } else if (key < habit.createdAt) {
          // 作成前: 空白・タップ不可（記録対象外）
        } else if (isDone(habit, key)) {
          cell.style.background = habit.color; // 達成日=習慣色
          cell.classList.add("tappable");
          bindHeatToggle(cell, habit, key);
        } else if (isTargetDay(habit, d)) {
          cell.classList.add("miss"); // 未達成の対象日=薄いグレー
          cell.classList.add("tappable");
          bindHeatToggle(cell, habit, key);
        } else {
          // 対象外日=ほぼ透明。過去日なのでタップで記録は可能。
          cell.classList.add("tappable");
          bindHeatToggle(cell, habit, key);
        }
        grid.appendChild(cell);
      }
    }
    return grid;
  }

  function bindHeatToggle(cell, habit, key) {
    cell.addEventListener("click", function () {
      toggleCheck(habit, key);
      renderStats(); // ストリーク・達成率も即時再計算
    });
  }

  // 直近8週の週別達成率 棒グラフ（SVG自前描画）
  function buildBarChart(habit) {
    var WEEKS = 8;
    var t = today();
    var thisMonday = mondayOf(t);
    var data = [];
    for (var i = WEEKS - 1; i >= 0; i--) {
      var wStart = addDays(thisMonday, -i * 7);
      var wEnd = addDays(wStart, 6);
      var r = rateInRange(habit, wStart, wEnd);
      data.push({ start: wStart, rate: r });
    }

    var W = 320, H = 150;
    var padL = 26, padR = 8, padT = 14, padB = 22;
    var plotW = W - padL - padR;
    var plotH = H - padT - padB;
    var n = data.length;
    var slot = plotW / n;
    var barW = slot * 0.6;

    var svg = svgEl("svg");
    svg.setAttribute("viewBox", "0 0 " + W + " " + H);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "週別達成率の棒グラフ");

    // 軸目盛 0/50/100
    [0, 50, 100].forEach(function (v) {
      var y = padT + plotH * (1 - v / 100);
      var line = svgEl("line");
      line.setAttribute("x1", padL); line.setAttribute("x2", W - padR);
      line.setAttribute("y1", y); line.setAttribute("y2", y);
      line.setAttribute("class", "bar-axis");
      svg.appendChild(line);
      var lab = svgEl("text");
      lab.setAttribute("x", padL - 4); lab.setAttribute("y", y + 3);
      lab.setAttribute("text-anchor", "end");
      lab.setAttribute("class", "bar-label");
      lab.textContent = v;
      svg.appendChild(lab);
    });

    data.forEach(function (item, idx) {
      var cx = padL + slot * idx + slot / 2;
      // 値ラベルと棒
      if (item.rate != null) {
        var h = plotH * item.rate;
        var x = cx - barW / 2;
        var y = padT + plotH - h;
        var rect = svgEl("rect");
        rect.setAttribute("x", x); rect.setAttribute("y", y);
        rect.setAttribute("width", barW); rect.setAttribute("height", Math.max(h, 0.5));
        rect.setAttribute("rx", 2);
        rect.setAttribute("class", "bar-rect");
        rect.setAttribute("fill", habit.color);
        svg.appendChild(rect);

        var vlab = svgEl("text");
        vlab.setAttribute("x", cx); vlab.setAttribute("y", y - 3);
        vlab.setAttribute("text-anchor", "middle");
        vlab.setAttribute("class", "bar-value");
        vlab.textContent = Math.round(item.rate * 100);
        svg.appendChild(vlab);
      } else {
        var dash = svgEl("text");
        dash.setAttribute("x", cx); dash.setAttribute("y", padT + plotH - 2);
        dash.setAttribute("text-anchor", "middle");
        dash.setAttribute("class", "bar-value");
        dash.textContent = "—";
        svg.appendChild(dash);
      }
      // 週ラベル (M/D)
      var wlab = svgEl("text");
      wlab.setAttribute("x", cx); wlab.setAttribute("y", H - 6);
      wlab.setAttribute("text-anchor", "middle");
      wlab.setAttribute("class", "bar-label");
      wlab.textContent = (item.start.getMonth() + 1) + "/" + item.start.getDate();
      svg.appendChild(wlab);
    });

    var wrap = el("div", "bar-chart");
    wrap.appendChild(svg);
    return wrap;
  }

  function buildRateGrid(habit) {
    var t = today();
    var weekRate = rateInRange(habit, mondayOf(t), t);
    var monthStart = new Date(t.getFullYear(), t.getMonth(), 1);
    var monthRate = rateInRange(habit, monthStart, t);
    var created = parseKey(habit.createdAt) || t;
    var allRate = rateInRange(habit, created, t);

    var grid = el("div", "rate-grid");
    grid.appendChild(rateBox("今週", fmtRate(weekRate)));
    grid.appendChild(rateBox("今月", fmtRate(monthRate)));
    grid.appendChild(rateBox("全期間", fmtRate(allRate)));
    return grid;
  }

  function buildStreakGrid(habit) {
    var grid = el("div", "rate-grid two");
    grid.appendChild(rateBox("現在", currentStreak(habit) + "日"));
    grid.appendChild(rateBox("最長", longestStreak(habit) + "日"));
    return grid;
  }

  function rateBox(label, value) {
    var box = el("div", "rate-box");
    box.appendChild(el("span", "rate-label", label));
    box.appendChild(el("span", "rate-value", value));
    return box;
  }

  /* =========================================================
     習慣タブ
  ========================================================= */
  function renderHabits() {
    var body = document.getElementById("habits-body");
    body.innerHTML = "";
    if (state.habits.length === 0) {
      body.appendChild(el("div", "empty-note", "まだ習慣がありません。「＋ 追加」から作成してください。"));
      return;
    }
    var list = el("div", "habit-list");
    state.habits.forEach(function (h) {
      var row = el("div", "habit-row");
      var dot = el("span", "row-dot");
      dot.style.background = h.color;
      row.appendChild(dot);

      var main = el("div", "row-main");
      main.appendChild(el("div", "row-name", h.name));
      main.appendChild(el("div", "row-days", daysLabel(h.days)));
      row.appendChild(main);

      var actions = el("div", "row-actions");
      var edit = iconBtn("✎", "編集");
      edit.addEventListener("click", function () { openModal(h); });
      var del = iconBtn("🗑", "削除");
      del.classList.add("danger");
      del.addEventListener("click", function () { deleteHabit(h); });
      actions.appendChild(edit);
      actions.appendChild(del);
      row.appendChild(actions);

      list.appendChild(row);
    });
    body.appendChild(list);
  }

  function daysLabel(days) {
    if (days.length === 7) return "毎日";
    return WEEK_ORDER.filter(function (d) { return days.indexOf(d) !== -1; })
      .map(function (d) { return WD_LABEL[d]; }).join("・");
  }

  function iconBtn(text, label) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "icon-btn";
    b.textContent = text;
    b.setAttribute("aria-label", label);
    return b;
  }

  function deleteHabit(habit) {
    if (!window.confirm("「" + habit.name + "」を削除しますか？\nこの習慣の記録もすべて消えます。")) return;
    state.habits = state.habits.filter(function (h) { return h.id !== habit.id; });
    if (selectedHabitId === habit.id) selectedHabitId = null;
    save();
    renderHabits();
  }

  /* =========================================================
     モーダル（追加/編集）
  ========================================================= */
  var editingId = null;
  var formColor = PRESET_COLORS[0];
  var formDays = [];

  function openModal(habit) {
    editingId = habit ? habit.id : null;
    document.getElementById("modal-title").textContent = habit ? "習慣を編集" : "習慣を追加";
    document.getElementById("habit-name").value = habit ? habit.name : "";
    formColor = habit ? habit.color : PRESET_COLORS[0];
    formDays = habit ? habit.days.slice() : [0, 1, 2, 3, 4, 5, 6]; // デフォルト全曜日
    document.getElementById("form-error").hidden = true;
    renderSwatches();
    renderDayToggles();
    document.getElementById("modal").hidden = false;
  }
  function closeModal() {
    document.getElementById("modal").hidden = true;
    editingId = null;
  }

  function renderSwatches() {
    var wrap = document.getElementById("color-swatches");
    wrap.innerHTML = "";
    PRESET_COLORS.forEach(function (c) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "swatch" + (c === formColor ? " is-selected" : "");
      b.style.background = c;
      b.setAttribute("aria-label", "色 " + c);
      b.addEventListener("click", function () {
        formColor = c;
        renderSwatches();
      });
      wrap.appendChild(b);
    });
  }

  function renderDayToggles() {
    var wrap = document.getElementById("day-toggles");
    wrap.innerHTML = "";
    WEEK_ORDER.forEach(function (d) {
      var b = document.createElement("button");
      b.type = "button";
      var on = formDays.indexOf(d) !== -1;
      b.className = "day-toggle" + (on ? " is-on" : "");
      b.textContent = WD_LABEL[d];
      b.addEventListener("click", function () {
        var i = formDays.indexOf(d);
        if (i === -1) formDays.push(d);
        else formDays.splice(i, 1);
        renderDayToggles();
      });
      wrap.appendChild(b);
    });
  }

  function saveModal() {
    var name = document.getElementById("habit-name").value.trim();
    var errEl = document.getElementById("form-error");

    if (name.length === 0) {
      return formError(errEl, "名前を入力してください。");
    }
    if (name.length > 30) {
      return formError(errEl, "名前は30文字以内で入力してください。");
    }
    if (formDays.length === 0) {
      return formError(errEl, "実施曜日を1つ以上選んでください。");
    }

    var sortedDays = formDays.slice().sort(function (a, b) { return a - b; });

    if (editingId) {
      var h = state.habits.filter(function (x) { return x.id === editingId; })[0];
      if (h) {
        h.name = name;
        h.color = formColor;
        h.days = sortedDays;
      }
    } else {
      state.habits.push({
        id: genId(),
        name: name,
        color: formColor,
        days: sortedDays,
        createdAt: dateKey(today()),
        checks: {}
      });
    }
    save();
    closeModal();
    renderCurrent();
  }

  function formError(el, msg) {
    el.textContent = msg;
    el.hidden = false;
  }

  /* =========================================================
     設定タブ（エクスポート / インポート）
  ========================================================= */
  function renderSettings() {
    var body = document.getElementById("settings-body");
    body.innerHTML = "";

    var exportBtn = document.createElement("button");
    exportBtn.className = "btn btn-block";
    exportBtn.textContent = "エクスポート（JSON）";
    exportBtn.addEventListener("click", exportData);
    body.appendChild(exportBtn);

    var importLabel = document.createElement("button");
    importLabel.className = "btn btn-block";
    importLabel.textContent = "インポート（JSON）";
    importLabel.addEventListener("click", function () {
      document.getElementById("import-file").click();
    });
    body.appendChild(importLabel);

    body.appendChild(el("p", "hint", "インポートすると現在のデータを置き換えます。"));

    var hr = document.createElement("hr");
    body.appendChild(hr);
    body.appendChild(el("h2", "subheading", "このアプリについて"));
    body.appendChild(el("p", "hint", "Habit Log v1 — データは端末内（localStorage）にのみ保存されます。"));
  }

  function exportData() {
    var json = JSON.stringify(state, null, 2);
    var blob = new Blob([json], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "habitlog-export-" + dateKey(today()) + ".json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 0);
  }

  function handleImportFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var parsed;
      try {
        parsed = JSON.parse(String(reader.result));
      } catch (e) {
        showError("インポート失敗: JSONとして読み込めません。データは変更されていません。");
        return;
      }
      if (!validateImport(parsed)) {
        showError("インポート失敗: データ形式が不正です。データは変更されていません。");
        return;
      }
      if (!window.confirm("現在のデータを置き換えます。よろしいですか？")) return;
      state = { version: SCHEMA_VERSION, habits: parsed.habits };
      selectedHabitId = null;
      save();
      renderCurrent();
      showError("インポートが完了しました。");
    };
    reader.onerror = function () {
      showError("インポート失敗: ファイルを読み込めませんでした。");
    };
    reader.readAsText(file);
  }

  // スキーマ検証（不正なら false。呼び出し側は state を変更しない）
  function validateImport(data) {
    if (!data || typeof data !== "object") return false;
    if (data.version !== SCHEMA_VERSION) return false;
    if (!Array.isArray(data.habits)) return false;
    var keyRe = /^\d{4}-\d{2}-\d{2}$/;
    for (var i = 0; i < data.habits.length; i++) {
      var h = data.habits[i];
      if (!h || typeof h !== "object") return false;
      if (typeof h.id !== "string" || h.id.length === 0) return false;
      if (typeof h.name !== "string" || h.name.length < 1 || h.name.length > 30) return false;
      if (typeof h.color !== "string") return false;
      if (!Array.isArray(h.days) || h.days.length === 0) return false;
      for (var j = 0; j < h.days.length; j++) {
        var dv = h.days[j];
        if (typeof dv !== "number" || dv < 0 || dv > 6 || dv % 1 !== 0) return false;
      }
      if (typeof h.createdAt !== "string" || !keyRe.test(h.createdAt)) return false;
      if (!h.checks || typeof h.checks !== "object" || Array.isArray(h.checks)) return false;
      var ck = Object.keys(h.checks);
      for (var k = 0; k < ck.length; k++) {
        if (!keyRe.test(ck[k])) return false;
        if (h.checks[ck[k]] !== true) return false;
      }
    }
    return true;
  }

  /* =========================================================
     DOM ヘルパ
  ========================================================= */
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function svgEl(tag) {
    return document.createElementNS("http://www.w3.org/2000/svg", tag);
  }

  /* =========================================================
     初期化
  ========================================================= */
  function init() {
    load();

    // タブバー
    document.querySelectorAll(".tabbar-btn").forEach(function (b) {
      b.addEventListener("click", function () {
        switchTab(b.getAttribute("data-tab"));
      });
    });

    // 追加ボタン
    document.getElementById("add-habit-btn").addEventListener("click", function () {
      openModal(null);
    });

    // モーダル操作
    document.getElementById("modal-cancel").addEventListener("click", closeModal);
    document.getElementById("modal-save").addEventListener("click", saveModal);
    document.getElementById("modal").addEventListener("click", function (ev) {
      if (ev.target === this) closeModal(); // オーバーレイタップで閉じる
    });

    // インポート
    document.getElementById("import-file").addEventListener("change", function (ev) {
      var file = ev.target.files && ev.target.files[0];
      handleImportFile(file);
      ev.target.value = ""; // 同じファイルを再選択できるように
    });

    switchTab("today");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
