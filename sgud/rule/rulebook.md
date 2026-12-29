# 規則帳本

本檔為套件設計與開發階段之規則帳本(藍圖),為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.當前已做到哪些記於`sgud/state/state.md`.過長時依類型拆為`rulebook_<類型>.md`,本檔只留索引.

## 0. 範疇與擁有者

- 本套件為以socket.io溝通前後端並映射函數之RPC套件(`src/WComorSocketioServer.mjs`、`src/WComorSocketioClient.mjs`,兩檔各為單一擁有者;`src/util/` 為兩端共用之 `packField`、`packReply`、`genClose`).
- 四套件一致之規則(`w-comor-hapi`、`w-comor-mqtt`、`w-comor-socketio`、`w-comor-websocket`):選項之讀法與固定訊息、檢查函數之呼叫與判定(R3、R4)、未設驗證之提示(R19)、診斷出口(R12)、回覆封包(R16)、使用者端之錯誤碼(R8)、關閉(R17)、函數名單之綁定(R21,`bindFuncs` 四套件為同一份)、網址之解析(R23,其中不收路徑為本套件專屬)、使用者端回呼之呼叫(R24,`callUser` 四套件為同一份)、輸入與結果之組包(R15)、保留名稱(R26)、關閉之重入(R17)、連線永久終止時建構之 Promise 之落定(R27)與名單失敗之提示(R28);`src/util/` 三檔四套件為同一份,修改須四者同改.訊息字樣逐字相同,不自行改寫;共用內核之抽取暫不做(§3).
- 不變量:請求欄位為 `token`、`_id`、`func`、`input`;回覆欄位只有 `_id`、`output`,以及沒有正常完成時之 `reject: true`(適用於全部失敗,見 R16).兩端須同時升級.

## 1. 規則

每條之「盤點」為可重跑之指令(於套件根目錄執行,用 Grep 工具或 `git grep`),「站點」為其全集,「判準」為已套/未套/刻意不套.測試以〈〉標示 `describe` 之名,所在檔見 §4.

### R1 遠端訊息須為JSON物件才處理(伺服器端)
- 規則:`client.on('message')` 以 `j2o(msg, { returnWithStateAndMsg: true })` 解析,只處理 `state` 為 `'success'` 且 `isobj(r.msg)` 者;無法解析者與非物件一律不回覆、不驗證、不記錄.
- 盤點:`git grep -n "j2o(\|isobj(r.msg)" src`
- 站點:伺服器端 message 入口 1 處;使用者端 `fMessage` 對回覆以 `get` 取值,不依賴物件檢測(`get` 對任何值皆安全).
- 判準:已套.測試:〈R1〉、guard〈回覆欄位與訊息之解析〉.

### R2 execFunction 不得產生未處理之rejection,函數名稱須為字串,回覆另組新物件
- 規則:`execFunction` 內之 `authenticate`、`getAllowedFuncs` 只會 resolve,函數本體之 `await` 在 try/catch 內;catch 只用 `wsemi` 之 `cvErr` 轉換(R14).回覆為另組之 `reply`(`{ _id }` 加 `output`,失敗時加 `reject`),不以請求物件為底,故請求之 `token`、`func`、`input` 與多餘鍵不會送回,請求所帶之 `reject` 亦不沿用.比對函數名稱前須 `isestr(func)`,且須同時為 `funcs`(建立時取得之函數名稱)與該 token 之 `allowed` 所含,並於呼叫時再確認 `isfun`.
- 盤點:`git grep -n "await " src/WComorSocketioServer.mjs` ; `git grep -n "isestr(func)" src/WComorSocketioServer.mjs` ; `git grep -n "reply" src/WComorSocketioServer.mjs`
- 判準:已套.測試:〈R2〉〈R3〉〈R4〉、guard〈回覆欄位與訊息之解析〉.

### R3 驗證函數恰為 `true` 才通過,且有時限
- 規則:`opt.authenticate` 之結果(直接回傳或 Promise 之 resolve 值)恰為 `true` 才通過,其餘一律不通過;不以真假值判定.經 `callCheck`(同步拋錯、reject、逾時皆轉為 `{ state, msg }`,只會 resolve)呼叫,時限為 `opt.checkTimeoutMs`(預設 10000,每次各別計時).失敗以 `state !== 'success'` 判定.`true`、`false` 不留紀錄;拋錯、reject、逾時、非布林之結果每次各回報一筆(R12).未給則全部通過並提示(R19).
- 盤點:`git grep -n "callCheck\|fnAuth" src/WComorSocketioServer.mjs`(`callCheck` 應為宣告 1、呼叫 2)
- 判準:已套.測試:〈R3〉、guard〈authenticate: 恰為true才通過, 且有時限〉(15 種結果 × 直接回傳與 Promise,另加永不完成、拒絕值之形狀、`checkTimeoutMs` 之有效與無效值).

### R4 函數名單依token計算並於呼叫時驗證,失敗只回固定訊息
- 規則:共用之 `funcs` 只於建立時賦值,不得再被改寫;`getAllowedFuncs(token)` 每次呼叫對該 token 計算,經 `callCheck` 呼叫(時限同 R3),傳給 `filterFuncs` 者為複本,結果須為陣列並與 `funcs` 取交集,以 lodash 之 `filter` 取之,不呼叫該陣列自身之方法;呼叫函數時須同時驗證 `funcs` 與 `allowed`.拋錯、reject、逾時、結果非陣列、讀取其元素即拋錯者回 `null`,該次呼叫以 `can not filter functions` 失敗而函數不執行,原因只於伺服器端回報(R12):`filterFuncs` 屬伺服器自己之設定,其錯誤文字不送給使用者端.驗證不通過者不呼叫 `filterFuncs`.
- 盤點:`git grep -n "funcs = " src/WComorSocketioServer.mjs`(3 處,皆於建立時:`let funcs = []`、`funcs = keys(optFuncs)…`、去除保留名稱之 `funcs = funcs.filter(…)`〔R26〕) ; `git grep -n "msg\.filter" src`(應為 0) ; `git grep -n "allowed" src/WComorSocketioServer.mjs`
- 判準:已套.測試:〈R4〉、guard〈filterFuncs: 失敗只回固定訊息, 且有時限〉.

### R5 opt 之讀取
- 規則:兩端 opt 於建立時經 `getOptReader` 讀取一次,不寫回呼叫端之 opt,並以 `known` 列出全部鍵(`debug: true` 時未宣告之鍵得提示).`opt` 之 `undefined`、`null` 視為未給,各鍵取預設;給了而非一般物件者以 `invalid opt: must be a readable object` reject.識別、存取控制、綁定位址與連往何處之鍵給了而無效即拒,不取預設,訊息固定、不含傳入之值:
  - 伺服器端:`port`(0~65535,`0` 由系統配發)、`host`、`serverHapi`(假值為未給,讀取即拋錯者同其他無效值而拒絕)、`pathPolling`(須以 `/` 起首,空字串為未給;不以 `/` 起首者與任何請求皆不相符,服務啟動而無人能連上)、`authenticate`、`filterFuncs`.給了 `serverHapi` 時 `port` 與 `host` 仍檢查,只是不使用.`host` 未給者不傳給 hapi,即監聽全部介面.
  - 使用者端:`token`、`url`、`ioSettings`(R13).
  - 其餘鍵無效者取預設:`checkTimeoutMs`、`maxMessageBytes`、`onClientChange`、`open`、`close`、`error`、`reconn`;`funcs` 以 `isPlainObj` 判定(收模組命名空間與原型為 `null` 者,不收類別實例),非一般物件視為未給;讀不到者(讀取 `opt.funcs` 或其成員即拋錯,或取其原型即拋錯如已撤銷之 `Proxy`)以 `invalid opt.funcs: must be a readable object` 拒絕:讀不到不等於沒給.
