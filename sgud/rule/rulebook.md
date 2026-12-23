# 規則帳本

本檔為套件設計與開發階段之規則帳本(藍圖),為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.當前已做到哪些記於`sgud/state/state.md`.過長時依類型拆為`rulebook_<類型>.md`,本檔只留索引.

## 0. 範疇與擁有者

- 本套件為以socket.io溝通前後端並映射函數之RPC套件(`src/WComorSocketioServer.mjs`、`src/WComorSocketioClient.mjs`,兩檔各為單一擁有者).
- 與 `w-comor-mqtt`、`w-comor-hapi` 為同類套件,錯誤碼與回覆形狀(`{ err, name, code }` 加 `reject: true`、`W_COMOR_*`)以 `w-comor-mqtt` 現行為準;三套共用內核之抽取(盤查報告 CS14)暫不做,先修缺陷.
- 不變量:合法呼叫之傳輸格式不變,請求欄位為 `token`、`_id`、`func`、`input`,回覆欄位為 `token`、`_id`、`func`、`output`(無 `input`),錯誤回覆另加 `reject: true`(函數之拒絕或拋錯,其 `output` 為 R14 之形狀).
- 四套件一致之規則(`w-comor-hapi`、`w-comor-mqtt`、`w-comor-socketio`、`w-comor-websocket`):錯誤回覆以 `wsemi` 之 `cvErr` 產生(R14)、函數輸出無法傳輸回固定詞彙(R15)、使用者端 `opt.token` 給了而無效即拒(R13),訊息字樣四套件逐字相同,不自行改寫.

## 1. 規則

每條之「盤點」為可重跑之指令(於套件根目錄執行,用 Grep 工具或 `git grep`),「站點」為其全集,「判準」為已套/未套/刻意不套.

### R1 遠端訊息須為JSON物件才處理(伺服器端)
- 規則:`client.on('message')` 之 `j2o(msg)` 結果須以 `isobj` 檢測,非物件(`null`、數字、字串、布林、陣列)直接略過,不回覆.
- 盤點:`git grep -n "client.on('message'" src` ; `git grep -n "isobj(data)" src`
- 站點:伺服器端 message 入口 1 處;使用者端 `fMessage` 對回覆以 `get` 取值,不依賴物件檢測(`get` 對任何值皆安全).
- 判準:已套.測試:`test/api-server.test.mjs` 〈R1〉.

### R2 execFunction 不得產生未處理之rejection,函數名稱須為字串
- 規則:`execFunction` 內全部 `await`(`authenticate`、`getAllowedFuncs`、函數本體)皆在 try/catch 內或本身不拋錯,catch 只用 `wsemi` 之 `cvErr` 轉換(永不拋錯,見 R14);函數 reject 或拋錯回 `{ err, name?, code? }` 加 `reject: true`(不含 stack);回覆之 `reject` 旗標只由本服務設定(`execFunction` 開頭 `delete data['reject']`,不沿用請求所帶者);比對函數名稱前須 `isestr(func)`,且須同時為 `funcs`(建立時取得之函數名稱)與該 token 之 `allowed` 所含,並於呼叫時再確認 `isfun`.
- 盤點:`git grep -n "await " src/WComorSocketioServer.mjs` ; `git grep -n "isestr(func)" src` ; `git grep -n "cvErr\|delete data" src/WComorSocketioServer.mjs`
- 站點:`authenticate`(內有 try/catch)、`getAllowedFuncs`(於 try 內)、函數本體(於 try 內)、catch 之 `cvErr`(整體 try/catch,不拋錯).
- 判準:已套.測試:`test/api-server.test.mjs` 〈R2〉〈R3〉〈R4〉,以 `unhandledRejection` 收集器斷言為空;〈R2〉含敵意之 reject 值與請求帶 `reject` 旗標.

