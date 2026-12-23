/* 表示言語（日本語 / English）
 * t('key', {n: 3}) で現在の言語の文字列を返す。{name} は vars で置換。
 * HTML は data-i18n（本文）/ data-i18n-title / data-i18n-placeholder / data-i18n-aria で指定。
 */
(function (root) {
  'use strict';
  const STORE = 'uls-estimator-lang';

  const D = {
    // ---- 全体 ----
    'app.title': ['レーザーカッター加工データ作成', 'Laser Cutter Job Maker'],
    'lang.ja': ['日本語', '日本語'],
    'lang.en': ['English', 'English'],
    'machine.aria': ['機種', 'Machine'],
    'theme.aria': ['表示', 'Appearance'],
    'theme.auto': ['自動（OS の設定に合わせる）', 'Auto (follow system)'],
    'theme.light': ['ライト', 'Light'],
    'theme.dark': ['ダーク', 'Dark'],
    'machine.VLS6.60': ['KODAMA（VLS6.75）', 'KODAMA (VLS6.75)'],
    'machine.VLS2.30': ['UROCO（VLS2.30）', 'UROCO (VLS2.30)'],

    // ---- 1. ファイル ----
    'about.tip': ['バージョン情報・開発者', 'Version and developer'],
    'about.h': ['このアプリについて', 'About this app'],
    'about.version': ['バージョン', 'Version'],
    'about.developer': ['開発', 'Developer'],
    'about.libs': ['使用しているライブラリ', 'Libraries'],
    'about.libAi': ['AI / PDF の読み込み', 'Reading AI / PDF'],
    'about.lib3dm': ['3DM の読み込み', 'Reading 3DM'],
    'about.libDwg': ['DWG の読み込み', 'Reading DWG'],
    'stock.h': ['素材設定', 'Material size'],
    'stock.btn': ['設定', 'Set'],
    'stock.label': ['素材', 'Material'],
    'stock.none': ['未設定', 'Not set'],
    'stock.w': ['幅 X (mm)', 'Width X (mm)'],
    'stock.hh': ['奥行き Y (mm)', 'Depth Y (mm)'],
    'stock.clear': ['クリア', 'Clear'],
    'stock.outside': ['素材の外にある図形 {n} 個は、見積もり・書き出しに含めません（プレビューでは薄い点線）。', '{n} shape(s) outside the material are left out of the estimate and export (thin dashed lines in the preview).'],
    'stock.partial': ['素材からはみ出している図形が {n} 個あります（見積もり・書き出しには含めます）。', '{n} shape(s) extend beyond the material edge (they are still included).'],
    'stock.big': ['{m} の加工エリア（{fw} × {fh} mm）より大きい', 'Larger than the {m} work area ({fw} × {fh} mm)'],
    'nest.h': ['ネスティング', 'Nesting'],
    'nest.run': ['ネスティング実行', 'Run nesting'],
    'nest.toolTip': ['ネスティング（選択したシェイプを素材の中に並べる）', 'Nesting (arrange the selected shapes inside the material)'],
    'nest.tip': ['選択したシェイプを素材の中に並べる（グループは分解しない。Ctrl+Z で元に戻す）', 'Arrange the selected shapes inside the material (groups stay together; Ctrl+Z to undo)'],
    'nest.rot': ['回転を許可', 'Allow rotation'],
    'nest.rotTip': ['90° ごとに回転して入れることを許可する', 'Allow rotating parts in 90° steps'],
    'nest.gap': ['間隔', 'Spacing'],
    'nest.gapTip': ['図形どうし・素材のふちとの間隔 (mm)', 'Spacing between parts and from the material edge (mm)'],
    'nest.needStock': ['先に素材設定で素材の大きさを設定してください', 'Set the material size first'],
    'nest.needSel': ['ネスティングするシェイプを選択してください（Ctrl+A ですべて選択）', 'Select the shapes to nest (Ctrl+A selects all)'],
    'nest.working': ['ネスティング中… {k} / {n}', 'Nesting… {k} / {n}'],
    'nest.done': ['ネスティングしました（{n} 個）', 'Nested {n} shapes'],
    'nest.failed': ['。{f} 個は素材に入らなかったので元の位置のままです', '; {f} did not fit and stayed in place'],
    'nest.error': ['ネスティングできませんでした: {msg}', 'Nesting failed: {msg}'],
    'help.tip': ['操作方法（別タブで開く）', 'How to use (opens in a new tab)'],
    'pane.collapse': ['パネルを閉じる（キャンバスを広く）', 'Collapse panel (wider canvas)'],
    'pane.expand': ['パネルを開く', 'Expand panel'],
    'pane.file': ['ファイル', 'File'],
    'pane.job': ['加工設定', 'Job'],
    'proj.saveTip': ['作業を保存（.tblc）— 図形・移動・カラーテーブル・素材などをまとめて保存（Ctrl+S）', 'Save work (.tblc) — shapes, edits, color table, material and more (Ctrl+S)'],
    'proj.type': ['レーザーカッター作業ファイル', 'Laser cutter work file'],
    'proj.tag': ['作業ファイル', 'Work file'],
    'proj.source': ['元のファイル: {name}', 'Original file: {name}'],
    'proj.saved': ['作業を保存しました: {name}', 'Work saved: {name}'],
    'proj.opened': ['作業ファイルを開きました: {name}', 'Work file opened: {name}'],
    'proj.bad': ['作業ファイル（.tblc）として読み込めませんでした。', 'Could not read this as a work file (.tblc).'],
    'proj.needFile': ['保存する図形がありません（先にファイルを開いてください）', 'Nothing to save (open a file first)'],
    'imp.noProject': ['作業ファイル（.tblc）はインポートできません。「開く」で開いてください。', 'Work files (.tblc) cannot be imported; use Open.'],
    'imp.tip': ['インポート — いまのシェイプはそのままで、別のファイル（AI / DXF / DWG / 3DM / JPG / PNG）のシェイプを追加（複数選択可。Shift を押しながらドロップでも可）', 'Import — add shapes from another file (AI / DXF / DWG / 3DM / JPG / PNG) to the current ones (multiple files OK; or Shift + drop)'],
    'imp.loading': ['インポート中: {name}', 'Importing: {name}'],
    'imp.done': ['{name} から {n} 個のシェイプを追加しました（選択中。ガムボールで動かせます。Ctrl+Z で取り消し）', 'Added {n} shapes from {name} (selected; move them with the gumball; Ctrl+Z to undo)'],
    'imp.empty': ['{name} には読み込めるシェイプがありませんでした', 'No shapes found in {name}'],
    'imp.item': ['インポート: {name}', 'Imported: {name}'],
    'file.openTip': ['ファイルを開く（AI / DXF / DWG / 3DM、画像 JPG / PNG、作業ファイル .tblc）', 'Open a file (AI / DXF / DWG / 3DM, a JPG / PNG image, or a .tblc work file)'],
    'file.colorsTip': ['ファイル内の色を ULS の 8 色のどれとして加工するかを選べます', 'Choose which of the 8 ULS colors each color in the file is processed as'],
    'status.ready': ['レディ', 'Ready'],
    'status.loading': ['{name} を読み込み中…', 'Loading {name}…'],
    'status.loaded': ['{name} を読み込みました', 'Loaded {name}'],
    'status.failed': ['{name} を読み込めませんでした', 'Could not read {name}'],
    'file.loadingDwg': ['DWG ファイルを読み込み中…（初回は変換ライブラリ（約 11 MB）の読み込みに少し時間がかかります）', 'Loading DWG file… (the first time, the converter library (~11 MB) takes a moment to load)'],
    'file.dxfUnits': ['DXF / DWG の単位', 'DXF / DWG units'],
    'file.unitsAuto': ['自動（ファイルの設定）', 'Auto (from file)'],
    'file.artboard': ['アートボード', 'Artboard'],
    'file.loading': ['読み込み中…', 'Loading…'],
    'file.loading3dm': ['Rhino ファイルを読み込み中…（初回は rhino3dm.js の読み込みに数秒かかります）', 'Loading Rhino file… (the first time takes a few seconds to load rhino3dm.js)'],
    'file.failed': ['読み込めませんでした: {msg}', 'Could not read the file: {msg}'],
    'file.info': ['単位: {units} ／ ベクター {nv} 本・ラスター {nr} 個', 'Units: {units} / {nv} vector paths, {nr} raster objects'],
    'file.range': [' ／ 範囲 {w} × {h} mm', ' / Size {w} × {h} mm'],
    'file.colorsHead': ['ファイル内の色 → ULS の色', 'Colors in file → ULS colors'],
    'file.vec': ['ベクター {n}', 'vector {n}'],
    'file.ras': ['ラスター {n}', 'raster {n}'],
    'file.assignAria': ['{hex} の割り当て', 'Assignment for {hex}'],
    'file.nonstd': ['非標準色', 'Non-standard'],
    'file.nonstdTip': ['ULS の 8 色と RGB が一致しません。UCP では意図した色として扱われない可能性があります', 'RGB does not match any of the 8 ULS colors; UCP may not treat it as intended'],
    'err.binaryDxf': ['バイナリ DXF には対応していません。ASCII DXF で保存してください。', 'Binary DXF is not supported. Please save as ASCII DXF.'],
    'err.ext': ['.ai / .dxf / .dwg / .3dm / .jpg / .png ファイルを選んでください。', 'Please choose an .ai / .dxf / .dwg / .3dm / .jpg / .png file.'],
    'auto.tag': ['未保存（自動保存から復元）', 'Unsaved (restored from autosave)'],
    'auto.restored': ['前回の作業を元に戻しました（{time} の状態）: {name}', 'Restored your previous work (as of {time}): {name}'],
    'img.decode': ['画像を読み込めませんでした（壊れているか、対応していない形式です）。', 'Could not read the image (broken or unsupported format).'],
    'img.noDpi': ['画像に解像度が書かれていないため、{dpi} dpi として大きさを決めました（左の「画像」で変えられます）。', 'The image has no resolution, so its size assumes {dpi} dpi (change it under “Images” on the left).'],
    'img.fit': ['画像が加工エリアより大きいため、{w} × {h} mm に縮めました（左の「画像」で変えられます）。', 'The image was larger than the work area, so it was scaled to {w} × {h} mm (change it under “Images” on the left).'],
    'img.white': ['画像がすべて白のため、彫る部分がありません。', 'The image is all white, so there is nothing to engrave.'],
    'img.head': ['画像', 'Images'],
    'img.tip': ['JPG / PNG の画像はグレースケールにして、黒いほど濃く彫ります（白は彫りません）。幅か高さを入れると縦横比を保って大きさが変わります。', 'JPG / PNG images are engraved in grayscale: darker means more dots, white is not engraved. Enter a width or height to resize (aspect ratio kept).'],
    'img.unnamed': ['画像', 'Image'],
    'img.w': ['画像の幅 (mm)', 'Image width (mm)'],
    'img.h': ['画像の高さ (mm)', 'Image height (mm)'],
    'img.px': ['{w} × {h} px ・ {dpi} dpi 相当', '{w} × {h} px · {dpi} dpi'],

    // ---- 2. 材料 ----
    'mat.openSheet': ['スプレッドシートを開く', 'Open spreadsheet'],
    'mat.reload': ['スプレッドシートを再読込', 'Reload spreadsheet'],
    'mat.loading': ['スプレッドシートを読み込み中…', 'Loading spreadsheet…'],
    'mat.loadFail': ['材料データを読み込めませんでした: {msg}', 'Could not load material data: {msg}'],
    'mat.live': ['スプレッドシートから最新の値を読み込みました（{when}・{n} 件）', 'Loaded the latest values from the spreadsheet ({when}, {n} entries)'],
    'mat.offline': ['スプレッドシートに接続できないため、{src}データ（{when}）を使っています。', 'Cannot reach the spreadsheet; using {src} data ({when}).'],
    'mat.srcCache': ['前回取得した', 'previously downloaded'],
    'mat.srcSnap': ['アプリに同梱の', 'bundled'],
    'mat.none': ['（データなし）', '(no data)'],
    'mat.cut': ['切断', 'Cut'],
    'mat.score': ['ケガキ', 'Score'],
    'mat.noDataFor': ['{m} のデータなし', 'No data for {m}'],
    'mat.manual': ['手動入力', 'Manual'],
    'mat.edited': ['変更あり', 'Edited'],
    'mat.revert': ['戻す', 'Revert'],
    'mat.editedTip': ['スプレッドシートの値から手動で変更しています', 'Changed by hand from the spreadsheet values'],
    'mat.revertTip': ['スプレッドシートの値に戻す', 'Restore the spreadsheet values'],
    'mat.note': ['備考: {s}', 'Note: {s}'],
    'mat.updated': ['最終更新: {s}', 'Last updated: {s}'],

    // ---- 3. カラーテーブル ----
    'pens.h': ['カラーテーブル', 'Color table'],
    'pens.color': ['色', 'Color'],
    'pens.mat': ['材料設定', 'Material'],
    'pens.order': ['加工順', 'Order'],
    'pens.dragTip': ['ドラッグ（または ↑↓ キー）で加工順を変更。上の色から順に加工します（UCP のカラーテーブルの順番と同じ）', 'Drag (or use the ↑↓ keys) to change the processing order. Colors are processed from the top (same as the UCP color table order)'],
    'pens.orderAria': ['{n} 番目: {name}（↑↓ で並べ替え）', 'Position {n}: {name} (↑↓ to reorder)'],
    'pens.mode': ['モード', 'Mode'],
    'pens.passes': ['回数', 'Passes'],
    'pens.passesTip': ['同じ色を何回加工するか', 'How many times to process this color'],
    'pens.speedTip': ['ベクター / ラスター時の速度', 'Speed for vector / raster'],
    'pens.hint': ['UCP の Manual Control と同じ考え方です。行の左端をドラッグすると加工順を変えられます（上の色から加工）。各色のプルダウンで材料を選ぶとスプレッドシートの Power・Speed・PPI が入り、そのあと手動でも変えられます。Rast/Vect：線幅 0.001 inch（0.0254 mm）以下の線はベクター（カット）、それ以外の線や塗りはラスター（彫刻）。Power と PPI は加工時間には影響しません（パルスは移動量に同期）。',
      'Same idea as UCP Manual Control. Drag the left edge of a row to change the processing order (top color first). Picking a material fills in Power, Speed and PPI from the spreadsheet; you can still edit them afterwards. Rast/Vect: lines 0.001 inch (0.0254 mm) wide or thinner are vectors (cut); other lines and fills are raster (engrave). Power and PPI do not affect the time (pulses are synchronized with motion).'],

    // ---- 4. ジョブ設定 ----
    'job.tip': ['ジョブ設定（Image Density・Vector Performance・Vector Optimization）', 'Job settings (Image Density, Vector Performance, Vector Optimization)'],
    'btn.close': ['閉じる', 'Close'],
    'job.h': ['ジョブ設定', 'Job settings'],
    'job.density': ['Image Density（ラスター密度）', 'Image Density (raster)'],
    'job.densityDefault': ['5（500 LPI）既定', '5 (500 LPI) default'],
    'job.vpQ': ['Quality（品質）', 'Quality'],
    'job.vpS': ['Standard（標準）', 'Standard'],
    'job.vpT': ['Throughput（速度）', 'Throughput'],
    'job.vopt': ['Vector Optimization（パス順の最適化）', 'Vector Optimization (path order)'],
    'job.moves': ['移動経路', 'Travel moves'],

    // ---- 詳細設定 ----

    // ---- 設定の保存 ----
    'save.resetPens': ['カラーテーブルを初期化', 'Reset color table'],
    'save.resetConfirm': ['{m} のカラーテーブルを初期値に戻しますか？', 'Reset the {m} color table to defaults?'],

    // ---- 結果 ----
    'res.label': ['見積加工時間', 'Estimated time'],
    'res.breakdown': ['内訳', 'Breakdown'],
    'res.needFile': ['ファイルを読み込んでください', 'Please load a file'],
    'res.cannot': ['見積もりできません', 'Cannot estimate'],
    'res.factorApplied': ['（補正係数 ×{f} 適用）', ' (correction ×{f} applied)'],
    'res.raster': ['ラスター', 'Raster'],
    'res.vector': ['ベクター', 'Vector'],
    'res.cut': ['ベクター加工', 'Vector cutting'],
    'res.moveOther': ['移動・その他', 'Travel & other'],
    'res.thColor': ['色', 'Color'],
    'res.thProc': ['処理', 'Process'],
    'res.thSpeed': ['速度', 'Speed'],
    'res.thAmount': ['加工量', 'Amount'],
    'res.thTime': ['時間', 'Time'],
    'res.lines': ['{n} 行', '{n} lines'],
    'res.shared': ['（同速度の色と同時）', ' (shared with same-speed colors)'],
    'res.paths': ['{len}・{n} 本', '{len}, {n} path(s)'],
    'res.move': ['移動', 'Travel'],
    'res.moveDesc': ['ペンアップ移動・原点復帰', 'Pen-up moves & return home'],
    'res.other': ['その他', 'Other'],
    'res.otherDesc': ['開始・終了', 'Start / finish'],
    'res.total': ['合計', 'Total'],
    'time.h': [' 時間 ', ' h '],
    'time.m': [' 分 ', ' min '],
    'time.s': [' 秒', ' s'],
    'warn.white': ['白い塗り・太線 {n} 個は彫刻しないので外しました（下にある図形を白で抜くことはできません。抜きたい時は Illustrator のパスファインダーで型抜きしてください）。', '{n} white fills/thick lines were left out because white is not engraved (white does not knock out shapes below it; subtract the shapes with Pathfinder in Illustrator instead).'],
    'warn.thick': ['線幅が 0.001 inch（0.0254 mm）より太い線が {n} 個あり、ラスター（彫刻）扱いになっています。カットしたい線は線幅を 0.001 pt 等にしてください。',
      '{n} line(s) wider than 0.001 inch (0.0254 mm) are treated as raster (engraving). Set cut lines to e.g. 0.001 pt.'],
    'warn.noVisible': ['表示中のレイヤーに図形がありません（レイヤーの ON/OFF を確認してください）。', 'No shapes on the visible layers (check the layer ON/OFF switches).'],
    'warn.outside': ['図形が {m} の加工エリア（{w} × {h} mm）からはみ出しています。', 'The design extends beyond the {m} work area ({w} × {h} mm).'],

    // ---- 書き出し ----
    'exp.local': ['PC に保存', 'Save to PC'],
    'exp.localTip': ['この設定（Power・Speed・PPI）で UCP にインポートできるジョブファイル（.emf）を保存します', 'Save a job file (.emf) with these settings (Power, Speed, PPI) that UCP can import'],
    'exp.drive': ['T-BOX Drive にアップロード', 'Upload to T-BOX Drive'],
    'exp.driveTip': ['T-BOX レーザーカッター用 Google Drive フォルダに .emf をアップロードします', 'Upload the .emf to the T-BOX laser cutter Google Drive folder'],
    'exp.nameLabel': ['名前（任意・アップロードするファイル名に付きます）', 'Your name (optional, added to the uploaded file name)'],
    'exp.namePh': ['例: hirano', 'e.g. hirano'],
    'exp.heading': ['UCP 用 EMF の書き出し', 'Export EMF for UCP'],
    'exp.needFile': ['先にファイルを読み込んでください', 'Please load a file first'],
    'exp.outside': ['図形が {m} の加工エリアからはみ出しています。このまま書き出しますか？', 'The design extends beyond the {m} work area. Export anyway?'],
    'exp.density': ['ラスターは Image Density 5（500 LPI）で書き出しました。', 'Raster was exported at Image Density 5 (500 LPI).'],
    'exp.working': ['書き出し中…', 'Exporting…'],
    'exp.images': ['配置画像 {n} 点は書き出していません（画像は Illustrator から直接印刷してください）。', '{n} placed images were not exported (print images directly from Illustrator).'],
    'exp.nothing': ['書き出す図形がありません（すべて Skip など）', 'Nothing to export (e.g. all colors are Skip)'],
    'exp.saved': ['{name}（{kb} KB）を保存しました。', 'Saved {name} ({kb} KB).'],
    'exp.failed': ['書き出しに失敗しました: {msg}', 'Export failed: {msg}'],
    'exp.uploading': ['T-BOX Drive にアップロード中…（{kb} KB）', 'Uploading to T-BOX Drive… ({kb} KB)'],
    'exp.uploaded': ['T-BOX Drive にアップロードしました: {name}', 'Uploaded to T-BOX Drive: {name}'],
    'exp.uploadFail': ['アップロードに失敗しました: {msg}', 'Upload failed: {msg}'],
    'exp.uploadUnknown': ['送信しましたが、結果を確認できませんでした。Drive のフォルダで確認してください。', 'Sent, but the result could not be confirmed. Please check the Drive folder.'],
    'exp.notConfigured': ['アップロード先がまだ設定されていません（管理者: README の「T-BOX Drive へのアップロード」の手順で設定してください）。', 'The upload destination is not configured yet (admin: see "Upload to T-BOX Drive" in the README).'],
    'exp.tooLarge': ['ファイルが大きすぎます（{mb} MB）。PC に保存して手動でアップロードしてください。', 'The file is too large ({mb} MB). Save it to your PC and upload it manually.'],
    'exp.viewFile': ['Drive で開く', 'Open in Drive'],
    'exp.openFolder': ['T-BOX Drive のフォルダを開く', 'Open the T-BOX Drive folder'],
    'exp.uploadNet': ['送信の結果を受け取れませんでした（{msg}）。ファイルは届いていることがあるので、まず Drive のフォルダを確認し、無ければもう一度お試しください。何度も続く時は、広告・トラッキング防止の拡張機能を止めるか、別のブラウザ・ネットワークで試すか、「PC に保存」をお使いください。', 'Could not receive the upload result ({msg}). The file may have arrived anyway: check the Drive folder first, and try again only if it is not there. If this keeps happening, turn off ad/tracking blockers, try another browser or network, or use “Save to PC”.'],

    // ---- プレビュー・レイヤー ----
    'prev.h': ['プレビュー', 'Preview'],
    'nav.hint': ['クリック・左ドラッグ: 選択 ／ Delete: 削除 ／ Ctrl+Z: 元に戻す ／ 右ドラッグ: 移動 ／ ホイール: ズーム ／ Ctrl+Shift+E: 全体表示', 'Click, left-drag: select / Delete: delete / Ctrl+Z: undo / Right-drag: pan / Wheel: zoom / Ctrl+Shift+E: zoom extents'],
    'nav.zoomWin': ['ウィンドウズーム（Rhino の Zoom Window）: 左ドラッグで囲んだ範囲を拡大', 'Zoom Window (as in Rhino): left-drag a rectangle to zoom into it'],
    'nav.zoomWinGo': ['ズームする範囲を左ドラッグで囲んでください（Esc で取り消し）', 'Left-drag a rectangle to zoom into (Esc to cancel)'],
    'prev.fitParts': ['全体表示（Zoom Extents: 図形を画面いっぱいに。Ctrl+Shift+E）', 'Zoom Extents: fit the design (Ctrl+Shift+E)'],
    'prev.fitBed': ['加工エリア全体を表示', 'Show the whole work area'],
    'prev.bbox': ['図形 {w} × {h} mm ／ 加工エリア {fw} × {fh} mm（グリッド 50 mm）', 'Design {w} × {h} mm / Work area {fw} × {fh} mm (50 mm grid)'],
    'prev.field': ['加工エリア {fw} × {fh} mm', 'Work area {fw} × {fh} mm'],
    'layer.h': ['レイヤー', 'Layers'],
    'layer.hint': ['OFF にしたレイヤーの図形は、見積もり・プレビュー・EMF 書き出しのすべてから除外されます。', 'Shapes on layers that are OFF are excluded from the estimate, the preview and the EMF export.'],
    'layer.summary': ['{on} / {n} レイヤー表示中', '{on} / {n} layers shown'],
    'layer.hidden': ['非表示', 'Hidden'],
    'shape.hint': ['シェイプの操作（プレビュー）: クリックで選択（Shift で追加、Ctrl で外す）、左ドラッグで範囲選択（左→右: 枠に全部入るもの、右→左: 枠にかかるもの）。選ぶと出るガムボールの赤・緑の矢印で X・Y 方向に、中央の四角で自由に移動、青い円弧で回転（90° の近くで吸い付き、Shift で 90° ごと）。矢印・円弧をクリックすると数値で入力できます。動くのは選択したシェイプだけです（重なっている図形や中の穴も一緒に動かす時は、まとめて選択してください）。Delete で削除、Ctrl+Z で元に戻す（移動・回転・削除・インポート）、Ctrl+A ですべて選択、Esc で選択解除、矢印キーで 1 mm（Ctrl で 10 mm）移動。',
      'Shape editing (preview): click to select (Shift adds, Ctrl removes), left-drag to box-select (left→right: fully inside, right→left: touching). Use the gumball\'s red/green arrows to move along X/Y, the center square to move freely, and the blue arc to rotate (snaps near 90°; Shift for 90° steps). Click an arrow or the arc to type a value. Only the selected shapes move (select holes or overlapping shapes too if they should move together). Delete removes, Ctrl+Z undoes, Ctrl+A selects all, Esc clears, arrow keys move 1 mm (Ctrl: 10 mm).'],
    'shape.selected': ['{n} 個を選択中', '{n} selected'],
    'shape.selectedG': ['{n} 個を選択中（グループ {g}）', '{n} selected ({g} group(s))'],
    'shape.deleted': ['{n} 個を削除', '{n} deleted'],
    'place.moved': ['{n} 個を移動', '{n} moved'],
    'gb.move': ['移動', 'move'],
    'gb.rotate': ['回転', 'rotate'],
    'gb.rotTip': ['反時計回りが正（時計回りはマイナス）', 'Counterclockwise is positive (clockwise is negative)'],
    'gb.yTip': ['下向きが正（定規と同じ。上はマイナス）', 'Down is positive (as on the ruler; up is negative)'],
    'gb.rotStatus': ['回転: {deg}°（90° の近くで吸い付き、Shift で 90° ごと）', 'Rotate: {deg}° (snaps near multiples of 90°; Shift for 90° steps)'],
    'gb.status': ['移動: X {dx} mm, Y {dy} mm', 'Move: X {dx} mm, Y {dy} mm'],
    'prev.lgSel': ['選択中', 'Selected'],
    'layer.empty': ['ファイルを読み込むとレイヤーが表示されます。', 'Layers appear here after you load a file.'],
    'layer.hide': ['クリックで OFF（見積もり・書き出しから除外）', 'Click to turn OFF (exclude from estimate and export)'],
    'layer.show': ['クリックで ON', 'Click to turn ON'],
    'layer.hiddenTip': ['元のファイルでは非表示のレイヤー', 'This layer is hidden in the original file'],
    'layer.none': ['(レイヤーなし)', '(no layer)'],

    // ---- パーサの警告・エラー ----
    'units.mmAssumed': ['mm（単位指定なし→mm とみなす）', 'mm (no units in file → assumed mm)'],
    'units.mmUnknown': ['mm（単位不明→mm とみなす）', 'mm (unknown units → assumed mm)'],
    'units.pt': ['pt（アートボード基準）', 'pt (artboard)'],
    'ai.notAi': ['Illustrator ファイルとして読み込めませんでした。Illustrator で「PDF 互換ファイルを作成」にチェックを入れて保存し直してください。', 'Could not read this as an Illustrator file. Re-save it in Illustrator with "Create PDF Compatible File" checked.'],
    'ai.noPdfjs': ['pdf.js が読み込まれていません（インターネット接続を確認してください）。', 'pdf.js is not loaded (check your internet connection).'],
    'ai.text': ['文字（テキスト）が {n} 箇所あります。見積もりに含まれないので、アウトライン化してから読み込んでください。', 'There are {n} text objects. They are not included; outline the text before loading.'],
    'ai.shading': ['グラデーション（シェーディング）{n} 箇所は見積もりに含まれません。', '{n} gradients (shadings) are not included in the estimate.'],
    'ai.pattern': ['パターン／グラデーション塗り {n} 箇所は黒のラスターとして扱いました。', '{n} pattern/gradient fills were treated as black raster.'],
    'ai.image': ['配置画像 {n} 点を黒のラスター（画像の範囲全体）として扱いました。', '{n} placed images were treated as black raster (whole image area).'],
    'ai.noGroups': ['Illustrator のグループを読み取れなかったため、図形はグループなしで読み込みました（文字・効果・アピアランスなどがあると対応付けできないことがあります）。', 'Could not read the Illustrator groups, so shapes were loaded ungrouped (text, effects or appearances can prevent matching).'],
    'ai.legacy': ['旧形式（PostScript ベース）の AI として簡易的に読み込みました。結果がおかしい場合は PDF 互換で保存し直してください。', 'Read as a legacy (PostScript-based) AI file in a simplified way. If the result looks wrong, re-save with PDF compatibility.'],
    'dxf.noEntities': ['ENTITIES セクションが見つかりません。', 'ENTITIES section not found.'],
    'dxf.noBlock': ['ブロック定義なし: {name}', 'Missing block definition: {name}'],
    'dxf.deepBlock': ['ブロックの入れ子が深すぎます', 'Blocks are nested too deeply'],
    'dxf.skipped': ['{what} ×{n} は読み込みませんでした（アウトライン化・分解してください）', '{what} ×{n} not imported (outline / explode them)'],
    'dxf.text': ['文字（{t}）', 'Text ({t})'],
    'dxf.dim': ['寸法・引出線（{t}）', 'Dimensions/leaders ({t})'],
    'dxf.image': ['画像（IMAGE）', 'Images (IMAGE)'],
    'dxf.mesh': ['3D メッシュ（POLYLINE）', '3D mesh (POLYLINE)'],
    'r3.noLib': ['rhino3dm.js を読み込めません（インターネット接続を確認してください）', 'Cannot load rhino3dm.js (check your internet connection)'],
    'r3.bad': ['3dm ファイルを読み込めませんでした（壊れているか、未対応のバージョンです）', 'Could not read the 3dm file (corrupted or unsupported version)'],
    'r3.noIdef': ['ブロック定義が見つかりません', 'Block definition not found'],
    'r3.noCurves': ['読み込める曲線がありませんでした（3dm ではカットする線を「曲線」で用意してください）。', 'No curves found (in 3dm files, prepare the cut lines as curves).'],
    'r3.solid': ['3D の形状（ポリサーフェス・押し出し・メッシュなど）{n} 個は読み込みませんでした。加工する線は Make2D・DupBorder などで曲線にしてください。', '{n} 3D objects (polysurfaces, extrusions, meshes, …) were not imported. Turn the lines to cut into curves with Make2D, DupBorder, etc.'],
    'r3.text': ['文字・寸法 {n} 個は読み込みませんでした（文字を加工する場合は曲線化してください）。', '{n} text/dimension objects were not imported (convert text to curves to cut it).'],
    'r3.hatch': ['ハッチ {n} 個は形を読み取れず、読み込みませんでした。Rhino で Explode するか、Solid のハッチにしてください。', '{n} hatches could not be read and were not imported. Explode them in Rhino or use Solid hatches.'],
    'r3.hatchLines': ['線の模様のハッチ {n} 個は、模様の線をベクター（カット線と同じ扱い）として読み込みました。彫刻する時は出力を弱くするか、モードを Rast にしてください。面を塗りつぶす時は Solid のハッチにしてください。', '{n} line-pattern hatches were imported as vector lines (treated like cut lines). To engrave them, lower the power or set the mode to Rast. Use Solid hatches to fill an area.'],
    'r3.hatchDense': ['ハッチ {n} 個は模様が細かすぎるため読み込みませんでした。Rhino でパターンの尺度を大きくするか、Solid のハッチにしてください。', '{n} hatches were too dense to import. Increase the pattern scale in Rhino or use Solid hatches.'],
    'r3.other': ['{t} ×{n} は読み込みませんでした。', '{t} ×{n} not imported.'],
    'r3.nonPlanar': ['XY 平面上にない曲線があります。上から見た形（Z を無視）で読み込みました。', 'Some curves are not on the XY plane; they were read as seen from the top (Z ignored).'],
    'emf.tooWide': ['ラスター範囲が広すぎます', 'Raster area is too wide'],
    'dwg.noLib': ['DWG 変換ライブラリを読み込めません（インターネット接続を確認してください）', 'Cannot load the DWG converter (check your internet connection)'],
    'dwg.fail': ['DWG ファイルを変換できませんでした（エラーコード {code}）。壊れているか、未対応の形式の可能性があります。DXF で保存し直して読み込んでください。', 'Could not convert the DWG file (error code {code}). It may be corrupted or an unsupported version. Please save it as DXF and load that instead.'],
    'dwg.partial': ['DWG の一部を正しく読み取れなかった可能性があります（コード {code}）。結果がおかしい場合は DXF で保存し直してください。', 'Parts of the DWG may not have been read correctly (code {code}). If the result looks wrong, save it as DXF instead.'],
    'mat.e.empty': ['データが空です', 'No data'],
    'mat.e.cols': ['Kodama / Uroco の列が見つかりません', 'Kodama / Uroco columns not found'],
    'mat.e.share': ['共有設定によりCSVを取得できません', 'CSV not available due to sharing settings'],
    'mat.e.timeout': ['タイムアウト', 'Timed out'],
    'mat.e.fetch': ['取得エラー', 'Fetch error'],
    'mat.e.connect': ['スプレッドシートに接続できません', 'Cannot connect to the spreadsheet'],
    'mat.e.none': ['材料データがありません', 'No material data'],
  };

  function detect() {
    try { const s = localStorage.getItem(STORE); if (s === 'ja' || s === 'en') return s; } catch (e) { /* 無視 */ }
    const nav = (typeof navigator !== 'undefined' && (navigator.language || '')) || '';
    return /^ja/i.test(nav) ? 'ja' : 'en';
  }
  let lang = detect();

  function t(key, vars) {
    const e = D[key];
    let s = e ? e[lang === 'en' ? 1 : 0] : key;
    if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
    return s;
  }

  /** 静的な HTML に適用 */
  function apply(rootEl) {
    const r = rootEl || document;
    r.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
    r.querySelectorAll('[data-i18n-title]').forEach(el => { el.title = t(el.dataset.i18nTitle); });
    r.querySelectorAll('[data-i18n-placeholder]').forEach(el => { el.placeholder = t(el.dataset.i18nPlaceholder); });
    r.querySelectorAll('[data-i18n-aria]').forEach(el => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
      document.title = t('app.title');
    }
  }

  function setLang(l) {
    lang = l === 'en' ? 'en' : 'ja';
    try { localStorage.setItem(STORE, lang); } catch (e) { /* 無視 */ }
    apply();
  }

  root.LI18N = { t, apply, setLang, get lang() { return lang; } };
})(typeof self !== 'undefined' ? self : this);
