# UML Behavioral Diagram Studio — Stage 2 三圖合一整合編輯器

本專案為 **Combined Task 2 — Stage 2** 整合成果，以 **Groups M&N State Machine Diagram**（React 19 + TypeScript + Vite）作為單一應用程式基底，原生整合 **Groups J&K Sequence Diagram** 與 **Groups Q&T Activity Diagram**，在同一套介面中提供三種 UML 2.5 行為圖的專業繪圖、自動排版、動態互動編輯與存檔還原能力。

---

## 核心功能一覽

### 統一外殼與共用功能
- **圖表即時切換（零 `<iframe>`）**：頂部頁籤隨時切換 **State Machine**、**Sequence**、**Activity** 與 **BDD**，保留未儲存編輯與視角，並隔離鍵盤快捷鍵（`Delete`、`Escape`、`Ctrl+Z`、`Ctrl+S` 只作用於目前分頁）。
- **全域 Smart Open（`Open File (Smart)`）**：在頂部直接開啟任意 `.json` 或 `.smd.json`，自動依 `format` 標頭或結構特徵辨識圖種、自動切換至對應分頁並載入。BDD 檔案使用自己的格式標頭。
- **一致操作體驗**：三種圖表皆支援瀏覽器 `Save to Browser` / `開啟瀏覽器存檔`、`Open JSON`、`Save JSON`（三圖統一支援 `Ctrl+S` / `Cmd+S` 直接下載目前分頁 JSON）、`Export SVG`、`Auto Layout` 以及縮放（`−` / `%` / `+` / `Fit to View`）。
- **Convert To（Groups R&S）**：以目前圖表附帶的程序代數與互動定義進行跨圖轉換，在另一個視窗開啟目標圖表。

### UML 行為圖工作區
1. **State Machine Diagram（Groups M&N）**：
   - 9 組內建範例（含 Group M 演算法基準、Group N UML 2.5 範例及 R&S 轉換範例）、LR/TB 雙向 Sugiyama 排版。
   - 支援 14 種 UML 元件（含 10 種偽狀態）、複合狀態、正交並行區域、右鍵收合／展開、右側 Inspector 屬性編輯與非阻斷 UML 2.5.1 即時診斷。
2. **Sequence Diagram（Groups J&K 最新版 `ce23186`）**：
   - 8 組內建範例（含 Hierarchical Order Navigation、Auto-Ordering、UML 2.5.1 Full Showcase、Login & Retry、Six-Lifeline Editing Demo 及 3 組 `Pretty / ...` 範例）。
   - 完整 UML 2.5.1 渲染（對齊老師指定 J 組 `29f137e` 實心／開口箭頭與 `25×10` 五角形標籤幾何、8 種訊息箭頭、Actor / 立體型別生命線、Activation、12 種 Combined Fragment、可拖曳 `6 4` 虛線 Operand 分隔線與 Guard、`Ref`、`encloseChildren` 巢狀框自動包覆與寬標題／文字零重疊排版），支援 Pretty Sequence JSON 匯入、直接滑鼠滾輪縮放（含空白處拖曳平移）與 `Fit to View`。
3. **Activity Diagram（Groups Q&T 最新版 `3813259`）**：
   - 34 組內建範例（4 組圖資料＋30 組程序代數範例）與隨機圖產生器。
   - 支援泳道感知 Sugiyama 智慧排版與 PrettyAD 結構化排版、17 種 UML 節點符號、Pin、可中斷／結構化區域、註解、程序代數對話框、Undo/Redo 與 JSON/SVG/PNG 匯出。
   - **階層子活動 Subactivity（Group I&P，`julie0128ni/activity_diagram_IP` @ `16ab261`）**：右鍵節點 **Create Subactivity Rooted Here**；右鍵虛線框 **Create Enclosing / Nested Subactivity**、**Modify Subactivity**（橘＝可移除、綠＝可加入、藍＝必須保留，右鍵 **Accept / Reject Update** 或 Esc）、**Remove Subactivity**（保留節點）。驗證單一入口、Fork/Join 不可被切開、巢狀不可部分重疊；破壞子活動的一般編輯會被擋下並還原。子活動存在同一份 Activity JSON 的 `hierarchies` 欄位，與 Undo/Redo、Save to Browser、Save JSON（Ctrl+S）、Smart Open、Export SVG/PNG 共用。範例選單內有「子活動 Subactivity 示範（三層巢狀）」。

---

## 手動繪製 Block Definition Diagram（BDD）

在頂部選擇 **Block Definition Diagram** 頁籤，從空白畫布開始繪圖。

