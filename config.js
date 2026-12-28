// 部署前只需要改這個檔案。
window.APP_CONFIG = {
  // Google Apps Script 網頁應用程式網址（結尾是 /exec）。
  // 留空 = 離線展示模式：資料只存在這台電腦的瀏覽器，不會上傳。
  TRACKING_ENDPOINT: "https://script.google.com/macros/s/AKfycbxJB_EZzZMjodBhkopJsG96bWlkkhFz7dSBtCe2YCPuw8KRwgLPsp4gCon3ACLRXlrmXw/exec",

  // 任一版本有效聆聽達到這個比例，就解鎖該單元測驗。
  QUIZ_UNLOCK_THRESHOLD: 0.8,

  // 只用於離線展示模式的教師密碼。這個檔案任何人都看得到，
  // 正式密碼請設在 Apps Script 的「指令碼屬性」TEACHER_PIN，不要寫在這裡。
  OFFLINE_TEACHER_PIN: "demo1234",

  // 播放中每隔幾秒上傳一次聆聽紀錄（暫停、播完、切換版本、關閉頁面時也會上傳）。
  LOG_INTERVAL_SECONDS: 120
};