- 盤點:`git grep -n "rd\.strict\|rd\.int\|rd\.read\|= rd(" src`(`rd.read` 只用於 `funLog` 與 `logDetail`:讀不到者視為未給;`funcs` 為 `rd.strict` 後接 `rd(`) ; `git grep -n "opt\.\|opt\[" src`(非註解之讀取點應為 0;`opt` 只整個交給 `getOptReader` 與 `fnClientChange`)
- 站點:伺服器端 13 個鍵(port、host、serverHapi、pathPolling、authenticate、filterFuncs、checkTimeoutMs、funcs、maxMessageBytes、onClientChange、debug、funLog、logDetail);使用者端 9 個鍵(url、token、ioSettings、open、close、error、reconn、debug、funLog).
- 判準:已套.測試:〈R7〉〈RA〉〈RD〉〈C1〉〈C9〉、guard〈opt.funcs須為一般物件〉、transfer(讀不到之 `opt.funcs`)、close〈伺服器端: 啟動〉.

### R6 錯誤訊息為固定詞彙,不回顯憑證與輸入
- 規則:伺服器端自身之失敗只回四種固定文字:`can not authenticate token`、`can not filter functions`、`can not find function`、`can not serialize output`,不內插 token、函數名稱、input 與原生錯誤文字.函數自身拒絕之訊息由函數作者負責,經 `cvErr` 轉出(R14).使用者端之拒絕訊息亦為固定詞彙(R8),函數名稱取自伺服器端名單,不是輸入值.
- 盤點:`git grep -n "err: 'can not" src`(4 處:伺服器端 3 處,`can not serialize output` 只在 `packReply` 1 處)
- 判準:已套.測試:〈R8〉、guard〈filterFuncs〉、client-guard〈送出失敗之訊息為固定詞彙〉.

### R7 伺服器端回覆須必達
- 規則:回覆之字串一律由 `packReply(_id, reply)` 產生.回覆序列化失敗時改送帶 `_id` 之 `can not serialize output`;`_id` 本身亦無法再序列化時改送不帶 `_id` 者,使每則請求皆有回覆且 `send` 永不拋錯.備援之回覆不得依賴任何未經確認可序列化之遠端值.函數回 `undefined` 時 `output` 改為 `null`(JSON 會丟掉 `undefined`);回傳值序列化後整個消失者依 R15.送出拋錯者回報(R12,`reason` 為 `send`).呼叫 `execFunction` 處另接 `.catch` 為最後一道.
- 盤點:`git grep -n "JSON\.stringify(" src`(非註解者 4 處,皆於 `src/util/`:`packField` 2、`packReply` 2) ; `git grep -n "packReply(" src/WComorSocketioServer.mjs`(1 處)
- 判準:已套.測試:〈R6〉〈R15〉、unit-util、guard〈回覆欄位與訊息之解析〉〈診斷出口〉.

### R8 使用者端呼叫須必達,失敗以錯誤碼分辨
- 規則:每次呼叫必定落定且不殘留登記(`pendings`)與監聽(`ev`).錯誤以 `wsemi` 之 `genErr(code, message, extra)` 產生;它遇空字串會拋錯,故訊息須恆為非空:

| `code` | 時機 | 訊息 |
|---|---|---|
| `W_COMOR_INVALID_INPUT` | 輸入無法傳輸(R15),不送出 | `can not serialize input` |
| `W_COMOR_INVALID_INPUT` | `ioc.send` 拋錯 | `can not send: <函數名稱>` |
| `W_COMOR_DISCONNECTED` | 已送出而等待回覆時連線中斷 | `connection is closed before getting the reply` |
| `W_COMOR_DISCONNECTED` | 永久終止 | `connection is closed and will not reconnect`、`connection is refused and will not reconnect`、`connection failed and will not reconnect`、`reconnection failed before getting the reply`、`client is disconnected, can not call: <函數名稱>` |
| `W_COMOR_CLOSED` | 自己關閉 | `client is closed before getting the reply`、`client is closed, can not call: <函數名稱>` |
| `W_COMOR_REMOTE_ERROR` | 回覆帶 `reject: true`(恰為 `true`),即 R16 之全部失敗 | `getErrorMessage(output.err) \|\| 'unknown error'` |
| `W_COMOR_REMOTE_ERROR` | 回覆既無 `output` 亦無 `reject: true` | `invalid reply` |

  - `remoteName`、`remoteCode` 只在對端給了 `output.name`、`output.code` 時才有該鍵.
  - 落定條件為 `pendings.has(_id)`:只處理等待回覆中之呼叫,`_id` 恆為本使用者端所給之字串,其餘型別者自然不符;`0`、`false`、`''`、`null` 為有效回覆,帶 `reject` 而無 `output` 者亦須落定,兩者皆無者以 `invalid reply` 失敗而不永遠等待.
  - 永久終止:重連已放棄(Manager `reconnect_failed`)、中斷時 `ioc.active === false`(伺服器端主動中斷)或 `ioc.io.reconnection() === false`、`connect_error` 時 `ioc.active === false`(被伺服器端拒絕而不再重連)或 `ioc.io.reconnection() === false`(不自動重連而連不上);一律以 `giveUp` 設 `dead`、使全部登記者失敗,並使尚未落定之建構 Promise 失敗(R27).是否自動重連取自 Manager,不讀呼叫端之 `ioSettings`(建立後可能已被改寫).
  - 仍會自動重連之中斷期間才發出之呼叫維持 socket.io 之緩衝,重連時標為已送出.是否已送出以 `ioc.send` 前後之 `ioc.sendBuffer.length` 判定,不看 `ioc.connected`:心跳已逾期而尚未通知中斷時,`connected` 仍為 `true` 而該則已進入緩衝.
  - 是否已關閉、已永久終止於序列化之後判定:輸入之 `toJSON` 或存取器可能於序列化途中呼叫 `close`,該次呼叫須以 `W_COMOR_CLOSED` 失敗(其後拋錯者與輸入無法傳輸者亦同,不為 `W_COMOR_INVALID_INPUT`).
- 盤點:`git grep -n "genErr('W_COMOR_" src/WComorSocketioClient.mjs` ; `git grep -n "pendings\|dead\|giveUp" src/WComorSocketioClient.mjs` ; `git grep -n "sendBuffer\|reconnection()\|ioc.active\|ioc.connected" src`(非註解者:`sendBuffer` 3 處〔關閉時清空 1、送出前後 2〕、`reconnection()` 2 處、`ioc.active` 2 處、`ioc.connected` 0 處)
- 判準:已套.測試:〈C2〉〈C3〉〈C4〉〈C5〉〈C8〉、client-guard〈送出失敗之訊息為固定詞彙〉〈對端以reject回覆者必定落定〉〈斷線後之處置以建立時之設定與實際之連線狀態判定〉〈收到之訊息只以字串之_id落定〉、transfer(輸入無法傳輸、`invalid reply`)、close〈使用者端: close〉(序列化途中關閉).

