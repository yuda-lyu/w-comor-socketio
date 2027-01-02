# 規則帳本:伺服器端

本檔為 `rulebook.md` 之分冊(2026-12-30 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

以下各條原在 〈§1 規則〉 之下.

### R1 遠端訊息須為JSON物件才處理(伺服器端)
- 規則:`client.on('message')` 以 `w-comor-core` 之 `parseRequest` 解析,只處理 `state` 為 `'ok'` 者;無法解析者與非物件(`'invalid'`)一律不回覆、不驗證、不記錄;元素數超過上限者(`'tooMany'`)見 R33.
- 盤點:`git grep -n "parseRequest(\|j2o(" src`(`parseRequest(` 1 處:伺服器端;`j2o(` 1 處:使用者端解析回覆)
- 站點:伺服器端 message 入口 1 處;使用者端 `fMessage` 對回覆以 `get` 取值,不依賴物件檢測(`get` 對任何值皆安全).
- 判準:已套.測試:〈R1〉、guard〈回覆欄位與訊息之解析〉.

### R2 execFunction 不得產生未處理之rejection,函數名稱須為字串,回覆另組新物件
- 規則:請求之執行只由 `w-comor-core` 之 `execute(req)` 進行,依序為驗證、取得名單、判定函數名稱、取得呼叫者(R34)、執行,只會 resolve;回覆由 `packReply(_id, reply)` 另組,不以請求物件為底,故請求之 `token`、`func`、`input` 與多餘鍵不會送回,請求所帶之 `reject` 亦不沿用.函數名稱須為非空字串,且同時為建立時取得之函數(R30)與該 token 之名單所含.呼叫處另接 `.catch` 交 `report('execFunction', …)` 為最後一道.
- 盤點:`git grep -n "execute(\|packReply(" src/WComorSocketioServer.mjs`(非註解者 `execute(` 1、`packReply(` 2)
- 判準:已套.測試:〈R2〉〈R3〉〈R4〉、guard〈回覆欄位與訊息之解析〉、api-core.

### R3 驗證函數恰為 `true` 才通過,且有時限
- 規則:`opt.authenticate` 之結果(直接回傳或 Promise 之 resolve 值)恰為 `true` 才通過,其餘一律不通過;不以真假值判定.由 `w-comor-core` 之 `verify(token)` 執行,只會 resolve 為 `'pass'`、`'refuse'`、`'timeout'`,時限為 `opt.checkTimeoutMs`(預設 10000,每次各別計時).連線時執行一次(R35),其後每則請求由 `execute` 各執行一次,兩處同一函數.`true`、`false` 不留紀錄;拋錯、reject、逾時、非布林之結果每次各回報一筆(R12);是否逾時只由本套件之計時判定,檢查函數自己以 `{ code: 'TIMEOUT' }` 拒絕者不記為逾時.未給則全部通過並提示(R19).
- 盤點:`git grep -n "verify(" src/WComorSocketioServer.mjs`(1 處:連線時;每則請求者在 `execute` 內)
- 判準:已套.測試:〈R3〉、api-core、api-auth、guard〈authenticate: 恰為true才通過, 且有時限〉(15 種結果 × 直接回傳與 Promise,另加永不完成、拒絕值之形狀、`checkTimeoutMs` 之有效與無效值).

### R4 函數名單依token計算並於呼叫時驗證,失敗只回固定訊息
- 規則:名單由 `w-comor-core` 之 `execute` 於每次呼叫對該 token 計算(時限同 R3),傳給 `filterFuncs` 者為複本,結果須為陣列並與建立時取得之函數取交集(次序與重複者維持),不呼叫該陣列自身之方法;呼叫函數時兩者皆須含該名稱.拋錯、reject、逾時、結果非陣列、讀取其元素即拋錯者回 `null`,該次呼叫以 `can not filter functions` 失敗而函數不執行,原因只於伺服器端回報(R12):`filterFuncs` 屬伺服器自己之設定,其錯誤文字不送給使用者端.驗證不通過者不呼叫 `filterFuncs`.
- 盤點:`git grep -n "filterFuncs(\|getAllowedFuncs" src`(非註解者應為 0:本套件不自行過濾)
- 判準:已套.測試:〈R4〉、guard〈filterFuncs: 失敗只回固定訊息, 且有時限〉、funcs(次序與重複、300 組隨機結果).

### R7 伺服器端回覆須必達
- 規則:回覆之字串一律由 `packReply(_id, reply)`(取自 `w-comor-core`)產生.回覆序列化失敗時改送帶 `_id` 之 `can not serialize output`;`_id` 本身亦無法再序列化時改送不帶 `_id` 者,使每則請求皆有回覆且 `send` 永不拋錯.備援之回覆不得依賴任何未經確認可序列化之遠端值.函數回 `undefined` 時回覆不帶 `output`,使用者端得 `undefined`;回 `null` 者照帶 `null`;回傳值序列化後整個消失者依 R15.送出拋錯者回報(R12,`reason` 為 `send`).不回覆者只有無法解析之訊息(R1)與看不出是哪一次呼叫之元素數超過上限者(R33).
- 盤點:`git grep -n "JSON\.stringify(" src`(非註解者應為 0) ; `git grep -n "send(packReply(" src/WComorSocketioServer.mjs`(2 處)
- 判準:已套.測試:〈R6〉〈R15〉、api-core、guard〈回覆欄位與訊息之解析〉〈診斷出口〉.

### R11 外部 serverHapi 之生命週期
- 規則:`isHapiServer` 只檢查本服務會用到者(`start`、`ext`、`listener.listen`、`listener.listeners` 皆為函數).於建構當下(第一個 `await` 之前)即掛上 socket.io,於其尚未啟動時代為 `start()`,不加任何路由.掛上後之任何失敗,先 `unmount` 再以原錯誤 reject,不留下使用方無從關閉之服務.本服務不停止外部伺服器.呼叫端自行啟動須先於建立本服務完成.
- 盤點:`git grep -n "serverHapi\|unmount()" src/WComorSocketioServer.mjs`
- 判準:已套.測試:〈RN8〉、close〈伺服器端: 啟動〉〈伺服器端: close〉.

### R12 診斷出口(伺服器端)
- 規則:執行期失敗不得成為未處理之 rejection 或未捕捉之例外,亦不得影響連線與請求;一律經唯一出口 `report(reason, what, err)`(取自 `w-comor-core`),以 `wsemi` 之 `getDiag` 輸出,不依賴 `opt.debug`.`opt.funLog` 為函數時得 `(標籤, { fn, reason, errType, errCode? }, 遮憑證後之錯誤)`,否則 `console.warn(標籤, 第 2 引數)`;`opt.logDetail` 恰為 `true` 時改以遮憑證後之錯誤作為 `console.warn` 之第 2 引數.標籤為固定詞彙;第 1、2 引數不含錯誤訊息、stack 與請求內容(第 3 引數與 `logDetail` 之輸出含錯誤訊息文字).不把 `opt` 直接交給 `getDiag`(會讀到繼承鍵).

| `reason` | 標籤(前綴 `[<tag>] `) | 站點 |
|---|---|---|
| `authenticate` | `authenticate failed`、`authenticate (timeout) failed`、`authenticate (result is not a boolean) failed` | core `verify` |
| `filterFuncs` | `filterFuncs failed`、`filterFuncs (timeout) failed`、`filterFuncs (result is not an array) failed` | core `execute` |
| `getUserIdByToken` | `getUserIdByToken failed`、`getUserIdByToken (timeout) failed`、`getUserIdByToken (result is not a non-empty string) failed` | core `execute` |
| `onClientChange` | `onClientChange failed` | core `changeClients` |
| `send` | `send output failed` | `send` |
| `execFunction` | `execFunction failed`、`execFunction (too many elements in message) failed` | message 入口之 `.catch`、core `parseRequest` |
| `noAuthenticate` | 見 R19 | core `notices` |
| `reservedName` | 見 R26 | core `notices` |

- 標籤之 `(timeout)` 只用於逾 `opt.checkTimeoutMs` 者.
- `opt.onClientChange` 之呼叫一律經 `changeClients(clients)`(取自 `w-comor-core`),傳入 `clients` 之複本;不得在他處直接呼叫.拋錯、回傳之 Promise 拒絕、回傳只有 `then` 之物件而拒絕者,每次各留一筆.
- 啟動失敗不在此出口:以回傳之 Promise reject 原錯誤,不另回報(R17).
- `opt` 無效鍵之警告由 `getOptReader` 以 `(msg, { fn, reason, key })` 交同一 `funLog`,兩種形狀並存.
- 盤點:`git grep -n "report(\|notices()\|changeClients(" src/WComorSocketioServer.mjs`(`report(` 2:`send`、`execFunction`;`notices()` 1;`changeClients(` 2:連上、離開) ; `git grep -n "console\." src`(非註解者只有 `Server running at` 1 處)
- 判準:已套.測試:〈RP〉、guard〈診斷出口〉(五個 `reason` × 三種出口)、〈authenticate〉〈filterFuncs〉、api-core(`onClientChange` 之各種失敗)、api-user、api-nodes.

### R14 函數拒絕或拋錯之回覆以 `cvErr` 產生
- 規則:伺服器端對 `opt.funcs` 之函數自身之拒絕或拋錯,由 `w-comor-core` 之 `execute` 以 `wsemi` 之 `cvErr(err)` 產生 `output`,不自寫轉換:憑證遮蔽、函數為 `[Function]`(不輸出原始碼)、`err` 恆為非空字串且永不拋錯、不含 stack;行為規則以 `cvErr` 之 JSDoc 為準(本套件不複寫).不用於 `filterFuncs` 與 `authenticate`(R3、R4).
- 盤點:`git grep -n "cvErr\|String(err" src/WComorSocketioServer.mjs`(非註解者應為 0)
- 判準:已套.測試:〈R2〉〈R14〉.

### R18 單則訊息上限
- 規則:`opt.maxMessageBytes` 傳給 socket.io 之 `maxHttpBufferSize`,預設 1000000,有效範圍 1~2147483647(下層以 32 位元整數處理,超出者會變成不限或極小);無效取預設而不取不限.超過者由傳輸層判定:該則不解析、不驗證、不執行,他連線不受影響.WebSocket 由伺服器中斷該連線;長輪詢由伺服器回 413,伺服器不中斷該連線,本套件之使用者端隨之中斷並依設定重連.皆為下層所定.伺服器端送出之回覆不受此限.以實際傳輸之位元組計,JSON 內之引號與反斜線因跳脫而各多算.只收文字訊息(R25),故上限涵蓋使用者端送來之全部訊息.
- 盤點:`git grep -n "maxMessageBytes\|maxHttpBufferSize" src/WComorSocketioServer.mjs`
- 判準:已套.測試:guard〈單則訊息上限maxMessageBytes〉.

### R19 未設驗證之提示
- 規則:`authenticate` 未給時照舊放行,於全部選項檢查通過後、開始監聽或掛入外部伺服器之前,由 `notices()`(取自 `w-comor-core`)輸出恰一次固定提示(`reason` 為 `noAuthenticate`,無第 3 引數),不受 `opt.debug` 影響.選項無效而 reject 者、給了函數者 0 次;啟動失敗者仍有這一次.
- 盤點:`git grep -n "notices()" src/WComorSocketioServer.mjs`(1 處,於 `readServerOpt` 之後、建立伺服器之前)
- 判準:已套.測試:guard〈未設驗證之提示〉、api-core.

### R20 路由對照
- 規則:本套件不提供任何檔案,自建之 hapi 伺服器沒有任何路由(socket.io 之路徑以外皆回 404),給了 `serverHapi` 時亦不增加.要由同一個埠提供網頁者,由使用方自建 hapi 伺服器加入路由後以 `serverHapi` 給予(`srv.mjs` 為範例).`ioOpt.serveClient` 恆為 `false`,兩者皆不供應 socket.io 自帶之使用者端檔案(該供應不在 hapi 之路由表內,且關閉後仍留在外部伺服器).
- 盤點:`git grep -n "server\.route(\|@hapi/inert" src`(應為 0) ; `git grep -n "serveClient" src`(1 處)
- 判準:已套.測試:guard〈路由對照〉(以 `server.table()` 對照,自建者為空、外部者不增加).

### R22 請求目標不含路徑者一律回 400
- 規則:`refuseNoPath` 以 `onRequest` 擴充註冊,自建與外部伺服器皆註冊:回覆為 HTTP 400 與 `{ output: { err: 'bad request' }, reject: true }`,不交給 hapi 查路由;其餘請求一律放行,不影響外部伺服器之其他路由.請求目標為 `http://主機` 形式者視為路徑 `/`,照常放行.
- 盤點:`git grep -n "refuseNoPath" src/WComorSocketioServer.mjs`(宣告 1、註冊 1)
- 判準:已套.測試:guard〈請求目標不含路徑〉(伺服器置於子行程).

### R25 只收文字訊息(伺服器端)
- 規則:兩端只以文字訊息溝通.`onEngine` 於 engine.io 連線之 `packet` 事件判定,早於 socket.io 之解析:內容不是文字者,以及宣告帶有二進位附件之文字(socket.io 之封包類型 5 與 6),以 `conn.close(true)` 中斷該連線,該則與其後者皆不解析、不驗證、不回覆,他連線不受影響.掛於 `io.engine` 之 `connection`,不掛於 `io` 之 `connect`:後者於使用者端加入命名空間後才觸發,未加入者即不適用本規則;並於 `io.on('connect', …)` 之前掛上,使每條連線自第一則起即適用.
- 盤點:`git grep -n "onEngine" src/WComorSocketioServer.mjs`(非註解者:宣告 1、註冊 1)
- 判準:已套.測試:guard〈只收文字訊息, 收到二進位者中斷該連線〉(三種傳輸 × 六種形式,三種傳輸各驗只建立底層連線而未加入命名空間者,另驗不累計).socket.io 升版時須重跑.

### R26 `getFuncs` 為保留名稱
- 規則:使用者端以 `getFuncs` 取得函數名單.`opt.funcs` 內有同名之函數者不列入名單(不傳給 `filterFuncs`,亦不可呼叫),建立時由 `notices()` 輸出恰一次固定提示(`reason` 為 `reservedName`,時機與形式同 R19),不拒絕啟動,其餘函數照常.
- 盤點:`git grep -n "getFuncs" src`(非註解者 1 處:使用者端取得名單;伺服器端之處置在 `w-comor-core`)
- 判準:已套.測試:transfer〈保留名稱getFuncs〉.

### R30 函數名單與函數本體於建立時取一次
- 規則:`w-comor-core` 之 `readServerOpt` 由 `opt.funcs` 之自有可列舉成員取其為函數者一次建立 `fns`(`Map`,名稱 → 函數;空字串之名稱無法被呼叫,不列入),其後之名單、可呼叫之判定與所執行之函數皆取自該處:建立後增加、刪除、改寫 `opt.funcs` 之成員者不影響已建立之服務,以存取器給之成員只讀一次.`this` 為所給之 `opt.funcs` 本身.
- 盤點:`git grep -n "funcs\b" src/WComorSocketioServer.mjs`(非註解者應為 0:本套件不自行讀取)
- 判準:已套.測試:funcs 全檔、guard〈opt.funcs須為一般物件〉.

### R33 單則訊息之元素數上限
- 規則(四套件同一規則):`opt.maxNodes` 為單則訊息之元素數上限,元素數為字串以外之 `{`、`[`、`,` 之個數;預設 5000000,未給或不是正整數者取預設而不取不限(`debug` 為 `true` 時提示).超過者於解析之前即判定,不解析、不驗證、不執行:看得出是哪一次呼叫者以 `too many elements in message` 回覆該次呼叫並帶 `reject: true`,使用者端之該次呼叫 reject(`W_COMOR_REMOTE_ERROR`),不重試;看不出者(沒有 `_id` 或 `_id` 不是字串)同無法解析之訊息,不回覆.兩者皆留一筆診斷(`reason` 為 `execFunction`),不含訊息內容.連線不中斷,同一連線之其他呼叫不受影響.呼叫本身(`token`、`_id`、`func`、`input`)計 4 個.
- 盤點:`git grep -n "MSG_TOO_MANY\|'tooMany'" src/WComorSocketioServer.mjs`(匯入 1、判定與回覆各 1)
- 判準:已套.測試:api-nodes(上限皆以小值驗,預設值以選項讀取驗).

### R34 函數得知呼叫者
- 規則(四套件同一規則):`opt.getUserIdByToken(token)` 回傳呼叫者之識別字串,可為同步或 Promise,時限同 R3.未給者函數只收到 `input` 一個引數;給了而非函數者以 `invalid opt.getUserIdByToken: must be a function` 拒絕啟動.於 `authenticate`、`filterFuncs` 與函數名稱之判定之後、執行函數之前執行,每次呼叫皆執行而不快取,取名單(`getFuncs`)與先被拒絕之呼叫不執行.得非空字串者以第 2 引數 `{ userId }` 交給函數,每次為新物件,不含 token;其他結果、拋錯、reject、逾時者不執行函數,以 `can not identify user` 回覆並帶 `reject: true`,留一筆診斷.使用者端於 `input` 自報之 `userId` 不作用.與是否設 `authenticate` 無關,未設驗證之提示(R19)照常.
- 本項只回答「是誰」,能動哪些資料仍由各函數自行判定;README 與 JSDoc 皆寫明.
- 盤點:`git grep -n "getUserIdByToken" src/WComorSocketioServer.mjs`(只見於 JSDoc:讀取在 `readServerOpt`,執行在 `execute`)
- 判準:已套.測試:api-user.

### R35 連線時驗證
- 規則:設了 `opt.authenticate` 者以 `io.use` 於每次加入命名空間時驗證 `handshake.auth.token`(沒有帶者以空字串判定),判定、時限與診斷同 R3.未通過者(含逾時)以 `can not authenticate token` 拒絕,不觸發 `connect`:不列入 `clients`、不通知 `onClientChange`,其後於同一條底層連線送出之訊息不處理.未設 `opt.authenticate` 者不掛上,一律放行.通過後每則請求仍各驗證一次.
- 底層連線至加入命名空間之時限(`connectTimeout`)為 45000 毫秒與 `opt.checkTimeoutMs` 加 5000 毫秒之較大者,至多 2147483647:短於驗證之時限者,連線先被中斷而使用者端得不到拒絕.
- 盤點:`git grep -n "io\.use(\|verifyConn\|connectTimeout" src/WComorSocketioServer.mjs`(非註解者:`io.use(verifyConn)` 1、宣告 1、`connectTimeout` 1)
- 判準:已套.測試:api-auth〈R35〉.
