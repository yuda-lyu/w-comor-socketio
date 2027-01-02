# 規則帳本

本檔為套件設計與開發階段之規則帳本(藍圖),為要求程式碼須長成什麼樣,或由規格產出之測試(項目/說明/流程)有哪些,包含軸、單一擁有者、已知限制、破壞性變更紀錄,以及對應是哪些測試檔案或指令等,由agent自行編列、擴充與維護.當前已做到哪些記於`sgud/state/state.md`.過長時依類型拆為`rulebook_<類型>.md`,本檔只留索引.

## 分冊索引

2026-12-30 起依類型分冊(只搬移,條號、節號、標題與內容不變).他處所引之「rulebook.md 之某條」依下表找到所在之檔.新增時編號續用、寫入所屬分冊,並更新本表.

| 檔 | 內容 | 條號或節 |
|---|---|---|
| `rulebook.md`(本檔) | 總說明、範疇與擁有者、兩端共用之規則(opt 之讀取、固定詞彙、無法傳輸、失敗之表達方式、啟動之結果與關閉、下層套件之最低版本、相依宣告、共用核心之接線)、已知限制、破壞性變更紀錄、未做與待辦、測試對照 | §0 範疇與擁有者、§1 規則、R5、R6、R15～R17、R29、R31、R37、〈已知限制〉、§2 破壞性變更紀錄、§3 未做與待辦、§4 測試對照 |
| `rulebook_server.md` | 伺服器端:遠端訊息須為 JSON 物件、函數執行與回覆、驗證恰為 `true` 且有時限、函數名單依 token、回覆須必達、外部 `serverHapi`、診斷出口、`cvErr`、單則訊息上限、未設驗證之提示、路由對照、無路徑之請求回 400、只收文字訊息、`getFuncs` 為保留名稱、函數於建立時取一次、單則訊息之元素數上限、函數得知呼叫者、連線時驗證 | R1～R4、R7、R11、R12、R14、R18～R20、R22、R25、R26、R30、R33～R35 |
| `rulebook_client.md` | 使用者端:呼叫須必達與錯誤碼、socket.io-client 事件之歸屬、`send` 不帶回呼、`opt.token` 與 `opt.url` 及 `opt.ioSettings` 給了而無效即拒、名單之綁定與失敗通知、所檢查之主機即實際連線之主機、回呼經 `notify`、建構之 Promise 之落定與永久終止後離開連線、沒有可用之 `opt.error` 之提示、連線錯誤不含憑證、連線時帶 token 與被拒後之再連 | R8～R10、R13、R21、R23、R24、R27、R28、R32、R36 |

## 0. 範疇與擁有者

- 本套件為以socket.io溝通前後端並映射函數之RPC套件(`src/WComorSocketioServer.mjs`、`src/WComorSocketioClient.mjs`,兩檔各為單一擁有者;`src/util/` 只有本套件專屬而兩端共用之 `isUrlPath`).四套件共用者取自 `w-comor-core`(R37),本套件不另寫.
- 四套件一致之規則(`w-comor-hapi`、`w-comor-mqtt`、`w-comor-socketio`、`w-comor-websocket`):選項之讀法與固定訊息(R5)、請求之解析與元素數上限(R1、R33)、檢查函數之呼叫與判定(R3、R4)、函數得知呼叫者(R34)、未設驗證之提示(R19)、診斷出口(R12)、回覆封包(R16)、關閉(R17)、函數名單之綁定(R21)、使用者端回呼之呼叫(R24)、輸入與結果之組包(R15)、保留名稱(R26)、函數於建立時取一次與名單之交集(R30)、名單失敗之提示(R28),其實作皆在 `w-comor-core`,要改者改該套件,不於本套件另寫;使用者端之錯誤碼(R8)、網址之解析(R23,其中不收路徑為本套件專屬)、相依宣告(R31)、連線永久終止時建構之 Promise 之落定(R27)由各套件自行實作而規則相同.測試檔 `api-funcs`、`api-json`、`unit-deps` 與 `test/tools/leak.mjs` 之案四套件相同.訊息字樣逐字相同,不自行改寫.
- 不變量:請求欄位為 `token`、`_id`、`func`、`input`;回覆欄位只有 `_id`、`output`,以及沒有正常完成時之 `reject: true`(適用於全部失敗,見 R16);函數之結果為 `undefined` 者回覆沒有 `output`,使用者端得 `undefined`.連線時使用者端以 `handshake.auth.token` 帶 token(R35、R36).兩端須同版,皆晚於 1.0.113,與更早者不互通.