### R9 socket.io-client 事件之歸屬
- 規則:Socket 事件:`connect`、`disconnect`、`message`、`connect_error`;Manager(`ioc.io`)事件:`reconnect`、`reconnect_attempt`、`reconnect_error`、`reconnect_failed`、`error`.`opt.reconn` 須接 Manager 之 `reconnect`;`opt.error` 須接 Socket 之 `connect_error`(連線失敗、伺服器端拒絕連線、每次自動重連嘗試之失敗各呼叫一次,傳入 socket.io-client 之錯誤),並於取得函數名單失敗時呼叫(R21);`connect_error` 經 `notifyError` 通知(R28).Socket 不會觸發 `reconnect` 與 `error`,故不得以 `ioc.on('error')` 接線(死接線).掛在 Manager 上者須留下函數參考,關閉時只移除自己所掛者(R17).
- 盤點:`git grep -n "ioc\.\(io\.\)\?on(" src`(應含 `connect`、`message`、`disconnect`、`connect_error` 與 Manager 之 `reconnect`、`reconnect_failed`,不含 `'error'`)
- 判準:已套.測試:〈R9〉以真實連線失敗驗證;〈C8〉以 `emitReserved('connect_error')` 白箱觸發;〈RN1〉以 socket.io-client 直接驗證歸屬,歸屬改變時轉紅.

### R10 send 不帶回呼函數
- 規則:`socket.send(data, cb)` 之 `cb` 會被當成 ack 回呼,對端不 ack 即永不呼叫,且雙端各留一筆 ack 登記而洩漏;兩端 `send` 一律不帶回呼.
- 盤點:`git grep -n "\.send(" src`(應只有 `ioc.send(payload)` 與 `client.send(payload)`)
- 判準:已套.測試:〈R10〉兩端各一案,攔截 `Socket.prototype.send` 斷言傳入引數只有一個.

### R11 外部 serverHapi 之生命週期
- 規則:`isHapiServer` 只檢查本服務會用到者(`start`、`ext`、`listener.listen`、`listener.listeners` 皆為函數).於建構當下(第一個 `await` 之前)即掛上 socket.io,於其尚未啟動時代為 `start()`,不加任何路由.掛上後之任何失敗,先 `unmount` 再以原錯誤 reject,不留下使用方無從關閉之服務.本服務不停止外部伺服器.呼叫端自行啟動須先於建立本服務完成.
- 盤點:`git grep -n "serverHapi\|unmount()" src/WComorSocketioServer.mjs`
- 判準:已套.測試:〈RN8〉、close〈伺服器端: 啟動〉〈伺服器端: close〉.

### R12 診斷出口(伺服器端)
- 規則:執行期失敗不得成為未處理之 rejection 或未捕捉之例外,亦不得影響連線與請求;一律經唯一出口 `report(reason, what, err)`,以 `wsemi` 之 `getDiag` 輸出,不依賴 `opt.debug`.`opt.funLog` 為函數時得 `(標籤, { fn, reason, errType, errCode? }, 遮憑證後之錯誤)`,否則 `console.warn(標籤, 第 2 引數)`;`opt.logDetail` 恰為 `true` 時改以遮憑證後之錯誤作為 `console.warn` 之第 2 引數.標籤為固定詞彙;第 1、2 引數不含錯誤訊息、stack 與請求內容(第 3 引數與 `logDetail` 之輸出含錯誤訊息文字).不把 `opt` 直接交給 `getDiag`(會讀到繼承鍵).

| `reason` | 標籤(前綴 `[<tag>] `) | 站點 |
|---|---|---|
| `authenticate` | `authenticate failed`、`authenticate (timeout) failed`、`authenticate (result is not a boolean) failed` | `authenticate` |
| `filterFuncs` | `filterFuncs failed`、`filterFuncs (timeout) failed`、`filterFuncs (result is not an array) failed` | `getAllowedFuncs` |
| `onClientChange` | `onClientChange failed` | `changeClients` |
| `send` | `send output failed` | `send` |
| `execFunction` | `execFunction failed` | message 入口之 `.catch` |
| `noAuthenticate` | 見 R19 | 建立時 |
| `reservedName` | 見 R26 | 建立時 |

- `opt.onClientChange` 之呼叫一律經 `changeClients()`,傳入 `clients` 之複本;不得在他處直接呼叫.
- 啟動失敗不在此出口:以回傳之 Promise reject 原錯誤,不另回報(R17).
- `opt` 無效鍵之警告由 `getOptReader` 以 `(msg, { fn, reason, key })` 交同一 `funLog`,兩種形狀並存.
- 盤點:`git grep -n "report(\|diag(" src/WComorSocketioServer.mjs`(`report(` 為宣告 1、站點 9;`diag(` 為 `report` 內 1、提示 2) ; `git grep -n "console\." src`(非註解者只有 `Server running at` 1 處)
- 判準:已套.測試:〈RP〉、guard〈診斷出口〉(五個 `reason` × 三種出口)、〈authenticate〉〈filterFuncs〉.

### R13 使用者端 `opt.token`、`opt.url`、`opt.ioSettings` 給了而無效即拒
- 規則:三者決定以何身分連往何處,不取預設:依序於同一個 `try` 以 `rd.strict` 讀取,先於其餘之鍵;拋出者以之 reject 建構所回傳之 Promise 並就此結束(不讀其餘之鍵、不建立連線物件、不起計時器、不呼叫回呼),不得同步拋錯.`undefined`、`null` 取預設.訊息依序為 `invalid opt.token: must be a non-empty well-formed string`、`invalid opt.url: must be a non-empty string`、`invalid opt.ioSettings: must be a plain object`.`url` 為非空字串而不可用者、`ioSettings.path` 給了而不是以 `/` 起首之字串者(R23)與建立連線物件時拋錯者,皆以 `invalid opt.url or opt.ioSettings: can not create a connection`(`ERR_CONNECT`)reject 並停止,不輸出主控台;`url` 不可用者於讀取 `ioSettings` 之前即拒.先於三者讀取者只有診斷設定 `opt.debug`(為 `true` 時另讀 `opt.funLog`,並先就未宣告之鍵提示),由 `getOptReader` 於建立時讀;被拒時其餘之鍵不讀,連線類之回呼不呼叫.`isEncodable` 以 `wsemi` 之 `chkOrmStr(v, { nul: false })` 判定.
- 盤點:`git grep -n "rd\.strict\|isEncodable\|new SocketIOClient" src/WComorSocketioClient.mjs`(`rd.strict` 3 處,皆位於各 `rd(` 之前)
- 判準:已套.測試:〈C1〉〈C9〉〈C10〉、client-guard〈連線目標給了而無效即拒〉.

