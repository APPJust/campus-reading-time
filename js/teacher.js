/* 教師儀表板 */
(function () {
  "use strict";
  const { cfg, online, store, esc, $, $$, mmss, when } = App;
  const LETTERS = ["A", "B", "C", "D"];
  const SERIES = { basic_slow: "var(--s1)", natural_b2: "var(--s2)", bilingual: "var(--s3)" };

  let content = null, loading = null, pin = "";
  let raw = { learning_logs: [], quiz_results: [] };
  let demo = false;
  let groups = [];                       // 每位學生 × 單元一筆
  const ui = { unit: "all", quick: "all", q: "", sort: "sid", dir: 1, open: {} };

  const unitOf = (id) => content.units.find((u) => u.id === id);
  const versionLabel = (id) => { const v = content.units[0].versions.find((x) => x.id === id); return v ? v.label_zh : id || "—"; };
  const yes = (v) => v === true || v === "TRUE" || v === "true" || v === "是";
  const round1 = (n) => Math.round(n * 10) / 10;
  const mean = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;

  // ---------- 取得資料 ----------
  async function fetchData() {
    if (online) {
      const url = cfg.TRACKING_ENDPOINT + "?" + new URLSearchParams({ action: "dashboard", pin });
      const res = await fetch(url);
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || "SERVER_ERROR");
      raw = data;
    } else {
      if (pin !== cfg.OFFLINE_TEACHER_PIN) throw new Error("INVALID_PIN");
      const db = store.get("db", { learning_logs: [], quiz_results: [] });
      const d = demo ? window.buildDemoData(content) : { learning_logs: [], quiz_results: [] };
      raw = { learning_logs: db.learning_logs.concat(d.learning_logs), quiz_results: db.quiz_results.concat(d.quiz_results) };
    }
    buildGroups();
  }

  function answersOf(r) {
    if (Array.isArray(r.quiz_answers)) return r.quiz_answers;
    try { return JSON.parse(r.quiz_answers_json || "[]"); } catch (e) { return []; }
  }

  function buildGroups() {
    const map = new Map();
    const get = (r) => {
      const key = r.student_id + "|" + r.unit;
      if (!map.has(key)) map.set(key, { key, sid: String(r.student_id), name: "", unit: r.unit, logs: [], attempts: [] });
      const g = map.get(key);
      g.name = String(r.student_name || g.name);
      return g;
    };
    raw.learning_logs.filter((r) => unitOf(r.unit)).forEach((r) => get(r).logs.push(r));
    raw.quiz_results.filter((r) => unitOf(r.unit)).forEach((r) => get(r).attempts.push(Object.assign({}, r, { answers: answersOf(r), score: Number(r.score) })));
    groups = Array.from(map.values());
    groups.forEach((g) => {
      g.attempts.sort((a, b) => a.attempt_number - b.attempt_number);
      g.logs.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
      const first = g.attempts.find((a) => a.attempt_type === "official_first") || null;
      g.first = first;
      g.official = first ? first.score : null;
      g.scores = g.attempts.map((a) => a.score);
      g.gain = g.scores.length > 1 ? Math.max(...g.scores.slice(1)) - g.scores[0] : null;
      g.pct = Math.max(0, ...g.logs.map((l) => Number(l.completion_pct) || 0), ...g.attempts.map((a) => Number(a.completion_pct) || 0));
      g.supp = first ? yes(first.supplement_before) : g.logs.some((l) => yes(l.supplement_opened));
    });
  }

  const inUnit = () => groups.filter((g) => ui.unit === "all" || g.unit === ui.unit);
  function visible() {
    const q = ui.q.trim().toLowerCase();
    const list = inUnit().filter((g) =>
      (!q || g.sid.toLowerCase().includes(q) || g.name.toLowerCase().includes(q)) &&
      (ui.quick === "all" || (ui.quick === "fail" && g.official !== null && g.official < 60) ||
        (ui.quick === "retry" && g.attempts.length > 1) || (ui.quick === "supp" && g.first && g.supp)));
    const val = { sid: (g) => g.sid, name: (g) => g.name, unit: (g) => g.unit, official: (g) => g.official, gain: (g) => g.gain, tries: (g) => g.attempts.length, pct: (g) => g.pct, supp: (g) => g.first ? Number(g.supp) : null }[ui.sort];
    return list.sort((a, b) => {
      const x = val(a), y = val(b);
      if (x === null || y === null) return (x === null) - (y === null);     // 沒資料的永遠排最後
      const c = typeof x === "string" ? x.localeCompare(y, "zh-Hant-TW", { numeric: true }) : x - y;
      return c * ui.dir || a.sid.localeCompare(b.sid, "en", { numeric: true }) || a.unit.localeCompare(b.unit);
    });
  }

  // ---------- KPI ----------
  function renderKpis() {
    const list = inUnit(), done = list.filter((g) => g.first);
    const people = new Set(list.map((g) => g.sid)).size, donePeople = new Set(done.map((g) => g.sid)).size;
    const avg = mean(done.map((g) => g.official)), pct = mean(list.map((g) => g.pct));

    // 每位學生 × 單元 × 版本取累計有效秒數的最大值（同一版本多次紀錄是累計值，不能相加）
    const best = new Map();
    list.forEach((g) => g.logs.forEach((l) => {
      const k = g.key + "|" + l.version;
      best.set(k, Math.max(best.get(k) || 0, Number(l.effective_seconds) || 0));
    }));
    const versions = content.units[0].versions, sum = {};
    best.forEach((sec, k) => { const v = k.split("|")[2]; sum[v] = (sum[v] || 0) + sec; });
    const total = versions.reduce((s, v) => s + (sum[v.id] || 0), 0);
    let x = 0;
    const parts = versions.map((v) => { const w = total ? (sum[v.id] || 0) / total * 100 : 0; const p = { v, w, x }; x += w; return p; });
    const bar = total
      ? `<svg class="pref" width="100%" height="18" role="img" aria-label="${parts.map((p) => p.v.label_zh + " " + Math.round(p.w) + "%").join("、")}">${parts.filter((p) => p.w > 0).map((p) =>
        `<rect x="${p.x}%" width="${p.w}%" height="18" fill="${SERIES[p.v.id]}" stroke="var(--surface)" stroke-width="2" data-tip="${esc(p.v.label_zh)}：${mmss(sum[p.v.id])}，占 ${Math.round(p.w)}%"/>`).join("")}</svg>
        <ul class="legend">${parts.map((p) => `<li><i style="background:${SERIES[p.v.id]}"></i>${esc(p.v.label_zh)}<b>${Math.round(p.w)}%</b></li>`).join("")}</ul>`
      : `<p class="muted">還沒有聆聽紀錄</p>`;
    $("#kpis").innerHTML = `
      <div class="card kpi"><h3>已完成測驗人數</h3><p class="big">${donePeople}<small>／${people} 人</small></p><p class="muted">分母是有聆聽或作答紀錄的學生</p></div>
      <div class="card kpi"><h3>首次正式平均分</h3><p class="big">${avg === null ? "—" : round1(avg)}<small>／100</small></p><p class="muted">只算首次成績，不含重做</p></div>
      <div class="card kpi"><h3>平均最高有效完播率</h3><p class="big">${pct === null ? "—" : Math.round(pct)}<small>%</small></p><p class="muted">每人取聽得最完整的版本</p></div>
      <div class="card kpi"><h3>三版本選聽比例</h3>${bar}<p class="muted">依有效聆聽時間計算</p></div>`;
  }

  // ---------- 成績表 ----------
  const COLS = [["sid", "學號"], ["name", "姓名"], ["unit", "單元"], ["official", "首次正式"], ["gain", "歷次成績"], ["tries", "作答次數"], ["pct", "最高有效完播率"], ["supp", "補充資料"]];
  const badge = (s) => s === null ? `<span class="badge none">未作答</span>` : `<span class="badge ${s >= 80 ? "good" : s >= 60 ? "mid" : "bad"}">${s}</span>`;
  const gainText = (g) => g.gain === null ? "" : `<em class="${g.gain > 0 ? "up" : ""}" title="重做最高分和首次正式成績的差距">${g.gain > 0 ? "▲ +" + g.gain : g.gain === 0 ? "持平" : "▼ " + g.gain}</em>`;
  const suppBadge = (g) => !g.first ? `<span class="tag">${g.supp ? "未作答，已查閱" : "—"}</span>` : g.supp ? `<span class="tag seen">作答前已查閱</span>` : `<span class="tag pure">純聽力作答</span>`;

  function renderTable() {
    $("#thead").innerHTML = `<tr>${COLS.map(([k, t]) => `<th scope="col" aria-sort="${ui.sort === k ? (ui.dir > 0 ? "ascending" : "descending") : "none"}"><button type="button" data-sort="${k}">${t}<span aria-hidden="true">${ui.sort === k ? (ui.dir > 0 ? " ▲" : " ▼") : ""}</span></button></th>`).join("")}</tr>`;
    const list = visible();
    $("#tbody").innerHTML = list.map((g) => `<tr data-key="${esc(g.key)}">
      <td><button type="button" class="row-open" aria-label="開啟 ${esc(g.name)} 的詳細紀錄">${esc(g.sid)}</button></td><td>${esc(g.name)}</td><td>${esc(unitOf(g.unit).label)}</td>
      <td>${badge(g.official)}</td>
      <td class="traj">${g.scores.length ? g.scores.join(" → ") : "—"} ${gainText(g)}</td>
      <td class="num">${g.attempts.length}</td>
      <td><div class="meter"><svg width="90" height="8" aria-hidden="true"><rect width="90" height="8" rx="4" class="m-bg"/><rect width="${Math.min(100, g.pct) * 0.9}" height="8" rx="4" class="m-on"/></svg><span>${Math.round(g.pct)}%</span></div></td>
      <td>${suppBadge(g)}</td></tr>`).join("") ||
      `<tr><td colspan="${COLS.length}" class="empty">${groups.length ? "沒有符合條件的學生，換個篩選條件試試。" : online ? "還沒有學生紀錄。學生開始聆聽後，按「重新整理」就會出現。" : "這個瀏覽器還沒有紀錄。可以按「載入 15 位模擬學生資料」預覽。"}</td></tr>`;
    $("#rowCount").textContent = list.length ? `顯示 ${list.length} 筆（每位學生每個單元一筆），點選可看詳細紀錄` : "";
  }

  // ---------- 錯題雷達 ----------
  function itemStats(unit) {
    const firsts = groups.filter((g) => g.unit === unit.id && g.first);
    const stats = unit.quiz.map((q, i) => {
      const picks = [0, 0, 0, 0];
      let right = 0, n = 0;
      firsts.forEach((g) => {
        const a = g.first.answers.find((x) => x.id === q.id);
        if (!a) return;
        n++;
        if (a.choice === q.answer) right++;
        if (picks[a.choice] !== undefined) picks[a.choice]++;
      });
      return { q, no: i + 1, n, right, picks, rate: n ? right / n * 100 : 0 };
    });
    stats.filter((s) => s.n && s.rate < 100).sort((a, b) => a.rate - b.rate || a.no - b.no).slice(0, 3).forEach((s, i) => { s.rank = i + 1; });
    return { stats, n: firsts.length };
  }
  function renderItems() {
    $("#items").innerHTML = content.units.filter((u) => ui.unit === "all" || u.id === ui.unit).map((u) => {
      const { stats, n } = itemStats(u);
      return `<div class="card items"><h2>${esc(u.label)} 各題首次作答答對率</h2>
        <p class="muted">${n ? `共 ${n} 人首次作答。標示「最需檢討」的是答對率最低的 3 題，點題目可看選項分佈。` : "還沒有人作答這個單元。"}</p>
        ${n ? stats.map((s) => {
          const open = ui.open[s.q.id];
          return `<div class="item ${s.rank ? "low" : ""}">
            <button type="button" data-item="${esc(s.q.id)}" aria-expanded="${!!open}">
              <span class="i-no">第 ${s.no} 題</span>
              <svg class="i-bar" width="100%" height="16" aria-hidden="true"><rect width="100%" height="16" rx="4" class="m-bg"/><rect width="${s.rate}%" height="16" rx="4" class="i-fill"/></svg>
              <span class="i-rate">${Math.round(s.rate)}%</span><span class="i-flag">${s.rank ? `⚑ 最需檢討 ${s.rank}` : ""}</span>
            </button>
            ${open ? `<div class="i-detail"><p><b>${esc(s.q.question)}</b></p><ul>${s.q.options.map((o, k) => `<li class="${k === s.q.answer ? "right" : ""}"><span>${LETTERS[k]}. ${esc(o)}${k === s.q.answer ? "<em>✓ 正解</em>" : ""}</span>
              <svg width="100%" height="10" aria-hidden="true"><rect width="100%" height="10" rx="4" class="m-bg"/><rect width="${s.picks[k] / s.n * 100}%" height="10" rx="4" class="${k === s.q.answer ? "o-right" : "o-other"}"/></svg><b>${s.picks[k]} 人</b></li>`).join("")}</ul>
              <p class="muted">${esc(s.q.explanation_zh)}（線索 ${esc(s.q.anchor_id)}）</p></div>` : ""}
          </div>`;
        }).join("") : ""}</div>`;
    }).join("");
  }

  // ---------- 詳細抽屜 ----------
  /* 同一學號出現不同姓名，多半是別人打錯學號，標出來讓老師判斷要刪哪一筆 */
  const nameTag = (g, r) => { const n = String(r.student_name || ""); return n && n !== g.name ? `<span class="tag other-name">填的姓名：${esc(n)}</span>` : ""; };
  function openDrawer(key) {
    const g = groups.find((x) => x.key === key);
    if (!g) return;
    const u = unitOf(g.unit);
    const logs = g.logs.slice().reverse();
    $("#drawerBody").innerHTML = `
      <div class="d-head"><div><p class="eyebrow">${esc(u.label)}・${esc(u.title_zh)}</p><h2 id="drawerTitle">${esc(g.name)}（${esc(g.sid)}）</h2></div><button type="button" class="btn" id="closeDrawer">關閉</button></div>
      <p class="d-sum">首次正式 ${badge(g.official)} ${suppBadge(g)} <span>最高有效完播率 ${Math.round(g.pct)}%</span></p>
      <h3>聆聽紀錄</h3>
      ${logs.length ? `<ol class="timeline">${logs.map((l) => `<li><p><b>${esc(versionLabel(l.version))}</b>${nameTag(g, l)}<time>${when(l.timestamp)}</time></p>
        <dl><div><dt>有效聆聽</dt><dd>${mmss(l.effective_seconds)}</dd></div><div><dt>完播率</dt><dd>${Math.round(l.completion_pct)}%</dd></div><div><dt>播放</dt><dd>${esc(l.play_count)} 次</dd></div><div><dt>倒退</dt><dd>${esc(l.rewind_count)} 次</dd></div><div><dt>補充資料</dt><dd>${yes(l.supplement_opened) ? "停留 " + mmss(l.supplement_seconds) : "未開啟"}</dd></div></dl>${online ? `<button type="button" class="btn-text del" data-log="${esc(l.log_id)}">刪除這筆聆聽紀錄</button>` : ""}</li>`).join("")}</ol>` : `<p class="muted">沒有聆聽紀錄。</p>`}
      <h3>測驗紀錄</h3>
      ${g.attempts.length ? g.attempts.map((a, i) => `<details class="attempt" ${i === 0 ? "open" : ""}><summary>第 ${esc(a.attempt_number)} 次 ${badge(a.score)} <span>${a.attempt_type === "official_first" ? "首次正式" : "重做練習"}</span>${nameTag(g, a)}<time>${when(a.timestamp)}</time></summary>
        <p class="muted">作答時最高完播：${esc(versionLabel(a.version))} ${Math.round(a.completion_pct)}%</p>
        <ul class="per-q">${u.quiz.map((q, k) => {
          const x = a.answers.find((y) => y.id === q.id);
          return `<li class="${x && x.correct ? "ok" : "ng"}"><b>${x && x.correct ? "✓" : "✗"} ${k + 1}</b><span>${esc(q.question)}${x && x.correct ? "" : `<small>選了：${x && q.options[x.choice] ? LETTERS[x.choice] + ". " + esc(q.options[x.choice]) : "—"}<br>正解：${LETTERS[q.answer]}. ${esc(q.options[q.answer])}</small>`}</span></li>`;
        }).join("")}</ul>${online ? `<button type="button" class="btn-text del" data-attempt="${esc(a.attempt_id)}">刪除這次作答</button>` : ""}</details>`).join("") : `<p class="muted">還沒有作答。</p>`}
      ${online ? `<div class="del-all"><button type="button" class="btn danger" id="delAll">刪除這位學生的 ${esc(u.label)} 全部紀錄</button><p class="muted">適合用在測試資料，或整份打錯學號的紀錄。</p></div>` : ""}`;
    $("#closeDrawer").addEventListener("click", () => $("#drawer").close());
    $$("#drawerBody [data-log]").forEach((b) => b.addEventListener("click", () => askDelete(g, g.logs.filter((l) => l.log_id === b.dataset.log), [])));
    $$("#drawerBody [data-attempt]").forEach((b) => b.addEventListener("click", () => askDelete(g, [], g.attempts.filter((a) => a.attempt_id === b.dataset.attempt))));
    if (online) $("#delAll").addEventListener("click", () => askDelete(g, g.logs, g.attempts));
    if (!$("#drawer").open) $("#drawer").showModal();
    $("#drawer").scrollTop = 0;
  }

  // ---------- 刪除紀錄（只有接上後端才有；後端會先備份再刪） ----------
  let deleting = null;
  function askDelete(g, logs, attempts) {
    deleting = { g, logs, attempts };
    const left = g.attempts.filter((a) => !attempts.includes(a));
    const items = [logs.length && `聆聽紀錄 ${logs.length} 筆`, attempts.length && `作答 ${attempts.length} 次（${attempts.map((a) => a.score + " 分").join("、")}）`].filter(Boolean);
    const all = Array.from(new Set(logs.concat(attempts).map((r) => String(r.student_name || "")).filter(Boolean)));
    const names = all.some((n) => n !== g.name) ? all : [];
    const next = attempts.includes(g.first) && left.length ? `<p><b>注意：</b>刪掉的包含首次正式成績。刪除後，正式成績會改成下一次作答的 <b>${left[0].score} 分</b>。</p>` : "";
    $("#delText").innerHTML = `<p><b>${esc(g.name)}（${esc(g.sid)}）・${esc(unitOf(g.unit).label)}</b></p><p>要刪除：${items.join("、")}</p>${names.length ? `<p>這些紀錄填的姓名：<b>${names.map(esc).join("、")}</b></p>` : ""}${next}<p class="muted">刪掉的資料會移到試算表的 Deleted_Logs、Deleted_Quiz，刪錯時可以從那裡找回。</p>`;
    $("#delError").hidden = true;
    $("#delOk").textContent = "刪除";
    $("#delDlg").showModal();
  }
  async function doDelete() {
    const { g, logs, attempts } = deleting;
    $("#delOk").disabled = $("#delCancel").disabled = true;
    $("#delOk").textContent = "刪除中…";
    let err = "";
    try {
      const res = await fetch(cfg.TRACKING_ENDPOINT, {
        method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ kind: "delete_records", pin, student_id: g.sid, unit: g.unit, log_ids: logs.map((l) => l.log_id), attempt_ids: attempts.map((a) => a.attempt_id) })
      });
      const reply = await res.json();
      if (!reply.ok) err = reply.error === "INVALID_PAYLOAD" ? "後端還是舊版，不支援刪除。請先把新版程式貼到 Apps Script，再部署新版本。" : ERRORS[reply.error] || "後端發生錯誤，請按重新整理，確認資料有沒有刪除。";
    } catch (e) { err = "連線中斷，不確定有沒有刪除成功。請按重新整理確認。"; }
    $("#delOk").disabled = $("#delCancel").disabled = false;
    $("#delOk").textContent = "刪除";
    if (err) { $("#delError").textContent = err; $("#delError").hidden = false; return; }
    $("#delDlg").close();
    const failed = await reload();
    if (!failed && groups.some((x) => x.key === g.key)) openDrawer(g.key); else $("#drawer").close();
    $("#status").textContent = `已刪除 ${g.name}（${g.sid}）的紀錄。` + $("#status").textContent;
  }

  // ---------- CSV ----------
  function csvCell(v) {
    let s = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s) && isNaN(s)) s = "'" + s;        // 避免 Excel 把姓名當公式執行
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  function buildCsv() {
    const units = content.units.filter((u) => ui.unit === "all" || u.id === ui.unit);
    const head = ["學號", "姓名"];
    units.forEach((u) => ["首次正式成績", "總作答次數", "重做最高分", "最新成績", "歷次成績軌跡", "最高有效完播率%", "首次作答前是否查閱補充資料"].forEach((t) => head.push(`${u.label} ${t}`)));
    const people = new Map();
    inUnit().forEach((g) => { if (!people.has(g.sid)) people.set(g.sid, { name: g.name, units: {} }); people.get(g.sid).units[g.unit] = g; });
    const rows = Array.from(people.entries()).sort((a, b) => a[0].localeCompare(b[0], "en", { numeric: true })).map(([sid, p]) => {
      // 開頭是 0 或超過 11 碼的純數字學號，Excel 會改掉，所以用 ="..." 保護
      const row = [/^0\d+$|^\d{12,}$/.test(sid) ? `="${sid}"` : csvCell(sid), csvCell(p.name)];
      units.forEach((u) => {
        const g = p.units[u.id];
        if (!g) { row.push("", 0, "", "", "", "", ""); return; }
        const retry = g.scores.slice(1);
        row.push(...[g.official, g.attempts.length, retry.length ? Math.max(...retry) : "", g.scores.length ? g.scores[g.scores.length - 1] : "", g.scores.join(" → "), round1(g.pct), g.first ? (g.supp ? "是" : "否") : ""].map(csvCell));
      });
      return row.join(",");
    });
    return "\uFEFF" + [head.map(csvCell).join(","), ...rows].join("\r\n") + "\r\n";
  }
  function exportCsv() {
    const a = document.createElement("a"), d = new Date();
    a.href = URL.createObjectURL(new Blob([buildCsv()], { type: "text/csv;charset=utf-8" }));
    a.download = `英文Podcast記分總表_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------- 畫面更新與事件 ----------
  function renderAll() {
    $("#unitFilter").innerHTML = [["all", "全部單元"], ...content.units.map((u) => [u.id, u.label])].map(([id, t]) => `<button type="button" data-unit="${esc(id)}" aria-pressed="${ui.unit === id}">${esc(t)}</button>`).join("");
    $("#quickFilter").innerHTML = [["all", "全部"], ["fail", "未及格 <60"], ["retry", "有重做練習"], ["supp", "作答前看過補充資料"]].map(([id, t]) => `<button type="button" data-quick="${id}" aria-pressed="${ui.quick === id}">${esc(t)}</button>`).join("");
    $("#demoBtn").hidden = online;
    $("#demoBtn").textContent = demo ? "清除模擬資料" : "載入 15 位模擬學生資料";
    renderKpis(); renderTable(); renderItems();
  }
  const ERRORS = { INVALID_PIN: "密碼不正確，請再試一次。", PIN_NOT_SET: "後端還沒設定教師密碼，請到 Apps Script 的指令碼屬性新增 TEACHER_PIN。" };
  async function reload() {
    $("#refresh").disabled = true;
    $("#status").textContent = "讀取中…";
    try {
      await fetchData();
      renderAll();
      $("#status").textContent = (online ? "資料來源：Google 試算表" : demo ? "離線展示模式：目前顯示的包含模擬資料，不是真實學生" : "離線展示模式：只顯示這個瀏覽器裡的紀錄") + `・更新於 ${when(new Date())}`;
      return null;
    } catch (e) {
      const msg = ERRORS[e.message] || "讀取失敗，請確認網路連線與 config.js 的 TRACKING_ENDPOINT，再按重新整理。";
      $("#status").textContent = msg;
      return msg;
    } finally { $("#refresh").disabled = false; }
  }

  $("#pinForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#pinBtn").disabled = true;
    await loading;                       // 網路慢時，題庫還沒載完就按登入也要等，不能沒反應
    if (!content) return;
    pin = $("#pin").value;
    const err = await reload();
    $("#pinBtn").disabled = false;
    $("#pinError").textContent = err || "";
    $("#pinError").hidden = !err;
    if (err) { $("#pin").select(); return; }
    $("#login").hidden = true; $("#dash").hidden = false; $("#logout").hidden = false;
  });
  $("#logout").addEventListener("click", () => location.reload());
  $("#refresh").addEventListener("click", reload);
  $("#exportCsv").addEventListener("click", exportCsv);
  $("#demoBtn").addEventListener("click", () => { demo = !demo; reload(); });
  $("#search").addEventListener("input", (e) => { ui.q = e.target.value; renderTable(); });
  $("#unitFilter").addEventListener("click", (e) => { const b = e.target.closest("[data-unit]"); if (b) { ui.unit = b.dataset.unit; renderAll(); $(`[data-unit="${ui.unit}"]`).focus(); } });
  $("#quickFilter").addEventListener("click", (e) => { const b = e.target.closest("[data-quick]"); if (b) { ui.quick = b.dataset.quick; renderAll(); $(`[data-quick="${ui.quick}"]`).focus(); } });
  $("#thead").addEventListener("click", (e) => {
    const b = e.target.closest("[data-sort]");
    if (!b) return;
    if (ui.sort === b.dataset.sort) ui.dir = -ui.dir; else { ui.sort = b.dataset.sort; ui.dir = 1; }
    renderTable();
    $(`[data-sort="${ui.sort}"]`).focus();
  });
  $("#tbody").addEventListener("click", (e) => { const tr = e.target.closest("tr[data-key]"); if (tr) openDrawer(tr.dataset.key); });
  $("#items").addEventListener("click", (e) => {
    const b = e.target.closest("[data-item]");
    if (!b) return;
    ui.open[b.dataset.item] = !ui.open[b.dataset.item];
    renderItems();
    $(`[data-item="${b.dataset.item}"]`).focus();
  });
  $("#delCancel").addEventListener("click", () => $("#delDlg").close());
  $("#delOk").addEventListener("click", doDelete);
  $("#delDlg").addEventListener("cancel", (e) => { if ($("#delOk").disabled) e.preventDefault(); });
  $("#drawer").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  document.addEventListener("pointermove", (e) => {
    const t = e.target.closest && e.target.closest("[data-tip]"), tip = $("#tip");
    tip.hidden = !t;
    if (t) { tip.textContent = t.dataset.tip; tip.style.left = Math.min(e.clientX + 12, innerWidth - tip.offsetWidth - 8) + "px"; tip.style.top = e.clientY + 16 + "px"; }
  });

  loading = (async function init() {
    $("#modeNote").textContent = online ? "輸入 Apps Script 設定的 TEACHER_PIN。" : "目前是離線展示模式，使用 config.js 裡的測試密碼。";
    try { content = await App.loadContent(); }
    catch (e) { $("#login").innerHTML = `<div class="card">${App.loadErrorHtml(e)}</div>`; }
  })();
})();