## 1. 規則

本節之 R1～R4、R7～R14、R18～R28、R30、R32～R36 已分冊,所在之檔見〈分冊索引〉.

每條之「盤點」為可重跑之指令(於套件根目錄執行,用 Grep 工具或 `git grep`),「站點」為其全集,「判準」為已套/未套/刻意不套.測試以〈〉標示 `describe` 之名,所在檔見 §4.

### R5 opt 之讀取
- 規則:兩端 opt 於建立時經 `getOptReader` 讀取一次,不寫回呼叫端之 opt,並以 `known` 列出全部鍵(`debug: true` 時未宣告之鍵得提示).`opt` 之 `undefined`、`null` 視為未給,各鍵取預設;給了而非一般物件者以 `invalid opt: must be a readable object` reject.識別、存取控制、綁定位址與連往何處之鍵給了而無效即拒,不取預設,訊息固定、不含傳入之值:
  - 伺服器端:`port`(0~65535,`0` 由系統配發)、`host`、`serverHapi`(假值為未給,讀取即拋錯者同其他無效值而拒絕)、`pathPolling`(須為以 `/` 起首且與以網址解析後相同之路徑〔`isUrlPath`〕,空字串為未給;不符者與任何請求皆不相符,服務啟動而無人能連上;使用者端之 `ioSettings.path` 以同一函數判定,R23)、`authenticate`、`filterFuncs`、`getUserIdByToken`.給了 `serverHapi` 時 `port` 與 `host` 仍檢查,只是不使用.`host` 未給者不傳給 hapi,即監聽全部介面.
  - 使用者端:`token`、`url`、`ioSettings`(R13).
  - 其餘鍵無效者取預設:`checkTimeoutMs`、`maxMessageBytes`、`maxNodes`、`onClientChange`、`open`、`close`、`error`、`reconn`;`funcs` 以 `isPlainObj` 判定(收模組命名空間與原型為 `null` 者,不收類別實例),非一般物件視為未給;讀不到者(讀取 `opt.funcs` 或其成員即拋錯,或取其原型即拋錯如已撤銷之 `Proxy`)以 `invalid opt.funcs: must be a readable object` 拒絕:讀不到不等於沒給.
- 伺服器端之 `port`、`host`、`serverHapi`、`pathPolling` 由本套件讀取,其餘由 `w-comor-core` 之 `readServerOpt(rd, { maxMessageBytes: 1000000 })` 讀取(其預設值只有 `maxMessageBytes` 依套件而異);`known` 為 `SERVER_OPT_KEYS` 加該四鍵.使用者端之 `token` 於每次重新連線時另讀一次(R36),其餘只讀一次.
- 盤點:`git grep -n "rd\.strict\|readServerOpt(\|= rd(" src`(非註解者:伺服器端 `rd.strict` 起首者 4、`readServerOpt(` 1;使用者端 `rd.strict` 起首者 3、`= rd(` 4) ; `git grep -n "opt\.\|opt\[" src`(非註解之讀取點應為 0;`opt` 只整個交給 `getOptReader` 與 `createServerKit`)
- 站點:伺服器端 15 個鍵(port、host、serverHapi、pathPolling、authenticate、filterFuncs、getUserIdByToken、checkTimeoutMs、funcs、maxMessageBytes、maxNodes、onClientChange、debug、funLog、logDetail);使用者端 9 個鍵(url、token、ioSettings、open、close、error、reconn、debug、funLog).
- 判準:已套.測試:〈R7〉〈RA〉〈RD〉〈C1〉〈C9〉、guard〈opt.funcs須為一般物件〉、transfer(讀不到之 `opt.funcs`)、close〈伺服器端: 啟動〉.