### R14 函數拒絕或拋錯之回覆以 `cvErr` 產生
- 規則:伺服器端對 `opt.funcs` 之函數自身之拒絕或拋錯,只以 `wsemi` 之 `cvErr(err)` 產生 `output`,不自寫轉換:憑證遮蔽、函數為 `[Function]`(不輸出原始碼)、`err` 恆為非空字串且永不拋錯、不含 stack;行為規則以 `cvErr` 之 JSDoc 為準(本套件不複寫).不用於 `filterFuncs` 與 `authenticate`(R3、R4).
- 盤點:`git grep -n "cvErr" src/WComorSocketioServer.mjs`(非註解者為匯入 1 處、呼叫 1 處) ; `git grep -n "\.stack\|String(err" src`(應為 0)
- 判準:已套.測試:〈R2〉〈R14〉.

### R15 輸入與結果無法傳輸時以固定詞彙失敗
- 規則:使用者端之輸入與伺服器端之結果皆由 `packField(base, key, v)` 組成訊息字串:值只序列化一次(其 `toJSON` 只執行一次),故所判定者即所送出者.序列化後消失者(函數、類別、Symbol、`toJSON` 回傳 `undefined`)與無法序列化者(BigInt、循環參照、`toJSON` 拋錯)回 `null`:輸入以 `W_COMOR_INVALID_INPUT` 與 `can not serialize input` 失敗而不送出,函數不執行;結果以 `can not serialize output` 失敗(R7).其餘(含 `undefined` → `null`、未給之輸入 → `null`、含函數屬性之物件、陣列內含函數)不變.不得先另行序列化一次再判定(`toJSON` 可依次數或依鍵回傳不同之值).
- 盤點:`git grep -n "packField(\|packReply(" src`(宣告 2、呼叫 3:`packReply` 內、使用者端之輸入、伺服器端之回覆)
- 判準:已套.測試:〈R15〉、unit-util、transfer.

### R16 失敗只有一種表達方式
- 規則:凡函數沒有正常完成者,回覆一律帶 `reject: true`,使用者端之呼叫一律 reject;不以成功結果內之 `err` 表示失敗.使用者端不得以 `output.err` 之有無推定被拒:函數可自己回傳 `{ err }`,該呼叫仍 resolve 該物件.伺服器端之失敗分支一律經 `fail()` 設定,使旗標不可能漏帶.
- 盤點:`git grep -n "fail(\|reject: true" src`:每一失敗站點不是經 `fail` 設定,就是 `packReply` 之備援(另 1 處為 R22 之 HTTP 回覆).
- 站點:5 處(`fail` 之呼叫 4:驗證不通過、取得名單失敗、找不到函數、函數自身拒絕;`packReply` 之備援 1:無法傳輸).
- 判準:已套.測試:guard〈被拒之呼叫一律reject〉、client-guard〈對端以reject回覆者必定落定〉,以及 api-server 各固定訊息之案(`assertFail` 同時斷言訊息與旗標).

### R17 啟動之結果與關閉
- 伺服器端:建構(有無 `new` 皆同)回傳 Promise,開始監聽後 resolve `{ port, close }`(`port` 為實際埠);選項無效與啟動失敗皆 reject,不同步拋錯.啟動紀錄之網址取自 hapi 之 `info.uri`,其 IPv6 位址沒有方括號,故補上;其餘原樣輸出.
- 兩端之 `close` 皆由 `genClose(closeCore)` 產生:先記下 Promise 再執行關閉動作,故重複呼叫與重入(伺服器端於 `onClientChange` 內、使用者端於各回呼內)皆得同一個 Promise,關閉動作恰一次;`closeCore` 須為 async 函數.
- 伺服器端 `close()`:執行中之函數會跑完;仍在等候 `authenticate`、`filterFuncs` 之請求,通過後仍會執行;兩者之結果皆不送出.外部伺服器於關閉後,連往本服務之長輪詢得 403,WebSocket 得 400.依序:設 `closed`(`allowRequest` 使其後之交握得 403)→ 移除本服務掛於 listener 之 `upgrade`、`close`、`listening` 監聽(以掛上前後之差集取得,只移除本服務所加者;不移除者,同一外部伺服器重建同路徑之服務時 WebSocket 會被舊服務拒絕)→ `io.engine.close()` → 自建者 `server.stop({ timeout: 1000 })`.不用 `io.close()`(會關閉使用方之 http 伺服器)與 `io.disconnectSockets()`(使用者端會視為伺服器端主動中斷而不再重連).交握已通過初檢而於關閉後才建立之底層連線(`io.engine.close()` 時尚不存在),由 `onEngine` 於建立時立即中斷,不加入命名空間,不執行函數.
- 每條連線之 `disconnect` 與 `message` 監聽須於通知 `onClientChange` 之前掛妥:於該通知內關閉者,該連線之離開才會再通知一次,最後一次之 `clients` 為空陣列.
- 使用者端 `close`:掛於建構所回傳之 Promise,先於任何提早返回.依序:設 `closed` → 全部等待者以 `W_COMOR_CLOSED` 失敗 → 移除自己所掛之監聽 → `ioc.disconnect()` → 清空 `ioc.sendBuffer` → 引擎正在關閉者才等其 `close` 事件,至多 1 秒,其後移除所掛之監聽(使用方另以 socket.io-client 直接連往同主機之其他命名空間而共用同一條連線者不會關閉).其後不觸發任何回呼;尚未取得名單者 Promise 不落定.
- 盤點:`git grep -n "genClose(" src`(宣告 1、兩端各 1) ; `git grep -n "closed\|unmount\|mounts\|detach" src` ; `git grep -n "engine\.\(once\|off\)(" src`(2 處,成對)
- 判準:已套.測試:`test/api-close.test.mjs` 與 `test/api-close-reentry.test.mjs` 全檔、unit-util.

### R18 單則訊息上限
- 規則:`opt.maxMessageBytes` 傳給 socket.io 之 `maxHttpBufferSize`,預設 1000000,有效範圍 1~2147483647(下層以 32 位元整數處理,超出者會變成不限或極小);無效取預設而不取不限.超過者由傳輸層判定:該則不解析、不驗證、不執行,他連線不受影響.WebSocket 由伺服器中斷該連線;長輪詢由伺服器回 413,伺服器不中斷該連線,本套件之使用者端隨之中斷並依設定重連.皆為下層所定.伺服器端送出之回覆不受此限.以實際傳輸之位元組計,JSON 內之引號與反斜線因跳脫而各多算.只收文字訊息(R25),故上限涵蓋使用者端送來之全部訊息.
- 盤點:`git grep -n "maxMessageBytes\|maxHttpBufferSize" src/WComorSocketioServer.mjs`
- 判準:已套.測試:guard〈單則訊息上限maxMessageBytes〉.

### R19 未設驗證之提示
- 規則:`authenticate` 未給時照舊放行,於全部選項檢查通過後、開始監聽或掛入外部伺服器之前,經 `diag` 輸出恰一次固定提示(`reason` 為 `noAuthenticate`,無第 3 引數),不受 `opt.debug` 影響.選項無效而 reject 者、給了函數者 0 次;啟動失敗者仍有這一次.
- 盤點:`git grep -n "noAuthenticate" src/WComorSocketioServer.mjs`
- 判準:已套.測試:guard〈未設驗證之提示〉.

