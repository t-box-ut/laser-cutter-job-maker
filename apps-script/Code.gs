/**
 * T-BOX レーザーカッター用 EMF アップロード受付（Google Apps Script ウェブアプリ）
 *
 * レーザーカッター加工データ作成アプリの「T-BOX Drive にアップロード」から送られた .emf を、
 * 下の FOLDER_ID の Google Drive フォルダに保存する。
 *
 * デプロイ手順は README.md「T-BOX Drive へのアップロード」を参照。
 *   - 実行するユーザー: 自分（フォルダの編集権限を持つアカウント）
 *   - アクセスできるユーザー: 全員
 */
const FOLDER_ID = '1rtuG9cG6A_RaM0ZFt_7ReTkyjm2X61MC';
const MAX_BYTES = 35 * 1024 * 1024;

function doPost(e) {
  try {
    const p = JSON.parse(e.postData.contents);
    if (!p || p.app !== 'uls-estimator' || !p.data) throw new Error('bad request');

    const bytes = Utilities.base64Decode(p.data);
    if (bytes.length > MAX_BYTES) throw new Error('file too large');
    // ULS ジョブ（EMF）であることを確認: 先頭レコード種別 1、40 バイト目に " EMF"
    const sig = String.fromCharCode(bytes[40], bytes[41], bytes[42], bytes[43]);
    if (bytes.length < 108 || bytes[0] !== 1 || sig !== ' EMF') throw new Error('not an EMF file');

    let name = String(p.name || 'job.emf').replace(/[\\/:*?"<>|\r\n\t]/g, '_').slice(0, 150);
    if (!/\.emf$/i.test(name)) name += '.emf';

    const blob = Utilities.newBlob(bytes, 'application/octet-stream', name);
    const file = DriveApp.getFolderById(FOLDER_ID).createFile(blob);
    if (p.note) file.setDescription(String(p.note).slice(0, 500));
    return json({ ok: true, name: file.getName(), url: file.getUrl() });
  } catch (err) {
    return json({ ok: false, error: String((err && err.message) || err) });
  }
}

// ブラウザで URL を開いたときの動作確認用
function doGet() {
  return json({ ok: true, service: 'T-BOX laser cutter EMF upload' });
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
