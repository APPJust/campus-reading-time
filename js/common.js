/* 學生端與教師端共用：設定、儲存、上傳佇列、小工具 */
(function () {
  "use strict";

  const cfg = Object.assign({
    TRACKING_ENDPOINT: "", QUIZ_UNLOCK_THRESHOLD: 0.8, OFFLINE_TEACHER_PIN: "demo1234", LOG_INTERVAL_SECONDS: 120
  }, window.APP_CONFIG || {});
  const online = /^https:\/\//.test(cfg.TRACKING_ENDPOINT);

  // ---------- localStorage ----------
  const store = {
    get(key, fallback) {
      try {
        const raw = localStorage.getItem("erp." + key);
        return raw === null ? fallback : JSON.parse(raw);
      } catch (e) { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem("erp." + key, JSON.stringify(value)); return true; }
      catch (e) { console.warn("無法寫入瀏覽器儲存空間", e); return false; }
    },
    remove(key) { try { localStorage.removeItem("erp." + key); } catch (e) { /* 忽略 */ } }
  };

  // ---------- 小工具 ----------
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const uid = () => Date.now().toString(36) + "-" + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
  const mmss = (sec) => {
    const s = Math.max(0, Math.floor(sec || 0));
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  };
  const when = (iso) => {
    const d = new Date(iso);
    if (isNaN(d)) return "—";
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };

  // ---------- 時間區段（不重複聆聽） ----------
  function mergeSegments(list) {
    const sorted = list.filter((s) => s[1] > s[0]).map((s) => [s[0], s[1]]).sort((a, b) => a[0] - b[0]);
    const out = [];
    for (const s of sorted) {
      const last = out[out.length - 1];
      if (last && s[0] <= last[1] + 0.25) last[1] = Math.max(last[1], s[1]);
      else out.push(s);
    }
    return out;
  }
  const segmentSeconds = (list) => list.reduce((sum, s) => sum + (s[1] - s[0]), 0);

  // ---------- 資料寫入：本機鏡像 + 上傳佇列 ----------
  function upsert(list, idKey, record) {
    const i = list.findIndex((r) => r[idKey] === record[idKey]);
    if (i >= 0) list[i] = record; else list.push(record);
  }

  function saveLocal(kind, record) {
    const db = store.get("db", { learning_logs: [], quiz_results: [] });
    if (kind === "learning_log") upsert(db.learning_logs, "log_id", record);
    else upsert(db.quiz_results, "attempt_id", record);
    store.set("db", db);
  }

  const listeners = [];
  let flushing = false;

  function send(kind, record) {
    if (!online) { saveLocal(kind, record); return; }
    const queue = store.get("queue", []);
    const key = kind + ":" + (record.log_id || record.attempt_id);
    const item = { key, body: { kind, record } };
    const i = queue.findIndex((q) => q.key === key);
    if (i >= 0) queue[i] = item; else queue.push(item);
    store.set("queue", queue);
    listeners.forEach((fn) => fn(null, null));      // 讓畫面立刻顯示「等待上傳」
    flush();
  }

  /* 逐筆送出；失敗就留在佇列，下次開頁或恢復連線再送。
     後端以 log_id／attempt_id 去除重複，所以重送不會多出資料。 */
  async function flush() {
    if (!online || flushing) return;
    flushing = true;
    try {
      for (;;) {
        const item = store.get("queue", [])[0];
        if (!item) break;
        const text = JSON.stringify(item.body);
        const res = await fetch(cfg.TRACKING_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },   // 避免 Apps Script 不支援的 CORS 預檢
          body: text, keepalive: text.length < 60000
        });
        const reply = await res.json();
        if (!reply.ok && reply.error !== "INVALID_PAYLOAD") throw new Error(reply.error || "SERVER_ERROR");
        // 傳送期間同一筆可能又更新過，只移除已送出的那個版本
        const now = store.get("queue", []);
        const i = now.findIndex((q) => q.key === item.key);
        if (i >= 0 && JSON.stringify(now[i].body) === text) now.splice(i, 1);
        store.set("queue", now);
        listeners.forEach((fn) => fn(item.body, reply));
      }
    } catch (e) {
      console.warn("上傳暫時失敗，資料保留在佇列", e);
    } finally {
      flushing = false;
      listeners.forEach((fn) => fn(null, null));
    }
  }
  const pendingQuiz = () => store.get("queue", []).filter((q) => q.body.kind === "quiz_result").map((q) => q.body.record.attempt_id);
  if (online) {
    window.addEventListener("beforeunload", (e) => { if (pendingQuiz().length) e.preventDefault(); });   // 成績還沒送完，先提醒
    window.addEventListener("online", flush);
    setInterval(flush, 60000);
  }

  async function loadContent() {
    if (location.protocol === "file:") throw new Error("FILE_PROTOCOL");
    const res = await fetch("data/content.json", { cache: "no-cache" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  }
  function loadErrorHtml(err) {
    return err && err.message === "FILE_PROTOCOL"
      ? `<h2>請用網址開啟這個頁面</h2><p>瀏覽器不允許直接雙擊檔案時讀取題庫。部署到 GitHub Pages 後可以正常使用；要在自己的電腦預覽，請在專案資料夾執行：</p><pre>python preview.py</pre><p>再開啟 <b>http://127.0.0.1:8970/</b></p>`
      : `<h2>內容載入失敗</h2><p>請檢查網路連線後重新整理頁面。</p>`;
  }

  window.App = {
    cfg, online, store, esc, $, $$, uid, mmss, when, mergeSegments, segmentSeconds,
    send, flush, onSync: (fn) => listeners.push(fn), pending: () => store.get("queue", []).length, pendingQuiz,
    loadContent, loadErrorHtml
  };
})();