### R20 路由對照
- 規則:本套件不提供任何檔案,自建之 hapi 伺服器沒有任何路由(socket.io 之路徑以外皆回 404),給了 `serverHapi` 時亦不增加.要由同一個埠提供網頁者,由使用方自建 hapi 伺服器加入路由後以 `serverHapi` 給予(`srv.mjs` 為範例).`ioOpt.serveClient` 恆為 `false`,兩者皆不供應 socket.io 自帶之使用者端檔案(該供應不在 hapi 之路由表內,且關閉後仍留在外部伺服器).
- 盤點:`git grep -n "server\.route(\|@hapi/inert" src`(應為 0) ; `git grep -n "serveClient" src`(1 處)
- 判準:已套.測試:guard〈路由對照〉(以 `server.table()` 對照,自建者為空、外部者不增加).

### R21 取得函數名單:綁定與失敗之通知
- 規則:每次連線(首次與每次自動重連)各取一次名單.綁定在 `execFunction('getFuncs', null)` 之 `.then`,通知 `opt.error` 只在鏈尾 `.catch` 一處(經 `notifyNoFuncs`,R28).名單無效(不是 `{ sys: 'sys', funcs: <陣列> }`)者於 `.then` 內拋出.每條連線之失敗恰通知一次,`code` 為 `W_COMOR_REMOTE_ERROR`,連線不中斷、不自行重試,建構之 Promise 不落定,其後某次重連而取得者才 resolve,其後連線永久終止者依 R27;連線中斷與自己關閉者不通知.
- 綁定(同族四套件同一份 `bindFuncs(funcs, genFunc)`,只用 `lodash-es` 與傳入之 `genFunc`,修改須四者同改):同一名單任意排列,操作物件須相同.
  - 名單內不是非空字串者(以 `typeof` 判定,字串之包裝物件亦不取)不取;每個名稱以 `toPath` 剖析成路徑,其後一律看路徑,不看原字串(`a.b` 與 `a["b"]` 為同一處);剖析時拋錯者(名稱過長)不取.
  - 以 `sortBy` 依路徑段數、名稱長度、名稱排序:段數使上層名稱(`user`、`["user"]`)先於其下層(`user.group`)而兩者皆可呼叫,後兩鍵使同一處有多種寫法時取用固定者.
  - 沿路徑逐段只走自有屬性,沒有者於該處以 `Object.defineProperty` 建立:中間段為一般物件(下一段為數字者亦同,不建立陣列,故 `a.0`、`a.2`、`a[0]`、`a.length` 可並存),最後一段為函數.只由函數或物件繼承而來之名稱照綁(`user.call`、`toString`).
  - 不提供者:路徑已存在(先到者保留;含與函數本身之屬性同名之 `user.name`)、上一段為函數本身之屬性而無法再往下(`user.name.x`)、任一段為 `constructor`、`prototype`、`__proto__`(於走訪之前以整條路徑判定,不留下空的上層)、路徑只有 `then` 一段(含 `["then"]`).操作物件由 Promise 交出,含名為 `then` 之函數者會被當成 Promise 而使建構永不落定;`then.x`、`a.then` 照綁.
  - 不提供者一律略過,不拋錯、不呼叫 `opt.error`,不算名單失敗.
- 盤點:`git grep -n "bindFuncs(\|notify(fError" src/WComorSocketioClient.mjs`(`bindFuncs(` 2 處:宣告與呼叫;`notify(fError` 2 處:`notifyNoFuncs` 內與 `notifyError` 內) ; `git grep -n "lodash-es/set" src`(應為 0) ; `git grep -n "Object.defineProperty(o, key" src`(1 處,以 `!has(o, [key])` 為前提)
- 判準:已套.測試:〈C6〉、client-guard〈取得函數名單失敗〉、client-bind(15 種名單之全部排列、各層為一般物件、不留空上層〔584 種路徑之列舉〕、非字串〔含包裝物件〕與過長之名稱、其他物件不受影響〔子行程〕).

### R22 請求目標不含路徑者一律回 400
- 規則:`refuseNoPath` 以 `onRequest` 擴充註冊,自建與外部伺服器皆註冊:回覆為 HTTP 400 與 `{ output: { err: 'bad request' }, reject: true }`,不交給 hapi 查路由;其餘請求一律放行,不影響外部伺服器之其他路由.請求目標為 `http://主機` 形式者視為路徑 `/`,照常放行.
- 盤點:`git grep -n "refuseNoPath" src/WComorSocketioServer.mjs`(宣告 1、註冊 1)
- 判準:已套.測試:guard〈請求目標不含路徑〉(伺服器置於子行程).

### R23 使用者端所檢查之主機與實際連線之主機須為同一個
- 規則:`readUrl` 把 `opt.url` 拆為協定、主機、埠、其餘部分,主機以 `new URL()` 解析,`new SocketIOClient` 只收由解析後之主機重新組出之網址,不收使用端之原字串.why:socket.io-client 自行解析網址,於 Node.js 其長輪詢與 WebSocket 又各用一份網址解析,對部分主機會截斷;逐一列舉會被截斷之字元必有遺漏.
- 收下者(其餘以 R13 之訊息拒絕):

| 部分 | 收下 | 交出時 |
|---|---|---|
| 形式 | 〔協定://主機〕,其後可接 `:埠`,再後為路徑、查詢參數與 `#`;去頭尾空白後任何一處皆不含空白或控制字元(最先對所寫之原字串判定,早於解析) | 頭尾空白去除 |
| 協定 | `http`、`https`、`ws`、`wss`,不分大小寫 | 轉為小寫(socket.io-client 只認小寫) |
| 主機 | 解析後只含英數、`-`、`_`、`.`,或為方括號內之 IPv6 位址;總長不逾 253、各段不逾 63 | 解析後之形式(其他語文之名稱為 `xn--` 形式) |
| 埠 | 不寫,或 1 至 65535 | 十進位數字 |
| 使用者名稱與密碼 | `/`、`\`、`?`、`#` 須以百分比編碼(未編碼者即為主機段之結束,依其餘部分判定),其餘不限 | 略去(socket.io-client 本來就不使用) |
| 路徑 | 空或 `/`;以所寫者判定,不先解析,故 `//`、`/./`、`/%2f` 等皆屬其他路徑而拒絕 | 照所寫 |
| 查詢參數與 `#` | 任何內容;惟查詢參數無法解碼或編碼(不成對之 `%`、孤立代理碼元)與全長逾 8000 字元者,由 socket.io-client 於建立連線物件時拋錯,同以固定訊息拒絕而不連線 | 其內之 `[`、`]` 改為百分號編碼:socket.io-client 以全字串之第一個 `[` 與 `]` 判定 IPv6 主機,原樣交出會截斷主機;查詢參數由其解碼,伺服器端收到者不變 |

