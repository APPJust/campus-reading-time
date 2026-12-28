/* 15 位模擬學生。固定亂數種子，每次載入結果都相同；不會寫進真正的學生紀錄。 */
window.buildDemoData = function (content) {
  "use strict";
  let seed = 1151;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const names = ["林品妤", "陳冠宇", "張語彤", "黃柏翰", "吳宥蓁", "劉子齊", "蔡欣妍", "楊承恩", "許雅筑", "鄭宇翔", "謝佳穎", "郭家豪", "洪詩涵", "曾彥廷", "邱怡安"];
  const skill = [0.92, 0.55, 0.8, 0.42, 0.88, 0.63, 0.75, 0.35, 0.7, 0.58, 0.95, 0.48, 0.83, 0.66, 0.78];
  const hard = { 3: 0.25, 7: 0.3, 9: 0.2 };          // 這幾題刻意設得比較難，方便預覽錯題雷達
  const logs = [], results = [];
  const base = Date.now() - 6 * 864e5;

  names.forEach((name, i) => {
    const sid = "DEMO" + String(i + 1).padStart(3, "0");
    content.units.forEach((unit, ui) => {
      if (ui === 1 && i % 5 === 3) return;             // 有人還沒開始第二個單元
      let t = base + ui * 2.5 * 864e5 + int(0, 40) * 36e5;
      const supp = rnd() < 0.35;
      const picks = unit.versions.filter((_, k) => rnd() < [0.6, 0.6, 0.45][k]);
      if (!picks.length) picks.push(unit.versions[int(0, 2)]);
      const unfinished = i === 7 && ui === 0;
      let best = { pct: 0, id: picks[0].id };
      picks.forEach((v, k) => {
        const dur = int(255, 345);
        const pct = unfinished ? int(20, 60) : k === 0 ? int(82, 100) : int(25, 100);
        if (pct > best.pct) best = { pct, id: v.id };
        const s = supp && k === 0;
        logs.push({ log_id: `demo-${i}-${ui}-${k}`, student_id: sid, student_name: name, unit: unit.id, version: v.id,
          effective_seconds: Math.round(dur * pct / 100), completion_pct: pct, play_count: int(1, 6), rewind_count: int(0, 9),
          supplement_opened: s, supplement_seconds: s ? int(25, 260) : 0, timestamp: new Date(t).toISOString() });
        t += int(8, 50) * 6e4;
      });
      if (unfinished) return;
      const tries = 1 + (rnd() < 0.55 ? 1 : 0) + (rnd() < 0.25 ? 1 : 0);
      for (let n = 1; n <= tries; n++) {
        const answers = unit.quiz.map((q, k) => {
          const p = Math.min(0.98, skill[i] - (hard[k + 1] || 0) + (n - 1) * 0.22);
          const ok = rnd() < p;
          return { q: k + 1, id: q.id, choice: ok ? q.answer : (q.answer + int(1, 3)) % 4, correct: ok };
        });
        const right = answers.filter((a) => a.correct).length;
        results.push({ attempt_id: `demo-${i}-${ui}-a${n}`, student_id: sid, student_name: name, unit: unit.id, attempt_number: n,
          attempt_type: n === 1 ? "official_first" : "practice_retry", version: best.id, completion_pct: best.pct,
          supplement_before: supp, score: right * 10, correct_count: right, quiz_answers: answers, timestamp: new Date(t).toISOString() });
        t += int(10, 900) * 6e4;
      }
    });
  });
  return { learning_logs: logs, quiz_results: results };
};
