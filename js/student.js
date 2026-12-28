/* 學生端：登入、聆聽追蹤、補充資料隔離、測驗 */
(function () {
  "use strict";
  const { cfg, store, esc, $, $$, uid, mmss, mergeSegments, segmentSeconds } = App;
  const audio = $("#audio");
  const THRESHOLD = cfg.QUIZ_UNLOCK_THRESHOLD;
  const LETTERS = ["A", "B", "C", "D"];

  let content = null, manifest = {};
  let student = null;      // {id, name}
  let progress = null;     // 這位學生的所有進度
  let unit = null, version = null;
  let view = "loading";
  let session = {};        // 本次開頁每個單元×版本的紀錄列
  let suppOpenedAt = 0;
  let lastSave = 0, lastLog = 0;
  let baseSegments = [];   // 載入音檔前就已經聽過的段落
  let loadedKey = "";
  let seeking = false;

  // ---------- 進度資料 ----------
  const progressKey = () => "progress." + student.id;
  const saveProgress = () => store.set(progressKey(), progress);
  function unitState(id) {
    if (!progress.units[id]) {
      progress.units[id] = { versions: {}, supplement: { opens: 0, seconds: 0 }, attempts: [], server: [], draft: null };
    }
    return progress.units[id];
  }
  function versionState(uId, vId) {
    const u = unitState(uId);
    if (!u.versions[vId]) u.versions[vId] = { segments: [], duration: 0, position: 0 };
    return u.versions[vId];
  }
  const completion = (vs) => vs && vs.duration ? Math.min(1, segmentSeconds(vs.segments) / vs.duration) : 0;
  function bestVersion(uId) {
    let best = { id: version ? version.id : "", pct: 0 };
    for (const [id, vs] of Object.entries(unitState(uId).versions)) {
      if (completion(vs) > best.pct) best = { id, pct: completion(vs) };
    }
    return best;
  }
  /* 後端已確認的紀錄排在前面，再接上尚未同步的本機紀錄。 */
  function history(uId) {
    const u = unitState(uId);
    return u.server.map((h) => h.score).concat(u.attempts.filter((a) => !App.online || isPending(a)).map((a) => a.score));
  }
  /* 已交卷、後端還沒確認。離線試用時留下的作答不在佇列裡，連線後不算紀錄。 */
  function isPending(a) { return App.online && !a.synced && App.pendingQuiz().includes(a.attempt_id); }

  // ---------- 聆聽紀錄列 ----------
  function sessionRow() {
    const key = unit.id + "|" + version.id;
    if (!session[key]) session[key] = { log_id: uid(), plays: 0, rewinds: 0, suppOpened: false, suppSeconds: 0 };
    return session[key];
  }
  function sendLog() {
    if (!student || !unit || !version) return;
    const row = sessionRow();
    if (!row.plays && !row.suppOpened) return;
    const vs = versionState(unit.id, version.id);
    App.send("learning_log", {
      log_id: row.log_id, student_id: student.id, student_name: student.name, unit: unit.id, version: version.id,
      effective_seconds: Math.round(segmentSeconds(vs.segments)), completion_pct: Math.round(completion(vs) * 1000) / 10,
      play_count: row.plays, rewind_count: row.rewinds,
      supplement_opened: row.suppOpened, supplement_seconds: Math.round(row.suppSeconds),
      timestamp: new Date().toISOString()
    });
    lastLog = Date.now();
  }

  // ---------- 有效聆聽 ----------
  function commitListening() {
    if (!unit || !version || loadedKey !== unit.id + "|" + version.id || !audio.duration) return;
    const played = [];
    for (let i = 0; i < audio.played.length; i++) played.push([audio.played.start(i), audio.played.end(i)]);
    const vs = versionState(unit.id, version.id);
    vs.segments = mergeSegments(baseSegments.concat(played)).map((s) => [Math.round(s[0] * 100) / 100, Math.round(Math.min(s[1], audio.duration) * 100) / 100]);
    vs.position = audio.ended ? 0 : audio.currentTime;
  }

  function loadAudio() {
    const vs = versionState(unit.id, version.id);
    loadedKey = "";
    audio.pause();
    $("#audioNotice").hidden = true;
    $("#tDur").textContent = "--:--";
    setPlayerEnabled(false);
    audio.src = version.audio;
    audio.load();
    baseSegments = vs.segments.map((s) => s.slice());
    renderPlayer();
  }
  function setPlayerEnabled(on) {
    ["#playBtn", "#back10", "#seek"].forEach((s) => { $(s).disabled = !on; });
  }

  audio.addEventListener("loadedmetadata", () => {
    const vs = versionState(unit.id, version.id);
    if (vs.duration && Math.abs(vs.duration - audio.duration) > 0.5) {   // 音檔換過了，舊的聆聽區段不再適用
      vs.segments = []; vs.position = 0; baseSegments = [];
    }
    vs.duration = audio.duration;
    loadedKey = unit.id + "|" + version.id;
    if (vs.position > 0 && vs.position < audio.duration - 1) audio.currentTime = vs.position;
    setPlayerEnabled(true);
    const info = manifest[unit.id + "_" + version.id];
    if (info && info.placeholder) showNotice("目前是測試用音檔，不是正式 Podcast。");
    renderPlayer(); renderGate();
  });
  audio.addEventListener("error", () => {
    if (!audio.getAttribute("src")) return;
    showNotice("這個版本的音檔還沒準備好，請先選其他版本，或通知老師。");
    setPlayerEnabled(false);
  });
  audio.addEventListener("play", () => {
    if (view !== "listen" || unitState(unit.id).draft) { audio.pause(); return; }   // 媒體鍵也不能在補充資料或測驗中播放
    sessionRow().plays++;
    renderPlayer();
  });
  audio.addEventListener("pause", () => { if (loadedKey) { commitListening(); saveProgress(); sendLog(); renderPlayer(); renderGate(); } });
  audio.addEventListener("timeupdate", () => {
    if (!loadedKey) return;
    commitListening();
    const now = Date.now();
    if (now - lastSave > 5000) { saveProgress(); lastSave = now; }
    if (!audio.paused && now - lastLog > cfg.LOG_INTERVAL_SECONDS * 1000) sendLog();
    renderPlayer(); renderGate();
  });
  function showNotice(text) { const n = $("#audioNotice"); n.textContent = text; n.hidden = false; }

  function seekTo(t) {
    const from = audio.currentTime;
    if (t < from - 1) sessionRow().rewinds++;
    audio.currentTime = Math.max(0, Math.min(t, audio.duration - 0.05));
    renderPlayer();
  }
  $("#playBtn").addEventListener("click", () => {
    if (audio.paused) audio.play().catch(() => showNotice("無法播放，請再按一次播放鍵。"));
    else audio.pause();
  });
  $("#back10").addEventListener("click", () => seekTo(audio.currentTime - 10));
  $("#seek").addEventListener("input", (e) => { seeking = true; $("#tNow").textContent = mmss(e.target.value / 1000 * audio.duration); });
  $("#seek").addEventListener("change", (e) => { seeking = false; seekTo(e.target.value / 1000 * audio.duration); });

  // ---------- 畫面 ----------
  function show(next) {
    view = next;
    document.body.dataset.view = next;
    $$(".view").forEach((s) => { s.hidden = s.id !== "view-" + next; });
    if (next !== "listen") audio.pause();
    window.scrollTo(0, 0);
  }

  function renderPlayer() {
    if (!unit || !version) return;
    const dur = audio.duration || 0, vs = versionState(unit.id, version.id);
    if (!seeking) {
      $("#tNow").textContent = mmss(audio.currentTime);
      $("#seek").value = dur ? Math.round(audio.currentTime / dur * 1000) : 0;
    }
    if (dur) $("#tDur").textContent = mmss(dur);
    $("#seek").setAttribute("aria-valuetext", mmss(audio.currentTime));
    $("#playBtn").setAttribute("aria-label", audio.paused ? "播放" : "暫停");
    $("#playIcon").setAttribute("d", audio.paused ? "M8 5l11 7-11 7z" : "M7 5h4v14H7zM13 5h4v14h-4z");
    const total = vs.duration || dur;
    $("#coverageSvg").innerHTML = `<rect class="cov-bg" width="100%" height="10" rx="3"/>` + (total ? vs.segments.map((s) =>
      `<rect class="cov-on" x="${(s[0] / total * 100).toFixed(2)}%" width="${Math.max(0.2, (s[1] - s[0]) / total * 100).toFixed(2)}%" height="10"/>`).join("") : "");
    $("#covText").textContent = `有效完播率 ${Math.floor(completion(vs) * 100)}%`;
    $$(".version").forEach((b) => {
      const pct = Math.floor(completion(unitState(unit.id).versions[b.dataset.id]) * 100);
      $(".v-pct", b).textContent = pct ? `已聽 ${pct}%` : "尚未聆聽";
    });
  }

  function historyLine(uId) {
    const h = history(uId);
    if (!h.length) return "";
    if (unitState(uId).attempts.some(isPending)) return `<p class="history"><b>成績上傳中，請先不要關閉網頁</b><span>老師端確認後，才會顯示正式紀錄。</span></p>`;
    return `<p class="history"><b>首次正式成績：${h[0]} 分</b><span>共作答 ${h.length} 次</span><span>歷次成績：${h.join(" → ")}</span></p>`;
  }

  let gateHtml = "";
  function renderGate() {
    if (!unit) return;
    const best = bestVersion(unit.id).pct, h = history(unit.id);
    const open = best >= THRESHOLD || h.length > 0;
    const need = Math.round(THRESHOLD * 100), pct = Math.floor(best * 100);
    const u = unitState(unit.id);
    const html = `<h2>聽力測驗</h2>
      <div class="gate-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="最高有效完播率">
        <i style="width:${pct}%"></i><em style="left:${need}%"></em></div>
      <p class="gate-num"><b>${pct}%</b><span>最高有效完播率，達 ${need}% 解鎖</span></p>
      ${open ? "" : `<p class="muted">任一版本有效聆聽達 ${need}% 後，就能作答 10 題選擇題。</p>`}
      ${historyLine(unit.id)}
      <button type="button" class="btn primary" id="startQuiz" ${open ? "" : "disabled"}>${!open ? "尚未解鎖" : h.length ? "再練習一次" : "開始正式測驗"}</button>
      ${open && !h.length ? `<p class="hint">第一次交卷就是正式成績，之後都算練習。</p>` : ""}
      ${u.attempts.length ? `<button type="button" class="btn-text" id="reviewQuiz">查看上次解析</button>` : ""}`;
    if (html === gateHtml) return;      // 內容沒變就不重畫，避免播放中按鈕失去焦點
    gateHtml = html;
    $("#quizGate").innerHTML = html;
    $("#startQuiz").addEventListener("click", startQuiz);
    const r = $("#reviewQuiz");
    if (r) r.addEventListener("click", () => { renderResult(u.attempts[u.attempts.length - 1]); show("quiz"); });
  }

  function selectUnit(id) {
    if (unit) { commitListening(); audio.pause(); }
    unit = content.units.find((u) => u.id === id) || content.units[0];
    progress.lastUnit = unit.id;
    document.body.dataset.theme = unit.theme;
    $$("#unitTabs button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.id === unit.id));
    $("#unitMeta").textContent = `${unit.label}・${unit.accent_zh}・主持人 ${unit.hosts.female} 與 ${unit.hosts.male}`;
    $("#unitTitle").textContent = unit.title;
    $("#unitTitleZh").textContent = unit.title_zh;
    $("#versionList").innerHTML = unit.versions.map((v) =>
      `<button type="button" class="version" data-id="${esc(v.id)}"><b>${esc(v.label_zh)}</b><span>${esc(v.desc_zh)}</span><small class="v-pct"></small></button>`).join("");
    $$(".version").forEach((b) => b.addEventListener("click", () => selectVersion(b.dataset.id)));
    version = null;
    selectVersion(unitState(unit.id).lastVersion || unit.versions[0].id);
    renderGate();
  }
  function selectVersion(id) {
    if (version && version.id === id) return;
    if (version) { commitListening(); audio.pause(); }
    version = unit.versions.find((v) => v.id === id) || unit.versions[0];
    unitState(unit.id).lastVersion = version.id;
    $$(".version").forEach((b) => b.setAttribute("aria-pressed", b.dataset.id === version.id));
    saveProgress();
    loadAudio();
  }

  // ---------- 補充資料 ----------
  function openSupplement() {
    if (unitState(unit.id).draft) return;
    audio.pause();
    const u = unitState(unit.id), row = sessionRow();
    u.supplement.opens++;
    row.suppOpened = true;
    suppOpenedAt = Date.now();
    saveProgress(); sendLog();
    $("#suppTitle").textContent = `${unit.label}　${unit.title}`;
    $("#suppVersion").textContent = `（${version.label_zh}）`;
    $("#transcript").innerHTML = version.transcript.map((l) => `<p><b class="${l.speaker === unit.hosts.female ? "f" : "m"}">${esc(l.speaker)}</b>${esc(l.text)}</p>`).join("");
    $("#vocab").innerHTML = unit.vocabulary.map((w) => `<div class="word"><p><b>${esc(w.word)}</b> <i>${esc(w.pos)}</i> <span class="ipa">${esc(w.ipa)}</span><small>${esc(w.level)}</small></p><p>${esc(w.zh)}・${esc(w.def)}</p><p class="ex">${esc(w.example)}</p></div>`).join("");
    show("supplement");
    if (channel) channel.postMessage({ type: "pause", student: student.id });
  }
  function bankSupplementTime() {
    if (!suppOpenedAt) return;
    const sec = (Date.now() - suppOpenedAt) / 1000;
    unitState(unit.id).supplement.seconds += sec;
    sessionRow().suppSeconds += sec;
    suppOpenedAt = 0;
    saveProgress(); sendLog();
  }
  function closeSupplement() {
    bankSupplementTime();
    show("listen");
    renderPlayer(); renderGate();
    $("#openSupp").focus();
  }

  // ---------- 測驗 ----------
  function startQuiz() {
    const u = unitState(unit.id);
    if (!u.draft) u.draft = { answers: {}, started_at: new Date().toISOString() };
    saveProgress();
    renderQuiz();
    show("quiz");
  }
  function renderQuiz() {
    const u = unitState(unit.id), first = history(unit.id).length === 0;
    const box = $("#view-quiz");
    box.innerHTML = `
      <div class="quiz-head">
        <div><p class="eyebrow">${esc(unit.label)}・${first ? "正式測驗（只有這一次計分）" : "重做練習（不影響正式成績）"}</p>
        <h1 id="quizTitle">10 題選擇題，每題 10 分</h1></div>
        <div class="quiz-tools"><button type="button" class="btn" disabled title="作答時不能查看">補充資料（作答中鎖定）</button>
        <button type="button" class="btn" id="leaveQuiz">離開測驗</button></div>
      </div>
      <form id="quizForm">${unit.quiz.map((q, i) => `
        <fieldset class="card q" id="q${i}"><legend><span>${i + 1}</span>${esc(q.question)}</legend>
        ${q.options.map((o, k) => `<label><input type="radio" name="q${i}" value="${k}" ${u.draft.answers[q.id] === k ? "checked" : ""}><b>${LETTERS[k]}</b><span>${esc(o)}</span></label>`).join("")}
        </fieldset>`).join("")}
        <div class="submit-bar"><span id="answered" role="status"></span><button class="btn primary" type="submit">交卷</button></div>
      </form>`;
    const count = () => {
      const n = Object.keys(u.draft.answers).length;
      $("#answered").textContent = n < unit.quiz.length ? `已作答 ${n}／${unit.quiz.length} 題` : "全部作答完畢，可以交卷";
    };
    count();
    $("#quizForm").addEventListener("change", (e) => {
      const q = unit.quiz[+e.target.name.slice(1)];
      u.draft.answers[q.id] = +e.target.value;
      e.target.closest("fieldset").classList.remove("missing");
      saveProgress(); count();
    });
    $("#quizForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const missing = unit.quiz.findIndex((q) => !(q.id in u.draft.answers));
      if (missing >= 0) {
        const f = $("#q" + missing);
        f.classList.add("missing");
        f.scrollIntoView({ block: "center" });
        $("input", f).focus({ preventScroll: true });
        $("#answered").textContent = `第 ${missing + 1} 題還沒作答`;
        return;
      }
      submitQuiz();
    });
    $("#leaveQuiz").addEventListener("click", async () => {
      if (!(await ask("離開後，這次選的答案會清除，也不會計分。確定要離開嗎？", "離開測驗"))) return;
      u.draft = null; saveProgress();
      show("listen"); gateHtml = ""; renderGate(); renderPlayer();
    });
  }
  function submitQuiz() {
    const u = unitState(unit.id);
    if (!u.draft) return;                       // 防止連點重複交卷
    const answers = unit.quiz.map((q, i) => ({ q: i + 1, id: q.id, choice: u.draft.answers[q.id], correct: u.draft.answers[q.id] === q.answer }));
    const right = answers.filter((a) => a.correct).length;
    const number = history(unit.id).length + 1, best = bestVersion(unit.id);
    const attempt = {
      attempt_id: uid(), student_id: student.id, student_name: student.name, unit: unit.id,
      attempt_number: number, attempt_type: number === 1 ? "official_first" : "practice_retry",
      version: best.id, completion_pct: Math.round(best.pct * 1000) / 10,
      supplement_before: u.supplement.opens > 0,
      score: right * content.points_per_question, correct_count: right, quiz_answers: answers,
      timestamp: new Date().toISOString()
    };
    u.draft = null;
    u.attempts.push(Object.assign({ synced: false }, attempt));
    saveProgress();
    App.send("quiz_result", attempt);
    renderResult(u.attempts[u.attempts.length - 1]);
    show("quiz");
  }
  function renderResult(attempt) {
    const box = $("#view-quiz");
    const byId = Object.fromEntries(attempt.quiz_answers.map((a) => [a.id, a]));
    box.innerHTML = `
      <div class="card result">
        <div class="score"><b>${attempt.score}</b><span>／100 分</span></div>
        <div><p class="eyebrow">${esc(unit.label)}・${isPending(attempt) ? "成績上傳中" : App.online && !attempt.synced ? "試用時的作答（不計分）" : attempt.attempt_type === "deleted" ? "這次作答已由老師刪除" : attempt.attempt_type === "official_first" ? "首次正式成績" : "第 " + attempt.attempt_number + " 次作答（練習）"}</p>
          <h1 id="quizTitle">答對 ${attempt.correct_count}／${unit.quiz.length} 題</h1>
          ${historyLine(unit.id)}
          <div class="result-btns"><button type="button" class="btn primary" id="retry">再練習一次</button><button type="button" class="btn" id="toListen">回聽力練習</button></div></div>
      </div>
      <h2 class="review-h">逐題解析</h2>
      ${unit.quiz.map((q, i) => {
        const a = byId[q.id] || { choice: -1, correct: false };
        return `<article class="card review ${a.correct ? "ok" : "ng"}"><p class="verdict">${a.correct ? "✓ 答對" : "✗ 答錯"}</p><h3>${i + 1}. ${esc(q.question)}</h3>
          <ul>${q.options.map((o, k) => `<li class="${k === q.answer ? "right" : k === a.choice ? "wrong" : ""}"><b>${LETTERS[k]}</b><span>${esc(o)}</span>${k === q.answer ? "<em>正解</em>" : k === a.choice ? "<em>你的答案</em>" : ""}</li>`).join("")}</ul>
          <p class="explain">${esc(q.explanation_en)}<br>${esc(q.explanation_zh)}</p></article>`;
      }).join("")}`;
    $("#retry").addEventListener("click", startQuiz);
    $("#toListen").addEventListener("click", () => { show("listen"); gateHtml = ""; renderGate(); renderPlayer(); });
  }

  function ask(text, yes) {
    const d = $("#confirmDlg");
    $("#confirmText").textContent = text;
    $("#confirmYes").textContent = yes;
    d.returnValue = "no";
    d.showModal();
    return new Promise((res) => d.addEventListener("close", () => res(d.returnValue === "yes"), { once: true }));
  }

  // ---------- 同步：以後端判定的第幾次作答為準 ----------
  App.onSync((body, reply) => {
    if (body && body.kind === "quiz_result" && reply.ok) {
      const key = "progress." + body.record.student_id;
      const mine = student && body.record.student_id === student.id;
      const p = mine ? progress : store.get(key, null);
      const u = p && p.units[body.record.unit];
      if (u) {
        const a = u.attempts.find((x) => x.attempt_id === body.record.attempt_id);
        if (a) Object.assign(a, { synced: true, attempt_number: reply.attempt_number, attempt_type: reply.attempt_type });
        u.server = reply.history || u.server;
        store.set(key, p);
        if (mine && unit && unit.id === body.record.unit) {
          gateHtml = ""; renderGate();
          if (view === "quiz" && !u.draft && a) renderResult(a);
        }
      }
    }
    renderSync();
  });
  function renderSync() {
    const n = App.pending();
    $("#syncState").textContent = !App.online ? "離線展示模式：紀錄只存在這台裝置的瀏覽器。" : n ? `有 ${n} 筆紀錄等待上傳，請保持連線。` : "紀錄已上傳。";
  }

  // ---------- 多分頁：另一頁打開補充資料時，這一頁也要停止播放 ----------
  const channel = "BroadcastChannel" in window ? new BroadcastChannel("erp") : null;
  if (channel) channel.onmessage = (e) => { if (student && e.data.type === "pause" && e.data.student === student.id) audio.pause(); };

  window.addEventListener("storage", (e) => {              // 同一位學生開兩個分頁時，沿用另一頁的最新進度，避免互相覆蓋
    if (!student || !unit || !version || !e.newValue || e.key !== "erp." + progressKey()) return;
    progress = JSON.parse(e.newValue);
    baseSegments = mergeSegments(baseSegments.concat(versionState(unit.id, version.id).segments));
    if (unitState(unit.id).draft) {
      audio.pause();
      if (view === "supplement") closeSupplement();
    }
    renderPlayer(); renderGate();
  });

  // ---------- 登入 ----------
  function login(s) {
    student = s;
    store.set("student", s);
    progress = store.get(progressKey(), null) || { units: {}, lastUnit: "" };
    session = {};
    unit = version = null; gateHtml = "";
    $("#who").hidden = false;
    $("#whoName").textContent = `${s.name}（${s.id}）`;
    const resume = content.units.find((u) => progress.units[u.id] && progress.units[u.id].draft);
    show("listen");
    selectUnit(resume ? resume.id : progress.lastUnit);
    if (resume) { renderQuiz(); show("quiz"); }     // 作答到一半重新整理，直接回到測驗
    renderSync();
  }
  $("#loginForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const id = $("#sid").value.trim().toUpperCase(), name = $("#sname").value.trim().replace(/\s+/g, " ");
    const err = !/^[A-Z0-9_-]{4,20}$/.test(id) ? "學號請輸入 4–20 個英文字母或數字。" : !name ? "請輸入姓名。" : "";
    $("#loginError").textContent = err;
    $("#loginError").hidden = !err;
    if (err) { (name && id ? $("#sid") : id ? $("#sname") : $("#sid")).focus(); return; }
    login({ id, name });
  });
  $("#switchStudent").addEventListener("click", () => {
    if (view === "supplement") bankSupplementTime();
    commitListening(); audio.pause(); saveProgress();
    store.remove("student");
    audio.removeAttribute("src"); audio.load();
    loadedKey = ""; student = null; unit = version = null;
    $("#who").hidden = true;
    $("#loginForm").reset();
    show("login");
    $("#sid").focus();
  });
  $("#openSupp").addEventListener("click", openSupplement);
  $("#closeSupp").addEventListener("click", closeSupplement);

  document.addEventListener("visibilitychange", () => {
    if (!student) return;
    if (document.hidden) {
      if (view === "supplement") bankSupplementTime();       // 離開頁面的時間不算停留
      else { commitListening(); saveProgress(); sendLog(); }
    } else if (view === "supplement") suppOpenedAt = Date.now();
  });
  window.addEventListener("pagehide", () => {
    if (!student) return;
    if (view === "supplement") bankSupplementTime();
    else { commitListening(); saveProgress(); sendLog(); }
  });

  // ---------- 啟動 ----------
  (async function init() {
    try { content = await App.loadContent(); }
    catch (e) { $("#view-loading").innerHTML = `<div class="card">${App.loadErrorHtml(e)}</div>`; return; }
    if (!App.online) {
      $("#trialNote").hidden = false;
      $("#loginNote").textContent = "輸入學號與姓名就能開始，試用時可以填任意內容。";
    }
    try { const r = await fetch("audio/manifest.json", { cache: "no-cache" }); if (r.ok) manifest = await r.json(); } catch (e) { /* 沒有清單也能播放 */ }
    $("#unitTabs").innerHTML = content.units.map((u) => `<button type="button" data-id="${esc(u.id)}" data-theme="${esc(u.theme)}"><b>${esc(u.label)}</b><span>${esc(u.title_zh)}</span><small>${esc(u.accent_zh)}</small></button>`).join("");
    $$("#unitTabs button").forEach((b) => b.addEventListener("click", () => { if (!unit || unit.id !== b.dataset.id) selectUnit(b.dataset.id); }));
    renderSync();
    const saved = store.get("student", null);
    if (saved && saved.id) login(saved); else show("login");
    App.flush();
  })();
})();