- 不收其他路徑之 why:socket.io 把網址之路徑當成命名空間,本套件之伺服器只有根命名空間,連上後得 `Invalid namespace` 而不再重連,永遠無法使用,而未給 `opt.error` 者看不出原因.反向代理之子路徑用使用者端之 `ioSettings.path` 與伺服器端之 `pathPolling`.
- 相對網址:只於瀏覽器可用,以 `/` 開頭者以頁面之協定與主機補全後,依上表同一規則判定,故可用者為 `/`、`//主機:埠`、`//主機:埠/`,及其後接查詢參數或 `#` 者;`/` 後為反斜線、定位或換行字元而瀏覽器會解讀為另一個主機者(如 `/\主機`),因不是空或 `/` 之路徑而拒絕.Node.js 沒有頁面網址,一律拒絕.漏寫協定者(`localhost:8080`)於兩種環境皆拒絕:與寫錯協定者(`ftp://主機`)無法以同一規則區分.
- `ioSettings.path` 由 socket.io-client 直接接於主機與埠之後,不以 `/` 起首者會變成另一個主機或無效之網址,故於建立連線物件處以 `ERR_CONNECT` 拒絕,不代為補上;`undefined`、`null` 與空字串視為未給(取 socket.io 之預設),字串物件同字串判定,其餘非字串者同樣拒絕.
- `ioSettings.retries` 固定為 0,給了 0 以外之值者(含 `NaN`、`false`、空字串;`undefined` 與 `null` 為未給)以 `rd.warn` 提示一次(`debug` 為 `true` 時):socket.io-client 之重送與本套件之回覆方式(R10)不相容;`ackTimeout` 因此沒有作用.
- `ioSettings.autoConnect` 固定為 `true`,給了 `true` 以外之值者(`undefined` 與 `null` 為未給)以 `rd.warn` 提示一次(`debug` 為 `true` 時):本套件沒有另行開始連線之方法,給 `false` 者永不連線、沒有任何通知、建構之 Promise 不落定.socket.io-client 對同一主機共用一個 Manager,是否自動連線以先建立者之設定為準,故建立連線物件後 `ioc.active` 為 `false` 者另呼叫 `ioc.connect()`(應用端自己先以 `autoConnect: false` 連往同一主機之其他命名空間者);只使本套件之 Socket 連線,不及於應用端者.
- 盤點:`git grep -n "settings\.path\|settings\.retries\|settings\.autoConnect\|ioc\.connect(" src`(8 列:讀取、刪除、寫回 `path`,判定與固定 `retries`、`autoConnect`,`ioc.connect()` 1 處) ; `git grep -n "readUrl(\|new URL(\|new SocketIOClient(\|location" src/WComorSocketioClient.mjs`(`readUrl(` 為宣告 1、呼叫 1;`new URL(` 1 處;`new SocketIOClient(` 1 處,其引數為 `readUrl` 之結果)
- 判準:已套.測試:client-url(不可用之網址 12 組,含 18 種路徑、各種寫法所交出之網址與兩種傳輸實際連線之主機與埠、隨機拼接 10000 筆與標準解析相同且收下者之路徑皆為空或 `/`、空白與控制字元於各部分、帳密內之四種字元、查詢參數原樣送達、IPv6 實際連上〔本機無 IPv6 迴路者以固定理由略過〕、以 socket.io-client 之瀏覽器建置檔加替身 `XMLHttpRequest` 與 `WebSocket` 執行者〔子行程〕)、client-iosettings(`path` 之各種值、`retries` 固定為 0、`autoConnect` 固定為 `true`、共用 Manager 者照常連線).
- socket.io-client 升版時須重跑 client-url:其解析方式改變者於此轉紅.

### R24 使用者端之回呼一律經 `notify` 呼叫,關閉後不再通知
- 規則:四個回呼一律經 `notify(fn, ...args)` 呼叫:先判 `closed`,已關閉者不通知,再交 `callUser`;不逐處各判,以免漏判.`open`、`close`、`error`、`reconn` 拋錯者,於下一輪事件迴圈原樣拋出同一個物件(Node.js 預設仍結束行程),不打斷本套件之重連、取得名單與各呼叫之落定;不吞掉、不改以他物件拋出.`callUser(fn, ...args)` 為同族四套件同一份,修改須四者同改.呼叫回呼之後才進行之步驟須再判 `closed`:回呼內可呼叫 `close()`,其後不再有任何回呼與重連.
- 盤點:`git grep -n "callUser(\|notify(\|fOpen\|fClose\|fError\|fReconn" src/WComorSocketioClient.mjs`(`callUser(` 為宣告 1、`notify` 內 1;`notify(` 為宣告 1、站點 5:`open`、`close`、`reconn`、`notifyNoFuncs` 內、`notifyError` 內;四個回呼變數除讀取處與 `notifyNoFuncs` 內判定 `fError === null` 一處外,只作為 `notify` 之引數)
- 判準:已套.測試:callback(五個站點 × 拋錯、關閉、關閉後拋錯〔子行程〕;案名與判準四套件一致)、close-reentry(通知前一刻才關閉者不通知).

### R25 只收文字訊息(伺服器端)
- 規則:兩端只以文字訊息溝通.`onEngine` 於 engine.io 連線之 `packet` 事件判定,早於 socket.io 之解析:內容不是文字者,以及宣告帶有二進位附件之文字(socket.io 之封包類型 5 與 6),以 `conn.close(true)` 中斷該連線,該則與其後者皆不解析、不驗證、不回覆,他連線不受影響.掛於 `io.engine` 之 `connection`,不掛於 `io` 之 `connect`:後者於使用者端加入命名空間後才觸發,未加入者即不適用本規則;並於 `io.on('connect', …)` 之前掛上,使每條連線自第一則起即適用.
- 盤點:`git grep -n "onEngine" src/WComorSocketioServer.mjs`(非註解者:宣告 1、註冊 1)
- 判準:已套.測試:guard〈只收文字訊息, 收到二進位者中斷該連線〉(三種傳輸 × 六種形式,三種傳輸各驗只建立底層連線而未加入命名空間者,另驗不累計).socket.io 升版時須重跑.

### R26 `getFuncs` 為保留名稱
- 規則:使用者端以 `getFuncs` 取得函數名單.`opt.funcs` 內有同名之函數者不列入名單(不傳給 `filterFuncs`,亦不可呼叫),建立時經 `diag` 輸出恰一次固定提示(`reason` 為 `reservedName`,時機與形式同 R19),不拒絕啟動,其餘函數照常.
- 盤點:`git grep -n "getFuncs" src`(非註解者 5 處:使用者端取得名單 1;伺服器端判定有無、去除、提示、回覆名單各 1)
- 判準:已套.測試:transfer〈保留名稱getFuncs〉.