### R6 錯誤訊息為固定詞彙,不回顯憑證與輸入
- 規則:伺服器端自身之失敗只回六種固定文字:`can not authenticate token`、`can not filter functions`、`can not find function`、`can not identify user`、`too many elements in message`、`can not serialize output`,不內插 token、函數名稱、input 與原生錯誤文字.函數自身拒絕之訊息由函數作者負責,經 `cvErr` 轉出(R14).使用者端之拒絕訊息亦為固定詞彙(R8),函數名稱取自伺服器端名單,不是輸入值.
- 盤點:`git grep -n "err: \|new Error(" src/WComorSocketioServer.mjs`(3 處:元素數超過上限者回 `MSG_TOO_MANY`、R22 之 `bad request`、連線時驗證不通過之 `can not authenticate token`;其餘固定文字皆在 `w-comor-core`)
- 判準:已套.測試:〈R8〉、guard〈filterFuncs〉、client-guard〈送出失敗之訊息為固定詞彙〉、api-nodes、api-user.

### R15 輸入與結果無法傳輸時以固定詞彙失敗
- 規則:使用者端之輸入與伺服器端之結果皆由 `packField(base, key, v)` 組成訊息字串:值只序列化一次(其 `toJSON` 只執行一次),故所判定者即所送出者.序列化後消失者(函數、類別、Symbol、`toJSON` 回傳 `undefined`)與無法序列化者(BigInt、循環參照、`toJSON` 拋錯)回 `null`:輸入以 `W_COMOR_INVALID_INPUT` 與 `can not serialize input` 失敗而不送出,函數不執行;結果以 `can not serialize output` 失敗(R7).輸入為 `undefined` 或未給者以 `null` 送出;結果為 `undefined` 者回覆不帶 `output`(R7);其餘(含函數屬性之物件、陣列內含函數)不變.不得先另行序列化一次再判定(`toJSON` 可依次數或依鍵回傳不同之值).
- 盤點:`git grep -n "packField(\|packReply(" src`(3 處:使用者端之輸入 1、伺服器端之回覆 2;兩函數取自 `w-comor-core`)
- 判準:已套.測試:〈R15〉、transfer、json、api-core.

### R16 失敗只有一種表達方式
- 規則:凡函數沒有正常完成者,回覆一律帶 `reject: true`,使用者端之呼叫一律 reject;不以成功結果內之 `err` 表示失敗.使用者端不得以 `output.err` 之有無推定被拒:函數可自己回傳 `{ err }`,該呼叫仍 resolve 該物件.既無 `output` 亦無 `reject` 者為成功而值為 `undefined`.伺服器端之失敗由 `w-comor-core` 之 `execute` 與 `packReply` 產生並帶旗標,本套件只另產生元素數超過上限之回覆(R33).
- 盤點:`git grep -n "reject: true" src/WComorSocketioServer.mjs`(非註解者 2 處:元素數超過上限、R22 之 HTTP 回覆)
- 站點:7 處(`execute` 5:驗證不通過、取得名單失敗、找不到函數、取不到呼叫者、函數自身拒絕;`packReply` 1:無法傳輸;本套件 1:元素數超過上限).
- 判準:已套.測試:guard〈被拒之呼叫一律reject〉、client-guard〈對端以reject回覆者必定落定〉,以及 api-server 各固定訊息之案(`assertFail` 同時斷言訊息與旗標).