### R3 驗證函數之reject與拋錯視為驗證失敗
- 規則:`authenticate` 為 async 並 try/catch,`await opt.authenticate(token)` 之 reject、拋錯、falsy 皆為驗證不通過;回傳非 Promise 者亦可;未給則全部通過.
- 盤點:`git grep -n "fnAuth" src`
- 判準:已套.測試:〈R3〉.

### R4 函數名單依token計算並於呼叫時驗證
- 規則:共用之 `funcs` 只於建立時賦值,不得再被改寫(盤點 `funcs =` 之程式站點只有建立時之 `let funcs = []` 及其緊接之初始賦值 2 處,其餘為 JSDoc 範例);`getAllowedFuncs(token)` 每次呼叫對該 token 計算,傳給 `filterFuncs` 者為複本,結果須為陣列並與 `funcs` 取交集;呼叫函數時須同時驗證 `funcs` 與 `allowed`.
- 盤點:`git grep -n "funcs = " src/WComorSocketioServer.mjs`(程式站點應只有 `let funcs = []` 與其後建立時之 `funcs = keys(optFuncs)…`) ; `git grep -n "allowed" src`
- 判準:已套.測試:〈R4〉.

### R5 opt 之讀取
- 規則:兩端 opt 於建立時經 `getOptReader` 讀取一次,不寫回呼叫端之 opt;`opt` 之 `undefined`、`null` 視為未給,各鍵取預設(跨套件規格 V4);給了而非一般物件(`rd.opt` 為 `'invalid'`、`'unreadable'`)時,伺服器端建構時拋、使用者端以 reject 建構所回傳之 Promise,訊息皆 `invalid opt: must be a readable object`(使用者端由 `rd.strict('token', …)` 拋出);伺服器端 `port` 用 `rd.strictInt('port', 8080, { use: 'port' })`(給了而無效即拋錯,不取預設)且以其結果傳給 Hapi;`authenticate`、`filterFuncs`、`serverHapi` 為存取控制或綁定目標之鍵,給了而無效即拋錯(K3 例外).`authenticate`、`filterFuncs` 以 `rd.strict(key, null, isfun, 'a function')` 讀取,於建構時(建立 hapi 伺服器之前)拋 `invalid opt.authenticate: must be a function` 與 `invalid opt.filterFuncs: must be a function`(訊息固定、不含傳入之值,與 `w-comor-hapi` 同詞彙;`undefined` 與 `null` 為未給);其餘鍵無效者取預設.
- 盤點:`git grep -n "rd\(\.\|(\)" src` ; `git grep -n "rd\.opt" src/WComorSocketioServer.mjs` ; `git grep -n "opt\.\|opt\[" src`(讀取點只應在 `rd` 與 `onClientChange(clients, opt)` 之回傳)
- 站點:伺服器端 7 個鍵(serverHapi、port、pathPolling、authenticate、filterFuncs、onClientChange、funcs);使用者端 7 個鍵(url、token、ioSettings、open、close、error、reconn).
- 判準:已套.測試:〈R7〉〈RA〉〈C1〉;`authenticate` 與 `filterFuncs` 之拒絕由〈RA〉以 9 種無效值(字串、物件、`true`、數字、`false`、`0`、空字串、陣列、類別實例)斷言固定訊息,並斷言訊息不含傳入之值、拒絕時未建立 hapi 伺服器,`undefined` 與 `null` 視為未給;`debug` 警告之固定詞彙(含各鍵之描述與預設值描述字串,不含傳入之值)由伺服器端〈RD〉與使用者端〈C9〉逐鍵斷言;使用者端預設 `url` 由〈C9〉經 Manager 之 `uri` 驗證.

### R6 錯誤訊息為固定詞彙,不回顯憑證與輸入
- 規則:對使用者端之錯誤訊息不得內插 token、函數名稱、input;詞彙固定為 `can not authenticate token`、`can not find function`(與 `w-comor-hapi` 1.1.60 一致;`w-comor-mqtt` 仍為 `can not find: <name>`,待其修正輪對齊)、`invalid filterFuncs result: must be an array`、`can not serialize output`(不含原生序列化錯誤訊息,其於循環參照時含構造器與屬性名;函數自身 reject 之訊息由函數作者負責,經 `cvErr` 轉出,憑證遮蔽;`filterFuncs` 自身拋出之訊息同).
- 盤點:`git grep -n "err: " src/WComorSocketioServer.mjs`
- 判準:已套.測試:〈R8〉.