1. 按 **＋ Block**，再點畫布放置 Block。選取 Block 後可在右側修改名稱和 `values` 欄位，也可拖曳移動。
2. 選好關係類型後按 **＋ 關係**，依序點來源和目標。組合關係先點整體，再點部件。
3. 用 **Save JSON** 下載。用頁籤內的 **Open BDD JSON** 或頂部的 **Open File (Smart)** 重開。切換頁籤會保留目前的畫布。

---

## 快速開始（本機啟動）

### 環境需求
- **Node.js 20+**（附 `npm`）
- **Python 3**（選用：全量瀏覽器測試或原有 `scripts/run_checks.py` 腳本）

### 安裝與啟動
```bash
git clone https://github.com/ATOMIC-138/UML-Behavioral-Diagram-Stage2.git
cd UML-Behavioral-Diagram-Stage2
npm install
npm run dev
```
啟動後開啟終端機顯示的網址（預設 `http://localhost:5173/`）即可使用。

### 測試與建置指令
```bash
# TypeScript 型別檢查
npm run typecheck

# 自動化單元與整合測試（含 Group I&P 子活動與 R&S 轉換測試）
npm test

# 正式環境打包（輸出至 dist/）與本機預覽
npm run build
npm run preview

# GH Task 8 共同驗證框架：型別、所有 Vitest 測試及正式建置
npm run verify:core

# 完整驗證（需先安裝 Chromium 與 Python Playwright）
npx playwright-core install chromium
python -m pip install playwright==1.62.0
npm run verify

# 原有 groupctl 工作樹檢核（共用 core runner）
py scripts/run_checks.py
```

### GH Task 8 — Testing and Verification

完整驗證包含 V8 覆蓋率、暫存副本故障注入與六套瀏覽器測試。可用 `npm run test:mutation` 或 `npm run test:coverage` 分別執行。
所有原有測試都保留；新增跨編輯器比較契約與實際瀏覽器存檔、重開、Smart Open 驗證。
`npm run verify` 完整執行並產生 JSON / Markdown 結果、各階段 log 與截圖；`npm run verify:core` 明確標記未執行的瀏覽器測試。
GitHub Actions 分別跑 Chromium、Firefox 和 WebKit；本機預設 Chromium，PowerShell 可用 `$env:GH_BROWSER = "firefox"` 或 `"webkit"` 切換，先依報告安裝對應瀏覽器。
環境設定、測試矩陣、已知限制與協作交接請見 [GH Task 8 驗證報告](docs/GH_TASK8_VERIFICATION.md)。

---

### F&O 階層式狀態機

- 在 State Machine 畫布右鍵點擊狀態，選擇 **Create Submachine Rooted Here**。右鍵點擊區域可建立 **Create Enclosing Submachine** 或 **Create Nested Submachine**。
- 在已展開的子機器右鍵選擇 **Modify Submachine**。點擊綠色可加入、紅色可移除的成員。藍色成員須保留。右鍵點擊同一邊界後，可用 **Accept Update** 驗證並下載新版 JSON，或用 **Reject Update** 捨棄提案。
- 入口與 PA 同步狀態存在 `metadata.task2Hierarchy`。舊 F&O v1.0 存檔可由 **Open File (Smart)** 原樣開啟。改動後的 `pending` 狀態可透過 `regionValidation.exportForPa` 讀取，並取得父子、成員及跨界 Transition ID。
- UML 正交泳道仍隸屬於原來的 Composite。若整體包覆會涉及直接連到 Composite 的 UML transition，驗證器會保守排除該區域或回報診斷。將 Composite 級 transition 映射為內部頂點，以及完整的 PA 轉譯，需由相關組別協議。