### R17 啟動之結果與關閉
- 伺服器端:建構(有無 `new` 皆同)回傳 Promise,開始監聽後 resolve `{ port, close }`(`port` 為實際埠);選項無效與啟動失敗皆 reject,不同步拋錯.啟動紀錄之網址取自 hapi 之 `info.uri`,其 IPv6 位址沒有方括號,故補上;其餘原樣輸出.
- 兩端之 `close` 皆由 `genClose(closeCore)`(取自 `w-comor-core`)產生:先記下 Promise 再執行關閉動作,故重複呼叫與重入(伺服器端於 `onClientChange` 內、使用者端於各回呼內)皆得同一個 Promise,關閉動作恰一次;`closeCore` 須為 async 函數.
- 伺服器端 `close()`:執行中之函數會跑完;仍在等候 `authenticate`、`filterFuncs`、`getUserIdByToken` 之請求,通過後仍會執行;仍在等候連線時驗證(R35)者不加入命名空間;兩者之結果皆不送出.外部伺服器於關閉後,連往本服務之長輪詢得 403,WebSocket 得 400.依序:設 `closed`(`allowRequest` 使其後之交握得 403)→ 移除本服務掛於 listener 之 `upgrade`、`close`、`listening` 監聽(以掛上前後之差集取得,只移除本服務所加者;不移除者,同一外部伺服器重建同路徑之服務時 WebSocket 會被舊服務拒絕)→ `io.engine.close()` → 自建者 `server.stop({ timeout: 1000 })`.不用 `io.close()`(會關閉使用方之 http 伺服器)與 `io.disconnectSockets()`(使用者端會視為伺服器端主動中斷而不再重連).交握已通過初檢而於關閉後才建立之底層連線(`io.engine.close()` 時尚不存在),由 `onEngine` 於建立時立即中斷,不加入命名空間,不執行函數.
- 每條連線之 `disconnect` 與 `message` 監聽須於通知 `onClientChange` 之前掛妥:於該通知內關閉者,該連線之離開才會再通知一次,最後一次之 `clients` 為空陣列.
- 使用者端 `close`:掛於建構所回傳之 Promise,先於任何提早返回.依序:設 `closed` → 全部等待者以 `W_COMOR_CLOSED` 失敗 → 清除被拒後再連之計時器(R36)→ 移除自己所掛之監聽 → `ioc.disconnect()` → 清空 `ioc.sendBuffer` → 引擎正在關閉者才等其 `close` 事件,至多 1 秒,其後移除所掛之監聽(使用方另以 socket.io-client 直接連往同主機之其他命名空間而共用同一條連線者不會關閉).其後不觸發任何回呼;尚未取得名單者 Promise 不落定.
- 盤點:`git grep -n "genClose(" src`(兩端各 1) ; `git grep -n "closed\|unmount\|mounts\|detach" src` ; `git grep -n "engine\.\(once\|off\)(" src`(2 處,成對)
- 判準:已套.測試:`test/api-close.test.mjs` 與 `test/api-close-reentry.test.mjs` 全檔、api-auth(被拒而等待再連時關閉).

### R29 下層傳輸套件之最低版本
- 規則:`engine.io`、`ws` 雖不由 `src` 匯入,仍列為本套件之 `dependencies`,下限為 `engine.io` 6.6.13、`ws` 8.23.4:使用端更新本套件時一併取得此版以上,不受其鎖定檔內之舊版影響.升級請求中途斷線時,服務照常.不得以「沒有匯入」為由移除;socket.io 升版而其所需之版本已高於此下限者,下限隨之提高.
- 盤點:`npm ls engine.io ws`(各只有一個版本,且不低於下限);`git grep -n "engine.io\|\"ws\"" package.json`(2 處)
- 判準:已套.測試:upgrade-abort〈R29〉(以子行程起伺服器,非服務路徑與服務路徑之升級請求各中途斷線,其後之一般請求照常得到回應;另驗 `package.json` 之下限).

### R31 相依宣告與實際載入一致
- 規則(四套件同一規則):`src/` 載入之外部套件皆列於 `package.json` 之 `dependencies`,或由所列之自有套件帶入;`dependencies` 所列者皆由 `src/` 載入,不載入而仍須列出者於測試之 `ALLOW` 附理由.現有例外只有 `engine.io` 與 `ws`(以定其最低版本,R29).
- 盤點:測試以 AST 取得全部載入(`import`、`export from`、`import()`、`require()`),不以文字搜尋.
- 判準:已套.測試:unit-deps.