### R7 伺服器端回覆須必達
- 規則:回覆序列化失敗(BigInt、循環參照、`toJSON` 拋錯)時改送 `{ _id, output: { err }, reject: true }`;函數回 `undefined` 時 `output` 改為 `null`(JSON 會丟掉 `undefined`);回傳值序列化後整個消失者依 R15;不得只 `console.log` 而不回覆.**`send` 永不拋錯**:備援回覆會帶回請求之 `_id`,而 `_id` 由遠端給定,其本身可能無法再序列化(極深之巢狀結構:`JSON.parse` 不遞迴可解析,`JSON.stringify` 拋 RangeError),此時改送不帶 `_id` 之 `{ output: { err }, reject: true }`;呼叫 `execFunction` 處另接 `.catch` 為最後一道(與 `w-comor-websocket` 同).
- 盤點:`git grep -n "JSON.stringify" src/WComorSocketioServer.mjs`
- 判準:已套.測試:〈R6〉〈R15〉;極深之 `_id` 由〈R6: _id為極深之巢狀結構(…)〉五案(一般函數、失敗之函數、找不到之函數、`getFuncs`、驗證失敗之 token)斷言恰回一則不帶 `_id` 之固定錯誤、無未處理 rejection、同一連線其後之呼叫正常.`execFunction` 之 `.catch` 於現行程式無可達之路徑,屬防護層,無測試觸及.

### R8 使用者端呼叫須必達
- 規則:輸入無法序列化或 `ioc.send` 拋錯者不送出,以 `W_COMOR_INVALID_INPUT` reject(送出失敗時須清除該呼叫之 `pendings` 登記與 `ev` 監聽器);已送出而等待回覆之呼叫登記於 `pendings`,連線中斷(`disconnect`)時以 `W_COMOR_DISCONNECTED` reject;**永久斷線**(重連已放棄即 Manager `reconnect_failed`,或 `disconnect` 時 `ioc.active === false`〔伺服器端主動中斷,socket.io-client 不再重連〕或 `ioSettings.reconnection === false`)時以 `giveUp` 設 `dead` 旗標並使全部登記者(含中斷期間緩衝而未送出者)reject,其後發出之呼叫於 `execFunction` 開頭立即以 `W_COMOR_DISCONNECTED` reject(socket.io 對不再連線之 socket 仍會緩衝而永不送出);`output` 以 `!== undefined` 判斷(0、false、''、null 為有效回覆);回覆帶 `reject: true`(須恰為 `true`)者以 `W_COMOR_REMOTE_ERROR` reject(`remoteName`、`remoteCode`);取得函數名稱失敗時呼叫 `opt.error`,不成為未處理之rejection.仍會自動重連之中斷,中斷期間才發出之呼叫維持 socket.io 之緩衝(重連後送出),重連時標為已送出.
- 盤點:`git grep -n "W_COMOR_" src` ; `git grep -n "pendings\|dead\|giveUp" src/WComorSocketioClient.mjs`
- 判準:已套.測試:〈C2〉〈C3〉〈C4〉〈C5〉〈C8〉(〈C8〉含以白箱攔截驗證各結局後不殘留 `ev` 監聽器與 `pendings` 登記,及以白箱模擬驗證「未送出而被緩衝之呼叫」於 `disconnect` 時之處置:仍會自動重連者保留,永久終止者以固定訊息 reject).