### R27 連線永久終止時,建構之 Promise 須落定
- 規則(四套件同一段):連線已永久終止(不會再自動重連)而名單尚未取得者,建構之 Promise 以 `code` 為 `W_COMOR_DISCONNECTED` 之 Error reject,訊息為固定詞彙,不含網址與 token;已取得名單者不受影響;已呼叫 `close` 者(含於 `opt.close`、`opt.error` 內呼叫者)維持不落定;`opt.close`、`opt.error` 之通知次數與先後不因此改變.名單被拒而連線仍在或仍會重連者不屬之:維持其通知與其後之重試,Promise 不落定(伺服器端可能稍後才可用,改為 reject 會使原可自行恢復者失敗).
- 本套件之站點:`giveUp` 為唯一出口,呼叫處 4 處:重連次數用盡、中斷而不再重連(不自動重連,或伺服器端主動中斷)、被伺服器端拒絕、不自動重連而連不上;各呼叫處不自行 reject.各次之訊息見 R8.
- reject 延後一個微任務並於其時再判 `closed`:名單與中斷可於同一批封包先後送達,其時名單之 resolve 尚未執行,立即 reject 會使原可取得名單者失敗;延後亦使於 `opt.close`、`opt.error` 內呼叫 `close` 者不落定.
- 盤點:`git grep -n "giveUp(\|pm\.reject(" src/WComorSocketioClient.mjs`(`giveUp(` 為宣告 1、呼叫 4;`pm.reject(` 3 處:`opt` 或三個選項無效、無法建立連線物件、`giveUp` 內)
- 判準:已套.測試:nofuncs〈R27〉(各種永久終止 × 名單已取得或未取得 × 先關閉、於 `opt.close` 或 `opt.error` 內關閉、其後關閉).

### R28 沒有可用之 `opt.error` 而取得名單失敗者之提示
- 規則(四套件同一段):取得函數名單失敗一律經 `notifyNoFuncs(err)` 一處處理:已關閉者不做任何事;沒有可用之 `opt.error`(未給或給了而無效,即 `fError` 為 `null`)者先提示,再通知 `opt.error`.提示以 `rd.warn('error', 'a function to receive why the function list can not be obtained', 'none')` 輸出:只於 `opt.debug` 恰為 `true` 時輸出,每個行程一次(由 `rd.warn` 去除重複),訊息為固定詞彙,不含對端之文字、網址與 token.`opt.error` 給了而無效者,讀取選項時另有一則無效值之提示.未給 `opt.error` 又未開 `opt.debug` 者看不出原因.名單尚未取得時之連線失敗(連不上、握手或連線被拒)亦為取得名單失敗,同經此處;連線與取名單分開之套件(`w-comor-socketio`、`w-comor-mqtt`、`w-comor-websocket`)以同一份 `notifyError(err)` 依 `gotFuncs`(是否已取得過名單)判定:已取得者之重連失敗只通知 `opt.error`,不提示.只有中斷而沒有錯誤者不屬之,不提示.函數名、變數名、鍵與字樣四套件相同,修改須四者同改.
- 盤點:`git grep -n "notifyNoFuncs(\|notifyError(\|gotFuncs\|fError === null" src/WComorSocketioClient.mjs`(`notifyNoFuncs(` 為宣告 1、呼叫 2:名單失敗之 `.catch`、`notifyError` 內;`notifyError(` 為宣告 1、呼叫 1:`connect_error`;`gotFuncs` 3 處:宣告、取得名單處設定、`notifyError` 內判定;`fError === null` 1 處)
- 判準:已套.測試:nofuncs〈R28〉(`debug` 為真、假、未給 × `opt.error` 有效、未給、無效 × 失敗一次、多次;連線失敗之各種原因;名單已取得後之重連失敗、只有中斷者不提示).

### R29 下層傳輸套件之最低版本
- 規則:`engine.io`、`ws` 雖不由 `src` 匯入,仍列為本套件之 `dependencies`,下限為 `engine.io` 6.6.13、`ws` 8.23.4:使用端更新本套件時一併取得此版以上,不受其鎖定檔內之舊版影響.升級請求中途斷線時,服務照常.不得以「沒有匯入」為由移除;socket.io 升版而其所需之版本已高於此下限者,下限隨之提高.
- 盤點:`npm ls engine.io ws`(各只有一個版本,且不低於下限);`git grep -n "engine.io\|\"ws\"" package.json`(2 處)
- 判準:已套.測試:upgrade-abort〈R29〉(以子行程起伺服器,非服務路徑與服務路徑之升級請求各中途斷線,其後之一般請求照常得到回應;另驗 `package.json` 之下限).

### 已知限制

- 連線本身不驗證,只於每則訊息驗證:未驗證之連線可一直連著,每則訊息至多收下 `opt.maxMessageBytes` 才驗證.連線時即驗證屬協定變更,另立一項.
- JSON 之元素數與深度沒有獨立上限,只由 `opt.maxMessageBytes` 間接限制,另立一項.
- 連線數不設上限,`opt.funcs` 之函數不設時限.
- 同步執行中之檢查函數無法中斷,時限對其無效;逾時之非同步檢查仍在背景跑完;尚未到期之檢查會使行程多存活至該時限(`close` 不取消).
- 使用方自己以 `{ code: 'TIMEOUT' }` 拒絕檢查者會記成逾時,只影響標籤.
- 使用方以 `{ reason: 'cancelled' }` 形狀之物件拒絕檢查者,wsemi 之包裝不保留其訊息,回報之第 3 引數為空字串;拒絕本身不受影響.
- 檢查失敗每次各記一筆,不合併.

- 對函數名稱 `getFuncs` 之回覆由本套件之伺服器端產生;自寫伺服器端者其 `output` 須為 `{ sys: 'sys', funcs: <陣列> }`(R21),否則使用者端視為名單失敗.
- 關閉或啟動失敗後,外部伺服器上所註冊之 `onRequest` 擴充(R22)與 `request` 監聽仍在:前者只對不含路徑之請求作用,後者使原路徑之長輪詢得 403、WebSocket 得 400.
- 使用者端 `opt.ioSettings` 之內層鍵只處理 `path`、`retries` 與 `autoConnect`(R23),其餘由 socket.io-client 解讀.
- `opt.debug` 為 `true` 時之警告不含 `debug`、`funLog`、`logDetail` 三鍵本身無效者(取預設而不警告).
- 使用者端之回呼回傳被拒絕之 Promise 者,不由本套件攔下,為使用端未處理之 rejection.
- 函數名稱之各段若為 `then` 而不在最上層(如 `a.then`)則照綁:使用端不可把 `wo.a` 直接交給 `await` 或由 Promise 回傳.
- 名單失敗與連線失敗之原因只經 `opt.error` 通知;未給 `opt.error` 又未開 `opt.debug` 者看不出原因(R28).
- 不支援延後連線(`ioSettings.autoConnect`,R23):要延後者由使用方延後建立使用者端.
- 函數只收到 `input`,不知道呼叫者是誰;`opt.filterFuncs` 限制的是能呼叫哪些函數,不是能動哪些資料.
- `port` 給 `0` 時,`onClientChange` 之第 2 引數為呼叫端之原物件,其 `port` 仍為 `0`.

## 2. 破壞性變更紀錄