### R37 共用核心之接線
- 規則:`w-comor-core` 已提供者一律取用,不於本套件另寫:伺服器端 `SERVER_OPT_KEYS`、`MSG_TOO_MANY`、`readServerOpt`、`createServerKit`(取其 `notices`、`parseRequest`、`verify`、`execute`、`packReply`、`changeClients`、`report`)、`genClose`;使用者端 `isEncodable`、`bindFuncs`、`genRemoteErr`、`genClose`、`packField`、`createClientNotifier`(取其 `notify`、`notifyNoFuncs`、`notifyError`、`setGotFuncs`).共用函數本身之行為由該套件之測試驗證;本套件之測試驗其每一取用處確有接上:提示之時機與次數、各步驟之先後與次數、連線變更通知之失敗、回覆之組成、選項之拒絕.
- 盤點:`git grep -n "w-comor-core" src`(兩端各匯入 1 處)
- 判準:已套.測試:api-core,以及各規則所列之測試.

### 已知限制

- 訊息之深度沒有獨立上限,只由 `opt.maxNodes`(R33)與 `opt.maxMessageBytes` 間接限制.
- 連線數不設上限,`opt.funcs` 之函數不設時限.
- 已連上者其後 token 失效,連線不因此中斷,由每則請求之驗證拒絕(R3).
- 同步執行中之檢查函數無法中斷,時限對其無效;逾時之非同步檢查仍在背景跑完;尚未到期之檢查會使行程多存活至該時限(`close` 不取消).

- 使用方以 `{ reason: 'cancelled' }` 形狀之物件拒絕檢查者,wsemi 之包裝不保留其訊息,回報之第 3 引數為空字串;拒絕本身不受影響.
- 檢查失敗每次各記一筆,不合併.

- 對函數名稱 `getFuncs` 之回覆由本套件之伺服器端產生;自寫伺服器端者其 `output` 須為 `{ sys: 'sys', funcs: <陣列> }`(R21),否則使用者端視為名單失敗.
- 關閉或啟動失敗後,外部伺服器上所註冊之 `onRequest` 擴充(R22)與 `request` 監聽仍在:前者只對不含路徑之請求作用,後者使原路徑之長輪詢得 403、WebSocket 得 400.
- 使用者端 `opt.ioSettings` 之內層鍵只處理 `path`、`retries`、`autoConnect`、`forceNew`(R23)與 `auth`(R36),其餘由 socket.io-client 解讀.
- `opt.debug` 為 `true` 時之警告不含 `debug`、`funLog`、`logDetail` 三鍵本身無效者(取預設而不警告).
- 使用者端之回呼回傳被拒絕之 Promise 者,不由本套件攔下,為使用端未處理之 rejection.
- 函數名稱之各段若為 `then`、`toJSON` 而不在最上層(如 `a.then`、`a.toJSON`)則照綁:使用端不可把 `wo.a` 直接交給 `await`、由 Promise 回傳或交給 `JSON.stringify`.
- 路徑含 `|` 或 `'` 而未編碼者通過檢查(與以網址解析後相同),經 WebSocket 可用,於 Node.js 經長輪詢則連不上;須以百分比編碼書寫(README 已寫明).
- 應用端以 `forceNew: false` 與其他 socket.io 使用者端共用連線者,先建立者之設定決定該連線之重連與傳輸.
- 名單失敗與連線失敗之原因只經 `opt.error` 通知;未給 `opt.error` 又未開 `opt.debug` 者看不出原因(R28).
- 不支援延後連線(`ioSettings.autoConnect`,R23):要延後者由使用方延後建立使用者端.
- `opt.filterFuncs` 限制的是能呼叫哪些函數,`opt.getUserIdByToken` 只告知函數呼叫者是誰(R34),能動哪些資料仍由各函數自行判定.
- `port` 給 `0` 時,`onClientChange` 之第 2 引數為呼叫端之原物件,其 `port` 仍為 `0`.

## 2. 破壞性變更紀錄