原始功能與分工見 [F&O PR #8](https://github.com/yyyunx/hierarchical-state-machine-diagrams/pull/8)。原始測試與班級回歸測試在 `tests/`。執行 `npm ci` 和 `npm run build` 後，透過 `playwright-core` 與已安裝的 Chromium（或以 `CHROME_PATH` 指定 Chrome/Edge）執行 `node tests/browser/o3-modification.mjs` 及 `node tests/browser/stage2-regression.mjs`。若設定 `FO_BROWSER_EVIDENCE`，兩個腳本會把驗收畫面寫入指定目錄。

## Smart Open 支援檔案格式

| 圖表類型 | 支援的 JSON 格式 |
| :--- | :--- |
| **State Machine** | 本系統匯出 JSON（`format: "state-machine-diagram"` / `schemaVersion: "1.0" | "1.1"`）、Group M 外部邏輯圖 JSON、Group N `*.smd.json`（`0.1.0-draft`） |
| **Sequence** | 本系統匯出 JSON（`format: "sequence-diagram"`）、J&K `LayoutModel` / `RawDiagram` JSON、Pretty Sequence（`algebra` + `model.participants`）JSON |
| **Activity** | Q&T 存檔 JSON（`format: "activity-diagram-layout"` v1 / v2，可含 Group I&P `hierarchies`）、一般泳道活動圖 JSON（連線 `kind` 或 `type: "objectFlow"`）、PrettyAD Diagram Model JSON |
| **Block Definition（BDD）** | BDD 工作區匯出的 JSON（`format: "block-definition-diagram"` v1） |

## 跨圖轉換（Groups R&S）

在 State Machine 範例選單載入 `rs-order-conversion.smd.json`，在上方的 **Convert To** 選擇 Activity 或 Sequence，按 **Open Converted Diagram**。新的視窗使用目標編輯器顯示結果，並可再次轉換。原圖保留在原視窗。

- State Machine 與 Sequence 可從圖表 JSON 的 `meta.source` 和 `meta.context` 讀取附帶的程序代數與互動定義。現有 Pretty Sequence 匯入會保留其程序代數與互動定義。Activity 也可直接使用現有的「程序代數…」建圖功能。
- Sequence 目標需要互動定義中的發送者與接收者（`from`/`to` 或 `sender`/`receiver`）。缺少資料、修改圖的行為後來源已過期，或用到限制外的語法時，畫面會顯示原因。
- Pretty Sequence 的 Workflow 範例含有進階迴圈語法。在循序圖編輯器中可正常使用，跨圖轉換目前只支援 Task 2 規定的子集。
- 轉成 State Machine 時，`pre` 是進入動作的轉移效果，`post` 是動作完成後離開的轉移效果。同一條轉移先執行來源動作的 `post`，再執行目標動作的 `pre`。
- 轉換核心來自 [Groups R&S 的 Process Algebra Converter](https://github.com/noobist-saiko/process-algebra-converter/tree/7c0754a75b68f736536f22c6d4d2441b0ea5d81e/src)，已納入 `src/conversion/core`。合組專案的 TypeScript 設定要求移除一個未使用的區域變數。

---

## 部署至 Vercel

專案已包含 [vercel.json](vercel.json)，可直接於 [Vercel](https://vercel.com/) 匯入本 GitHub 儲存庫並使用預設設定（Build Command: `npm run build`、Output Directory: `dist`）一鍵部署。

---

## 專案目錄結構

```text
UML-Behavioral-Diagram-Stage2/
├── index.html                          # 單頁應用入口
├── vercel.json                         # Vercel 靜態部署設定
├── INTEGRATION_REPORT.md               # Stage 2 整合架構、驗證數據與遺留項目報告
├── public/
│   └── activity-lib/                   # Groups Q&T Activity 引擎（PrettyAD + Sugiyama + 作用域化 editor）
├── fixtures/                           # State Machine 內建範例（.json / .smd.json）
├── src/
│   ├── App.tsx                         # Stage 2 統一外殼（四頁籤切換 + 全域 Smart Open）
│   ├── shared/                         # 三圖共通契約（diagramContract.ts、download.ts）
│   ├── conversion/                     # R&S 程序代數轉換及目標圖表的資料轉接
│   ├── ui/                             # StateMachineWorkspace、SequenceWorkspace、ActivityWorkspace 等
│   ├── model/ & layout/ & editor/      # Groups M&N State Machine 核心引擎
│   ├── sequence/                       # Groups J&K Sequence 最新引擎（含 pretty/ 與 nesting.js）
│   └── activity/                       # Activity 腳本單例載入器（loadActivityEngine.ts）
└── tests/                              # Stage 1 回歸、Stage 2 整合與轉換測試
```

詳細整合架構與尚未涵蓋之未來擴充項目請見 [INTEGRATION_REPORT.md](INTEGRATION_REPORT.md)。

### Sequence — Hierarchical interaction navigation

Choose **8. Hierarchical Order Navigation (ref, alt, par)** in Sequence Diagram. Click **Fit to View** to see the complete example. Right-click a frame boundary for Interaction Display (Collapse, Expand, Expand Compactly, Fade Contents, Hide Contents, Show Normally, Open in New Window). Wheel or Ctrl+Plus/Minus zooms; drag empty canvas to pan. Focus the canvas and press 1, 2 or 3 to choose hierarchy depth. Save to Browser / Save JSON / Smart Open preserve navigation settings and original geometry. Child windows support Show External Context. See [integration guide](docs/sequence-navigation/INTEGRATION_GUIDE.md) for verification, limitations and the exact file manifest.