### R9 socket.io-client 事件之歸屬
- 規則:Socket 事件:`connect`、`disconnect`、`message`、`connect_error`;Manager(`ioc.io`)事件:`reconnect`、`reconnect_attempt`、`reconnect_error`、`reconnect_failed`、`error`.`opt.reconn` 須接 Manager 之 `reconnect`;`opt.error` 須接 Socket 之 `connect_error`(連線失敗、伺服器端拒絕連線、每次自動重連嘗試之失敗各呼叫一次,傳入 socket.io-client 之錯誤)並於取得函數名稱失敗時呼叫.Socket 不會觸發 `reconnect` 與 `error`,故不得以 `ioc.on('error')` 接線(死接線).
- 盤點:`git grep -n "ioc\.\(io\.\)\?on(" src`(應含 `connect`、`message`、`disconnect`、`connect_error` 與 Manager 之 `reconnect`、`reconnect_failed`,不含 `'error'`)
- 判準:已套.測試:〈R9〉以真實連線失敗(無伺服器監聽之埠、重連用盡、伺服器端中介層拒絕)驗證 `opt.error` 被呼叫之次數與錯誤,另驗未給或非函數之 `opt.error` 不拋錯;〈C8〉以 `emitReserved('connect_error')` 白箱觸發;〈RN1〉以 socket.io-client 直接驗證歸屬,歸屬改變時轉紅.

### R10 send 不帶回呼函數
- 規則:`socket.send(data, cb)` 之 `cb` 會被當成 ack 回呼,對端不 ack 即永不呼叫,且雙端各留一筆 ack 登記而洩漏;兩端 `send` 一律不帶回呼.
- 盤點:`git grep -n "\.send(" src`(應只有 `ioc.send(payload)` 與 `client.send(payload)`)
- 判準:已套.測試:〈R10〉兩端各一案,攔截 `Socket.prototype.send` 斷言傳入引數只有一個.

### R11 外部 serverHapi 之生命週期
- 規則:給了 `serverHapi` 時只掛上 socket.io 並於其尚未啟動時代為 `start()`,不加 route,不讀 `port`;呼叫端自行啟動須先於建立本服務完成.
- 盤點:`git grep -n "serverHapi" src`
- 判準:已套(行為維持,補文件與特徵測試).測試:〈RN8〉.

### R12 執行期失敗之回報出口(伺服器端;與 `w-comor-hapi` 1.1.60 同詞彙)
- 規則:伺服器啟動失敗(`createServer()` 之 `server.register`、`server.route`、`server.start()` 拒絕,含外部 `serverHapi` 之 `start()` 拒絕,如埠被占用)與 `opt.onClientChange` 拋錯或回傳之 Promise 被拒絕,**不得**成為未處理之 rejection 或未捕捉之例外(Node 預設結束行程),亦不得影響連線與請求;一律經唯一出口 `report(reason, what, err)`:訊息為 `` `[${tag}] ${what} failed ${getDiagBriefErr(err, { format: 'text' })}` ``(固定詞彙加安全摘要,只含錯誤類別與代碼,不含錯誤訊息、stack、請求內容;依跨套件規格〈診斷輸出與遮罩〉D2、D3),`opt.funLog` 為函數時以 `funLog(msg, { fn: tag, reason })` 呼叫,否則 `console.warn(msg)`;不依賴 `opt.debug`;`report` 自身永不拋錯,`funLog` 之拋錯與回傳之 rejection 皆忽略.`reason` 只有 `'start'`(`what` 為 `server start`)與 `'onClientChange'`(`what` 為 `onClientChange`).
- `opt.onClientChange` 之呼叫一律經 `changeClients()`(連線處理器內其拋錯會使其後之 `client.on('message')` 未註冊,該連線之呼叫全部無回覆,且為未捕捉之例外);不得在他處直接呼叫.
- 不在此規則:建構時之同步錯誤(opt 無效、`Hapi.server` 同步拋錯)仍拋出;`new SocketIO` 失敗之既有處置(`console.log` 後回傳 `null`)不變.
- 盤點:`git grep -n "fnClientChange\|createServer()\|report(\|fnLog" src/WComorSocketioServer.mjs`(`fnClientChange` 只應在 `changeClients` 內被呼叫;`report(` 站點:`changeClients` 2 處與 `createServer().catch` 1 處)
- 判準:已套.測試:〈RP〉(啟動失敗 12 案:真實埠被占用、各失敗階段與拒絕值形狀、外部 `serverHapi`、`funLog` 不可用或自身失敗、成功時不回報;`onClientChange` 失敗 5 案:拋錯、各形狀之拒絕、未失敗不回報、`console.warn` 出口、`funLog` 自身失敗),皆以 `unhandledRejection` 收集器斷言為空.