- 晚於 1.0.113:見 README〈Breaking changes (after 1.0.113)〉.要點:兩端須同版;設了 `authenticate` 者於連線時即驗證,未通過者不建立連線(R35),使用者端自行再連(R36);函數回傳 `undefined` 者使用者端得 `undefined`,原為 `null`(R7);`opt.error` 收到之連線錯誤一律另組,只帶所列之鍵(R32).
- 晚於 1.0.112:見 README〈Breaking changes (after 1.0.112)〉.要點:使用者端預設各自一條連線(`ioSettings.forceNew` 預設 `true`,R23);`pathPolling` 與 `ioSettings.path` 須與以網址解析後相同(R5、R23);連線永久終止後離開連線,已失敗之呼叫不再送出(R27);`opt.error` 收到之連線錯誤為遮蔽憑證後之複本(R32);名稱 `toJSON` 不提供(R21);`opt.url` 不收格式字元(R23);函數於建立時取一次(R30).
- 晚於 1.0.107:見 README〈Breaking changes (after 1.0.107)〉.要點:連線已永久終止而尚未取得名單者,建構之 Promise 由永不落定改為 reject(R27).
- 1.0.107:見 README〈Breaking changes (after 1.0.106)〉.兩端須同時升級.要點:驗證不通過與找不到函數改為 reject;驗證結果須恰為 `true`;檢查函數有時限;`filterFuncs` 之錯誤改固定訊息;伺服器端回傳 Promise,選項無效與啟動失敗改為 reject;`serverHapi` 之檢查加嚴;`opt.funcs` 不收類別實例;回覆只含三鍵;非 JSON 訊息不回覆;`funLog` 之引數;使用者端 `url`、`ioSettings` 無效即拒,訊息改固定詞彙;`opt.url` 須為〔協定://主機〕且主機為可用者,其後只可接 `/`、查詢參數與 `#`(R23);函數名稱以路徑解讀,`then` 不提供,各層皆為一般物件(R21);`opt.serverHapi` 讀取即拋錯者改為拒絕;收到二進位者中斷該連線(R25);不再供應 socket.io 自帶之使用者端檔案(R20);`ioSettings.path` 須為以 `/` 起首之字串(R23);不再提供 `/web.html` 與兩個使用者端檔案之路由(R20);`ioSettings.retries` 不支援(R23);`opt.url` 不可含空白或控制字元(R23);輸入無法傳輸者 reject(R15);不完整之回覆使該次呼叫 reject(R8);`getFuncs` 為保留名稱(R26);`opt.funcs` 讀不到者拒絕(R5).
- 1.0.106:見 README〈Breaking changes (after 1.0.105)〉.要點:函數拒絕或拋錯之回覆改以 `cvErr` 產生;回傳值無法傳輸者改回拒絕;伺服器端 `opt` 之 `undefined`、`null` 取預設;使用者端 `opt.token` 給了而無效、或 `opt` 非一般物件時 reject.
- 1.0.93(2026-12-07 發布;自 1.0.92 起之變更):見 README〈Breaking changes (1.0.93)〉.

## 3. 未做與待辦(規則帳本列為預期而尚未完成者)

