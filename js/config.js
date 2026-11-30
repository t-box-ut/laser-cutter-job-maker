/* 設定（管理者が編集する項目） */
(function (root) {
  root.LCONFIG = {
    // T-BOX レーザーカッター用 Google Drive フォルダ
    DRIVE_FOLDER_URL: 'https://drive.google.com/drive/folders/1rtuG9cG6A_RaM0ZFt_7ReTkyjm2X61MC',
    // アップロード受付用 Google Apps Script のウェブアプリ URL（https://script.google.com/macros/s/…/exec）
    // README「T-BOX Drive へのアップロード」の手順で apps-script/Code.gs をデプロイし、その URL をここに貼ってください。
    DRIVE_UPLOAD_URL: 'https://script.google.com/macros/s/AKfycbzlHiacYBsUWXO1BavCCeaLuqoaarSoBiLlW8rRf0qeV4hKs50QQUEmSJ298rPFB-QmnA/exec',
    // アップロードできる最大サイズ（Apps Script の受信上限に余裕を持たせた値）
    DRIVE_MAX_MB: 35,
  };
})(typeof self !== 'undefined' ? self : this);