### R13 使用者端 `opt.token` 給了而無效即拒(第 1218 項;四套件一致)
- 規則:`token` 為識別身分之安全相關鍵(跨套件規格〈輸入參數之檢測機制〉§11 之 K3 例外),給了而無效不改用預設;以 `rd.strict('token', '*', isEncodable, 'a non-empty well-formed string')` **先於其餘之鍵**讀取(`isEncodable`:非空字串且 `encodeURIComponent` 不拋 `URIError`,判定式同 `w-comor-websocket`);拋錯時以該錯誤 reject 建構所回傳之 Promise 並就此結束(不讀其餘之鍵、不建立 socket.io 連線物件、不起計時器),不得同步拋錯.`undefined`、`null` 取 `'*'`.訊息固定 `invalid opt.token: must be a non-empty well-formed string`,不含傳入之值.
- 盤點:`git grep -n "rd\.strict\|isEncodable" src/WComorSocketioClient.mjs`(`rd.strict` 只應有 `token` 一處,且位於各 `rd(` 之前)
- 判準:已套.測試:〈C1〉(既有)、〈C9〉、〈C10〉.

### R14 函數拒絕或拋錯之回覆以 `cvErr` 產生(第 1209 項;四套件一致)
- 規則:伺服器端對函數(與 `filterFuncs`)之拒絕或拋錯,只以 `wsemi` 之 `cvErr(err)` 產生 `output`,不自寫轉換:憑證遮蔽、函數為 `[Function]`(不輸出原始碼)、`err` 恆為非空字串且永不拋錯、不含 stack;行為規則以 `cvErr` 之 JSDoc 為準(本套件不複寫).
- 盤點:`git grep -n "cvErr" src/WComorSocketioServer.mjs`(應為匯入 1 處、呼叫 1 處) ; `git grep -n "\.stack\|String(err" src`(應為 0)
- 判準:已套.測試:〈R2〉〈R14〉(〈R14〉以原生使用者端收到之原始字串斷言不含憑證原文、函數原始碼、stack,並以本套件使用者端斷言 reject).

### R15 函數之回傳值無法傳輸時回固定詞彙(四套件一致)
- 規則:函數回傳函數、Symbol、`toJSON` 回傳 `undefined` 者(`isOmitted`:序列化後整個消失),回 `output: { err: 'can not serialize output' }`、`reject: true`;BigInt、循環參照、`toJSON` 拋錯由 `send` 之序列化失敗處理回同一詞彙(R7);其餘(含 `undefined` → `null`、含函數屬性之物件、陣列內含函數)不變.
- 盤點:`git grep -n "isOmitted\|can not serialize output" src/WComorSocketioServer.mjs`(詞彙 2 處:`send` 之 catch 與 `execFunction` 之 `isOmitted` 分支)
- 判準:已套.測試:〈R15〉(每種值各一案,經本套件使用者端,斷言 reject 而不懸置;可傳輸者各一案斷言不變).

## 2. 破壞性變更紀錄