- 晚於 1.0.107:見 README〈Breaking changes (after 1.0.107)〉.要點:連線已永久終止而尚未取得名單者,建構之 Promise 由永不落定改為 reject(R27).
- 1.0.107:見 README〈Breaking changes (after 1.0.106)〉.兩端須同時升級.要點:驗證不通過與找不到函數改為 reject;驗證結果須恰為 `true`;檢查函數有時限;`filterFuncs` 之錯誤改固定訊息;伺服器端回傳 Promise,選項無效與啟動失敗改為 reject;`serverHapi` 之檢查加嚴;`opt.funcs` 不收類別實例;回覆只含三鍵;非 JSON 訊息不回覆;`funLog` 之引數;使用者端 `url`、`ioSettings` 無效即拒,訊息改固定詞彙;`opt.url` 須為〔協定://主機〕且主機為可用者,其後只可接 `/`、查詢參數與 `#`(R23);函數名稱以路徑解讀,`then` 不提供,各層皆為一般物件(R21);`opt.serverHapi` 讀取即拋錯者改為拒絕;收到二進位者中斷該連線(R25);不再供應 socket.io 自帶之使用者端檔案(R20);`ioSettings.path` 須為以 `/` 起首之字串(R23);不再提供 `/web.html` 與兩個使用者端檔案之路由(R20);`ioSettings.retries` 不支援(R23);`opt.url` 不可含空白或控制字元(R23);輸入無法傳輸者 reject(R15);不完整之回覆使該次呼叫 reject(R8);`getFuncs` 為保留名稱(R26);`opt.funcs` 讀不到者拒絕(R5).
- 1.0.106:見 README〈Breaking changes (after 1.0.105)〉.要點:函數拒絕或拋錯之回覆改以 `cvErr` 產生;回傳值無法傳輸者改回拒絕;伺服器端 `opt` 之 `undefined`、`null` 取預設;使用者端 `opt.token` 給了而無效、或 `opt` 非一般物件時 reject.
- 1.0.93(2026-12-07 發布;自 1.0.92 起之變更):見 README〈Breaking changes (1.0.93)〉.

## 3. 未做與待辦(規則帳本列為預期而尚未完成者)

- `w-comor-*` 共用內核(檢查函數之呼叫、per-token 名單、execFunction、使用者端之綁定與登記)之抽取:暫不做(主控裁示).
- 使用者端重連後 `wo` 之原地更新(目前重建 `wo` 而已 resolve 之舊物件不更新,其函數仍可呼叫):未做,併入共用內核議題.
- 連線時即驗證、JSON 元素數上限、連線數上限、`opt.funcs` 之時限、函數取得呼叫者身分:各另立一項,本套件尚未做.

## 4. 測試對照

| 測試檔 | 簡稱 | 內容 | 規則 |
|---|---|---|---|
| `test/api-server.test.mjs` | 〈R1〉~〈RP〉 | 遠端訊息、函數名稱、驗證、函數名單、port、opt、外部 hapi、啟動失敗與回報、`cvErr`、無法傳輸之回傳值 | R1~R7、R10~R12、R14、R15 |
| `test/api-client.test.mjs` | 〈C1〉~〈C10〉 | opt 讀取、`opt.token` 與 `opt` 之拒絕、呼叫失敗、斷線與重連、永久斷線與資源清理、`opt.error`、綁定、事件歸屬 | R5、R8、R9、R10、R13、R21 |
| `test/api-server-guard.test.mjs` | guard | 驗證與過濾之判定與時限、提示、診斷出口、回覆欄位、訊息解析、`opt.funcs`、大小上限、只收文字訊息、路由、被拒之呼叫、不含路徑之請求 | R1~R7、R12、R16、R18~R20、R22、R25 |
| `test/api-client-guard.test.mjs` | client-guard | 連線目標、首次建立連線、名單失敗、送出與遠端錯誤之詞彙、斷線與被拒絕後之處置、回覆之 `_id` | R6、R8、R13、R16、R21 |
| `test/api-client-url.test.mjs` | client-url | `opt.url` 之檢查與重新組出、`ioSettings.path`、兩種傳輸實際連線之主機、IPv6、瀏覽器建置檔 | R13、R23 |
| `test/api-client-bind.test.mjs` | client-bind | 函數名單之綁定:次序無關、不提供之名稱、其他物件不受影響 | R21 |
| `test/api-close.test.mjs` | close | 啟動之結果與紀錄、`host` 與 port 0、兩端之關閉、序列化途中關閉、外部伺服器之卸下與重建 | R5、R8、R11、R17 |
| `test/api-close-reentry.test.mjs` | close-reentry | 兩端重入關閉得同一個 Promise 而動作恰一次、於 `onClientChange` 內關閉、自建伺服器停止之時限與等待、底層連線關閉之等待、交握途中關閉、外部伺服器之監聽數、緩衝與所掛監聽之清除、通知前一刻關閉 | R17、R24 |
| `test/api-transfer.test.mjs` | transfer | 輸入與結果之傳輸(序列化次數、無法傳輸者)、不完整之回覆、保留名稱、讀不到之 `opt.funcs`、`filterFuncs` 結果之讀取、大型回覆 | R4、R5、R8、R15、R18、R26 |
| `test/api-client-iosettings.test.mjs` | client-iosettings | `ioSettings.path` 之各種值、`retries` 固定為 0 與 `autoConnect` 固定為 `true` 及其提示 | R23 |
| `test/unit-util.test.mjs` | unit-util | `packField`、`packReply`、`genClose` | R7、R15、R17 |
| `test/api-nofuncs.test.mjs` | nofuncs | 尚未取得名單而連線永久終止時建構之 Promise 之落定、名單失敗與連線失敗之提示 | R8、R21、R27、R28 |
| `test/api-callback.test.mjs` | callback | 使用者端之回呼拋錯,與於回呼內關閉 | R24 |
| `test/api-upgradeAbort.test.mjs` | upgrade-abort | 升級請求中途斷線時服務照常、下層傳輸套件之最低版本 | R29 |
| `test/all.test.mjs` | — | 既有占位測試 | — |
| `test/tools/comorSocketioTools.mjs` | 輔助 | 本機伺服器、`Hapi.server` 之記錄替身與失敗替身、占埠、收集器、原生 socket.io 使用者端、夾具伺服器、使用者端內部狀態攔截器 | — |
| `test/tools/caseHelper.mjs` | 輔助 | 一案之收尾與未處理 rejection 之斷言(`tt`、`defer`)、兩端之建立、使用者端拒絕選項之斷言(`assertRefused`)、交握 | — |
| `test/tools/runChild.mjs`、`bindHelper.mjs`、`browserChild.mjs`、`callbackChild.mjs`、`upgradeAbortChild.mjs` | 輔助 | 執行子行程並取其回報;起伺服器並送出中途斷線之升級請求;可更換名單之夾具與內建物件之比對;以瀏覽器建置檔加替身回報實際開啟之網址;各回呼拋錯與關閉之情形及所浮現之例外 | — |
| `test/tools/netGuard.mjs` | 輔助 | 擋下非本機之連線、對預設網址之連線與非本機之監聽 | — |
| `test/tools/noPathHelper.mjs`、`closeHelper.mjs`、`nsFuncs.mjs` | 輔助 | 子行程內之伺服器與關閉;模組命名空間之函數 | — |

- 改動範圍 → 測試:改 `src/` 任一檔皆跑全部(無 e2e;除 unit-util 外皆為 api 層).
- 執行:`npm test`(`mocha --parallel "test/*.test.mjs"`);單檔(非平行)時加 `--no-parallel`,各檔皆須不加 `--exit` 而自行結束(不結束者即有未關閉之使用者端或伺服器,於該案內關閉).
- 埠:被測伺服器一律 port 0 並只綁 `127.0.0.1`;夾具伺服器自 8651、8751、8851、8901、8951 起取可用埠;預設之 `port`、`url`、`host` 以記錄替身斷言,不實際使用.