- `w-comor-*` 共用內核(檢查函數之呼叫、per-token 名單、execFunction、使用者端之綁定與通知)之抽取:已套用,見 `w-comor-core` 與 R37.使用者端等待回覆之登記(`pendings`)因各傳輸之中斷方式不同,留於各套件.
- 使用者端重連後 `wo` 之原地更新(目前重建 `wo` 而已 resolve 之舊物件不更新,其函數仍可呼叫):未做,須四套件同改.
- 連線數上限、`opt.funcs` 之時限:各另立一項,本套件尚未做.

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
| `test/api-client-iosettings.test.mjs` | client-iosettings | `ioSettings.path` 之各種值、`retries` 固定為 0 與 `autoConnect` 固定為 `true` 及其提示、`forceNew` 之預設與給 `false` 者 | R23 |
| `test/unit-util.test.mjs` | unit-util | `isUrlPath` | R5、R23 |
| `test/api-core.test.mjs` | api-core | 共用核心每一取用處之接線:提示、各步驟之先後與次數、連線變更通知之失敗、回覆之組成、`serverHapi` 之拒絕 | R2、R3、R7、R37 |
| `test/api-nodes.test.mjs` | api-nodes | 單則訊息之元素數上限:恰等於與超過、字串內者不計、其他呼叫照常、預設、看不出是哪一次呼叫者 | R33 |
| `test/api-user.test.mjs` | api-user | 函數得知呼叫者:給與未給、先後與次數、取不到者、自報者不作用、兩個使用者端同時呼叫 | R34 |
| `test/api-auth.test.mjs` | api-auth | 連線時驗證、使用者端帶當下之 token、被拒後之再連與其停止 | R35、R36 |
| `test/api-nofuncs.test.mjs` | nofuncs | 尚未取得名單而連線永久終止時建構之 Promise 之落定、名單失敗與連線失敗之提示 | R8、R21、R27、R28 |
| `test/api-callback.test.mjs` | callback | 使用者端之回呼拋錯,與於回呼內關閉 | R24 |
| `test/api-upgradeAbort.test.mjs` | upgrade-abort | 升級請求中途斷線時服務照常、下層傳輸套件之最低版本 | R29 |
| `test/api-client-leave.test.mjs` | client-leave | 永久終止後離開連線(等待中與其後之呼叫不送出、共用之連線由應用端重新開啟)、連線錯誤不含憑證、只帶所列之鍵而仍可讀出原因、未處理之拒絕之來源 | R27、R32 |
| `test/api-funcs.test.mjs` | funcs | 名單與函數本體於建立時取一次、`this`、名單與 `filterFuncs` 結果之交集 | R4、R30 |
| `test/api-json.test.mjs` | json | 輸入與結果經傳輸後之值(README 傳輸表之各列)、無法表示者、含 `__proto__` 鍵者 | R15 |
| `test/unit-deps.test.mjs` | unit-deps | `src/` 實際載入之套件與 `dependencies` 一致 | R31 |
| `test/all.test.mjs` | — | 既有占位測試 | — |
| `test/tools/comorSocketioTools.mjs` | 輔助 | 本機伺服器、`Hapi.server` 之記錄替身與失敗替身、占埠、收集器、原生 socket.io 使用者端、夾具伺服器、使用者端內部狀態攔截器 | — |
| `test/tools/caseHelper.mjs` | 輔助 | 一案之收尾與未處理 rejection 之斷言(`tt`、`defer`)、兩端之建立、使用者端拒絕選項之斷言(`assertRefused`)、交握 | — |
| `test/tools/runChild.mjs`、`bindHelper.mjs`、`browserChild.mjs`、`callbackChild.mjs`、`upgradeAbortChild.mjs` | 輔助 | 執行子行程並取其回報;起伺服器並送出中途斷線之升級請求;可更換名單之夾具與內建物件之比對;以瀏覽器建置檔加替身回報實際開啟之網址;各回呼拋錯與關閉之情形及所浮現之例外 | — |
| `test/tools/netGuard.mjs` | 輔助 | 擋下非本機之連線、對預設網址之連線與非本機之監聽 | — |
| `test/tools/noPathHelper.mjs`、`closeHelper.mjs`、`nsFuncs.mjs` | 輔助 | 子行程內之伺服器與關閉;模組命名空間之函數 | — |
| `test/tools/leak.mjs` | 輔助 | 走訪一值之各層屬性(含不可列舉者、存取器、`Map` 與位元組內容),回傳含指定文字之位置 | — |

- 改動範圍 → 測試:改 `src/` 任一檔皆跑全部(無 e2e;除 unit-util 外皆為 api 層).
- 執行:`npm test`(`mocha --parallel "test/*.test.mjs"`);單檔(非平行)時加 `--no-parallel`,各檔皆須不加 `--exit` 而自行結束(不結束者即有未關閉之使用者端或伺服器,於該案內關閉).
- 埠:被測伺服器與夾具伺服器一律 port 0 並只綁 `127.0.0.1`(先探測可用埠才監聽者,平行執行之各檔會選到同一埠);須為無人監聽之埠者(`api-client` 之連線失敗兩案)自 8751 起探測;預設之 `port`、`url`、`host` 以記錄替身斷言,不實際使用.