- 晚於 1.0.105:見 README〈Breaking changes (after 1.0.105)〉.要點:函數拒絕或拋錯之回覆改以 `cvErr` 產生(函數為 `[Function]`、憑證遮蔽、帶字串 `message` 之非錯誤物件只取 `message`、無效 `code` 不帶、他 realm 錯誤視為錯誤,另有若干邊界值之文字不同);回傳值為函數、Symbol、`toJSON` 回 `undefined` 者改回拒絕;伺服器端 `opt` 之 `undefined`、`null` 取預設;使用者端 `opt.token` 給了而無效、或 `opt` 非一般物件時 reject.
- 1.0.93(2026-12-07 發布;自 1.0.92 起之變更):見 README〈Breaking changes (1.0.93)〉.要點:port 給了而無效即拋錯;authenticate/filterFuncs/serverHapi 給了而無效即拋錯(authenticate/filterFuncs 之訊息固定);filterFuncs 改依 token 計算並於呼叫時驗證;錯誤訊息改固定詞彙(找不到函數為 `can not find function`);函數 reject 改為以 `reject: true` 回覆;啟動失敗與 `onClientChange` 失敗改由 `funLog`/`console.warn` 回報;使用者端不再寫回 opt、呼叫失敗改為 reject、`opt.reconn` 開始被呼叫、`opt.error` 於連線失敗時被呼叫.

## 3. 未做與待辦(規則帳本列為預期而尚未完成者)

- `w-comor-*` 共用內核(authenticate 包裝、per-token 名單、execFunction、client bindFuncs)之抽取:不做(主控裁示:先修缺陷,共用核心另議;錯誤轉換已改用 `wsemi` 之 `cvErr`).
- 初次取得函數名稱因伺服器端驗證失敗(回 `{ err }`、無 `sys`)時,使用者端回傳之 Promise 不落定:未做,範圍外(併入共用內核議題).
- 使用者端重連後 `wo` 之原地更新(目前重建 `wo` 但已 resolve 之舊物件不更新):未做,併入共用內核議題(w-comor-mqtt 就地增刪同一 `wo`).
- 使用者端 `new SocketIOClient` 建立時拋錯(只 `console.log` 後 return,回傳之 Promise 不落定):既有行為,範圍外.
- 使用者端無 `close()`(w-comor-mqtt 有):範圍外,列回饋.

## 4. 測試對照

| 測試檔 | 層 | 內容 | 規則 |
|---|---|---|---|
| `test/api-server.test.mjs` | api(真實 socket.io 連線) | 遠端訊息、函數名稱、驗證、函數名單、port、opt(含 debug 警告〈RD〉、`authenticate`/`filterFuncs` 之建構時拒絕〈RA〉)、外部 hapi、執行期失敗之回報出口〈RP〉、錯誤回覆之 `cvErr`〈R14〉、無法傳輸之回傳值〈R15〉 | R1~R7、R10~R12、R14、R15 |
| `test/api-client.test.mjs` | api(夾具伺服器與本套件伺服器) | opt 讀取與 debug 警告〈C9〉、`opt.token` 與 `opt` 之拒絕〈C10〉、呼叫失敗、斷線與重連、永久斷線與資源清理〈C8〉、連線失敗呼叫 `opt.error`〈R9〉、函數名稱綁定、socket.io-client 事件歸屬 | R5、R8、R9、R10、R13 |
| `test/all.test.mjs` | 煙霧 | 既有占位測試 | — |
| `test/tools/comorSocketioTools.mjs` | 輔助 | 本機伺服器、`Hapi.server` 記錄替身與失敗替身(`fakeHapiServer`、`fakeExternalHapi`)、占埠(`occupyPort`)、`funLog` 收集器(`mkSink`)、`console.warn` 替身(`mockWarn`)、原生 socket.io 使用者端、未處理 rejection 收集器、使用者端內部狀態攔截器 `spyClientInternals` | — |

- 改動範圍 → 測試:改 `src/` 兩檔皆跑全部(無 e2e,全部為 api 層,約 10 秒內).
- 執行:`npm test`(`mocha --parallel "test/*.test.mjs"`);單檔(非平行)時加 `--no-parallel --exit`(伺服器與使用者端之控制代碼會使 mocha 不自行結束).
- 埠:被測伺服器之埠由 `Hapi.server` 替身強制為本機測試埠(8651 起與 8751 起,逐檔基準不同),傳給 Hapi 之 `port` 以替身記錄後斷言;不綁 8080.
