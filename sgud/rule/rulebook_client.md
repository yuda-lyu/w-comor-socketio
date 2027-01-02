# 規則帳本:使用者端

本檔為 `rulebook.md` 之分冊(2026-12-30 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

以下各條原在 〈§1 規則〉 之下.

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

  - `remoteName`、`remoteCode` 只在對端給了 `output.name`、`output.code` 時才有該鍵.
  - 落定條件為 `pendings.has(_id)`:只處理等待回覆中之呼叫,`_id` 恆為本使用者端所給之字串,其餘型別者自然不符;`0`、`false`、`''`、`null` 為有效回覆,帶 `reject` 而無 `output` 者亦須落定,兩者皆無者為成功而值為 `undefined`(取名單時則為名單失敗,R21).
  - 永久終止:重連已放棄(Manager `reconnect_failed`)、中斷時 `ioc.active === false`(伺服器端主動中斷)或 `ioc.io.reconnection() === false`、`connect_error` 時 `ioc.io.reconnection() === false`(不自動重連而被拒絕或連不上)、被伺服器端拒絕而再連之次數已達 `reconnectionAttempts`(R36);一律以 `giveUp` 設 `dead`、使全部登記者失敗,並使尚未落定之建構 Promise 失敗(R27).是否自動重連取自 Manager,不讀呼叫端之 `ioSettings`(建立後可能已被改寫).
  - 仍會自動重連之中斷期間才發出之呼叫維持 socket.io 之緩衝,重連時標為已送出.是否已送出以 `ioc.send` 前後之 `ioc.sendBuffer.length` 判定,不看 `ioc.connected`:心跳已逾期而尚未通知中斷時,`connected` 仍為 `true` 而該則已進入緩衝.
  - 是否已關閉、已永久終止於序列化之後判定:輸入之 `toJSON` 或存取器可能於序列化途中呼叫 `close`,該次呼叫須以 `W_COMOR_CLOSED` 失敗(其後拋錯者與輸入無法傳輸者亦同,不為 `W_COMOR_INVALID_INPUT`).
- 盤點:`git grep -n "genErr('W_COMOR_" src/WComorSocketioClient.mjs` ; `git grep -n "pendings\|dead\|giveUp" src/WComorSocketioClient.mjs` ; `git grep -n "sendBuffer\|reconnection()\|ioc.active\|ioc.connected" src`(非註解者:`sendBuffer` 3 處〔關閉時清空 1、送出前後 2〕、`reconnection()` 2 處、`ioc.active` 3 處、`ioc.connected` 0 處)
- 判準:已套.測試:〈C2〉〈C3〉〈C4〉〈C5〉〈C8〉、client-guard〈送出失敗之訊息為固定詞彙〉〈對端以reject回覆者必定落定〉〈斷線後之處置以建立時之設定與實際之連線狀態判定〉〈收到之訊息只以字串之_id落定〉、transfer(輸入無法傳輸、不完整之回覆)、close〈使用者端: close〉(序列化途中關閉).

### R9 socket.io-client 事件之歸屬
- 規則:Socket 事件:`connect`、`disconnect`、`message`、`connect_error`;Manager(`ioc.io`)事件:`reconnect`、`reconnect_attempt`、`reconnect_error`、`reconnect_failed`、`error`.`opt.reconn` 須接 Manager 之 `reconnect`;`opt.error` 須接 Socket 之 `connect_error`(連線失敗、伺服器端拒絕連線、每次自動重連嘗試之失敗各呼叫一次,傳入 socket.io-client 之錯誤),並於取得函數名單失敗時呼叫(R21);`connect_error` 經 `notifyError` 通知(R28).Socket 不會觸發 `reconnect` 與 `error`,故不得以 `ioc.on('error')` 接線(死接線).掛在 Manager 上者須留下函數參考,關閉時只移除自己所掛者(R17).
- 盤點:`git grep -n "ioc\.\(io\.\)\?on(" src`(應含 `connect`、`message`、`disconnect`、`connect_error` 與 Manager 之 `reconnect`、`reconnect_failed`,不含 `'error'`)
- 判準:已套.測試:〈R9〉以真實連線失敗驗證;〈C8〉以 `emitReserved('connect_error')` 白箱觸發;〈RN1〉以 socket.io-client 直接驗證歸屬,歸屬改變時轉紅.

### R10 send 不帶回呼函數
- 規則:`socket.send(data, cb)` 之 `cb` 會被當成 ack 回呼,對端不 ack 即永不呼叫,且雙端各留一筆 ack 登記而洩漏;兩端 `send` 一律不帶回呼.
- 盤點:`git grep -n "\.send(" src`(應只有 `ioc.send(payload)` 與 `client.send(payload)`)
- 判準:已套.測試:〈R10〉兩端各一案,攔截 `Socket.prototype.send` 斷言傳入引數只有一個.

### R13 使用者端 `opt.token`、`opt.url`、`opt.ioSettings` 給了而無效即拒
- 規則:三者決定以何身分連往何處,不取預設:依序於同一個 `try` 以 `rd.strict`(`ioSettings` 為 `rd.strictObj`)讀取,先於其餘之鍵;拋出者以之 reject 建構所回傳之 Promise 並就此結束(不讀其餘之鍵、不建立連線物件、不起計時器、不呼叫回呼),不得同步拋錯.`undefined`、`null` 取預設.訊息依序為 `invalid opt.token: must be a non-empty well-formed string`、`invalid opt.url: must be a non-empty string`、`invalid opt.ioSettings: must be a readable object`.`url` 為非空字串而不可用者、`ioSettings.path` 給了而不是可直接用於網址之路徑者(`isUrlPath`,R23)與建立連線物件時拋錯者,皆以 `invalid opt.url or opt.ioSettings: can not create a connection`(`ERR_CONNECT`)reject 並停止,不輸出主控台;`url` 不可用者於讀取 `ioSettings` 之前即拒.先於三者讀取者只有診斷設定 `opt.debug`(為 `true` 時另讀 `opt.funLog`,並先就未宣告之鍵提示),由 `getOptReader` 於建立時讀;被拒時其餘之鍵不讀,連線類之回呼不呼叫.`token` 以 `readToken(rd)` 讀取,建立時與每次重新連線時同一函數(R36);`isEncodable` 取自 `w-comor-core`.
- 盤點:`git grep -n "\.strict\|readToken(\|isEncodable\|new SocketIOClient" src/WComorSocketioClient.mjs`(非註解者:`.strict` 起首者 3 處,皆位於各 `rd(` 之前;`readToken(` 為宣告 1、呼叫 2)
- 判準:已套.測試:〈C1〉〈C9〉〈C10〉、client-guard〈連線目標給了而無效即拒〉.

### R21 取得函數名單:綁定與失敗之通知
- 規則:每次連線(首次與每次自動重連)各取一次名單.綁定在 `execFunction('getFuncs', null)` 之 `.then`,通知 `opt.error` 只在鏈尾 `.catch` 一處(經 `notifyNoFuncs`,R28).名單無效(不是 `{ sys: 'sys', funcs: <陣列> }`)者於 `.then` 內拋出.每條連線之失敗恰通知一次,`code` 為 `W_COMOR_REMOTE_ERROR`,連線不中斷、不自行重試,建構之 Promise 不落定,其後某次重連而取得者才 resolve,其後連線永久終止者依 R27;連線中斷與自己關閉者不通知.
- 綁定由 `w-comor-core` 之 `bindFuncs(funcs, genFunc)` 進行,其規則如下(要改者改該套件):同一名單任意排列,操作物件須相同.
  - 名單內不是非空字串者(以 `typeof` 判定,字串之包裝物件亦不取)不取;每個名稱以 `toPath` 剖析成路徑,其後一律看路徑,不看原字串(`a.b` 與 `a["b"]` 為同一處);剖析時拋錯者(名稱過長)不取.
  - 以 `sortBy` 依路徑段數、名稱長度、名稱排序:段數使上層名稱(`user`、`["user"]`)先於其下層(`user.group`)而兩者皆可呼叫,後兩鍵使同一處有多種寫法時取用固定者.
  - 沿路徑逐段只走自有屬性,沒有者於該處以 `Object.defineProperty` 建立:中間段為一般物件(下一段為數字者亦同,不建立陣列,故 `a.0`、`a.2`、`a[0]`、`a.length` 可並存),最後一段為函數.只由函數或物件繼承而來之名稱照綁(`user.call`、`toString`).
  - 不提供者:路徑已存在(先到者保留;含與函數本身之屬性同名之 `user.name`)、上一段為函數本身之屬性而無法再往下(`user.name.x`)、任一段為 `constructor`、`prototype`、`__proto__`(於走訪之前以整條路徑判定,不留下空的上層)、路徑只有 `then` 或 `toJSON` 一段(含 `["then"]`、`["toJSON"]`).操作物件由 Promise 交出,含名為 `then` 之函數者會被當成 Promise 而使建構永不落定;含名為 `toJSON` 之函數者,以 `JSON.stringify` 處理該物件(如寫入紀錄)即送出一次呼叫;`then.x`、`toJSON.x`、`a.then`、`a.toJSON` 照綁.
  - 不提供者一律略過,不拋錯、不呼叫 `opt.error`,不算名單失敗.
- 盤點:`git grep -n "bindFuncs(\|notify(fError\|lodash-es/set\|Object.defineProperty" src`(`bindFuncs(` 1 處:名單取得處;其餘應為 0)
- 判準:已套.測試:〈C6〉、client-guard〈取得函數名單失敗〉、client-bind(15 種名單之全部排列、各層為一般物件、不留空上層〔584 種路徑之列舉〕、非字串〔含包裝物件〕與過長之名稱、其他物件不受影響〔子行程〕).

### R23 使用者端所檢查之主機與實際連線之主機須為同一個
- 規則:`readUrl` 把 `opt.url` 拆為協定、主機、埠、其餘部分,主機以 `new URL()` 解析,`new SocketIOClient` 只收由解析後之主機重新組出之網址,不收使用端之原字串.why:socket.io-client 自行解析網址,於 Node.js 其長輪詢與 WebSocket 又各用一份網址解析,對部分主機會截斷;逐一列舉會被截斷之字元必有遺漏.
- 收下者(其餘以 R13 之訊息拒絕):

| 部分 | 收下 | 交出時 |
|---|---|---|
| 形式 | 〔協定://主機〕,其後可接 `:埠`,再後為路徑、查詢參數與 `#`;去頭尾空白後任何一處皆不含空白、控制字元或格式字元(如零寬空格;最先對所寫之原字串判定,早於解析;四套件同一寫法) | 頭尾空白去除 |
| 協定 | `http`、`https`、`ws`、`wss`,不分大小寫 | 轉為小寫(socket.io-client 只認小寫) |
| 主機 | 解析後只含英數、`-`、`_`、`.`,或為方括號內之 IPv6 位址;總長不逾 253、各段不逾 63 | 解析後之形式(其他語文之名稱為 `xn--` 形式) |
| 埠 | 不寫,或 1 至 65535 | 十進位數字 |
| 使用者名稱與密碼 | `/`、`\`、`?`、`#` 須以百分比編碼(未編碼者即為主機段之結束,依其餘部分判定),其餘不限 | 略去(socket.io-client 本來就不使用) |
| 路徑 | 空或 `/`;以所寫者判定,不先解析,故 `//`、`/./`、`/%2f` 等皆屬其他路徑而拒絕 | 照所寫 |
| 查詢參數與 `#` | 任何內容;惟查詢參數無法解碼或編碼(不成對之 `%`、孤立代理碼元)與全長逾 8000 字元者,由 socket.io-client 於建立連線物件時拋錯,同以固定訊息拒絕而不連線 | 其內之 `[`、`]` 改為百分號編碼:socket.io-client 以全字串之第一個 `[` 與 `]` 判定 IPv6 主機,原樣交出會截斷主機;查詢參數由其解碼,伺服器端收到者不變 |

- 不收其他路徑之 why:socket.io 把網址之路徑當成命名空間,本套件之伺服器只有根命名空間,連上後得 `Invalid namespace` 而不再重連,永遠無法使用,而未給 `opt.error` 者看不出原因.反向代理之子路徑用使用者端之 `ioSettings.path` 與伺服器端之 `pathPolling`.
- 相對網址:只於瀏覽器可用,以 `/` 開頭者以頁面之協定與主機補全後,依上表同一規則判定,故可用者為 `/`、`//主機:埠`、`//主機:埠/`,及其後接查詢參數或 `#` 者;`/` 後為反斜線、定位或換行字元而瀏覽器會解讀為另一個主機者(如 `/\主機`),因不是空或 `/` 之路徑而拒絕.Node.js 沒有頁面網址,一律拒絕.漏寫協定者(`localhost:8080`)於兩種環境皆拒絕:與寫錯協定者(`ftp://主機`)無法以同一規則區分.
- `ioSettings.path` 由 socket.io-client 直接接於主機與埠之後,不以 `/` 起首者會變成另一個主機或無效之網址;含空白、非 ASCII 文字、`?`、`#`、反斜線、`.` 或 `..` 之路徑段者,送出時被改寫而與伺服器端之 `pathPolling` 不符.故須與以網址解析後之路徑逐字相同(`isUrlPath`,與伺服器端同一函數),不符者於建立連線物件處以 `ERR_CONNECT` 拒絕,不代為編碼或補上;`undefined`、`null` 與空字串視為未給(取 socket.io 之預設),字串物件同字串判定,其餘非字串者同樣拒絕.
- `ioSettings.retries` 固定為 0,給了 0 以外之值者(含 `NaN`、`false`、空字串;`undefined` 與 `null` 為未給)以 `rd.warn` 提示一次(`debug` 為 `true` 時):socket.io-client 之重送與本套件之回覆方式(R10)不相容;`ackTimeout` 因此沒有作用.
- `ioSettings.autoConnect` 固定為 `true`,給了 `true` 以外之值者(`undefined` 與 `null` 為未給)以 `rd.warn` 提示一次(`debug` 為 `true` 時):本套件沒有另行開始連線之方法,給 `false` 者永不連線、沒有任何通知、建構之 Promise 不落定.socket.io-client 對同一主機共用一個 Manager,是否自動連線以先建立者之設定為準,故建立連線物件後 `ioc.active` 為 `false` 者另呼叫 `ioc.connect()`(應用端自己先以 `autoConnect: false` 連往同一主機之其他命名空間者);只使本套件之 Socket 連線,不及於應用端者.
- `ioSettings.forceNew` 預設 `true`(`undefined` 與 `null` 為未給):各使用者端自有一條連線,一者之中斷、重連設定與離開(R27)不影響其他使用者端與應用端自己之連線;給 `false` 者照給,由 socket.io-client 依主機共用.
- 盤點:`git grep -n "settings\.path\|settings\.retries\|settings\.autoConnect\|settings\.forceNew\|settings\.auth\|ioc\.connect(" src`(13 列:讀取、刪除、寫回 `path`,判定與固定 `retries`、`autoConnect`,判定與預設 `forceNew`,讀取與改寫 `auth`〔R36〕,`ioc.connect()` 2 處:共用連線者與被拒後之再連) ; `git grep -n "isUrlPath(" src`(3 處:宣告、使用者端、伺服器端) ; `git grep -n "readUrl(\|new URL(\|new SocketIOClient(\|location" src/WComorSocketioClient.mjs`(`readUrl(` 為宣告 1、呼叫 1;`new URL(` 1 處;`new SocketIOClient(` 1 處,其引數為 `readUrl` 之結果)
- 判準:已套.測試:client-url(不可用之網址 12 組,含 18 種路徑、各種寫法所交出之網址與兩種傳輸實際連線之主機與埠、隨機拼接 10000 筆與標準解析相同且收下者之路徑皆為空或 `/`、空白與控制字元於各部分、帳密內之四種字元、查詢參數原樣送達、IPv6 實際連上〔本機無 IPv6 迴路者以固定理由略過〕、以 socket.io-client 之瀏覽器建置檔加替身 `XMLHttpRequest` 與 `WebSocket` 執行者〔子行程〕)、client-iosettings(`path` 之各種值、`retries` 固定為 0、`autoConnect` 固定為 `true`、`forceNew` 之預設與給 `false` 者、共用 Manager 者照常連線)、unit-util〈isUrlPath〉.
- socket.io-client 升版時須重跑 client-url:其解析方式改變者於此轉紅.

### R24 使用者端之回呼一律經 `notify` 呼叫,關閉後不再通知
- 規則:四個回呼一律經 `notify(fn, ...args)` 呼叫:先判 `closed`,已關閉者不通知,再交 `callUser`;不逐處各判,以免漏判.`open`、`close`、`error`、`reconn` 拋錯者,於下一輪事件迴圈原樣拋出同一個物件(Node.js 預設仍結束行程),不打斷本套件之重連、取得名單與各呼叫之落定;不吞掉、不改以他物件拋出.`notify` 與 `callUser` 取自 `w-comor-core`(`createClientNotifier`).呼叫回呼之後才進行之步驟須再判 `closed`:回呼內可呼叫 `close()`,其後不再有任何回呼與重連.
- 盤點:`git grep -n "notify(\|fOpen\|fClose\|fError\|fReconn" src/WComorSocketioClient.mjs`(非註解者 `notify(` 站點 5:`open` 1、`close` 2〔中斷、被拒而將再連〕、`reconn` 2〔自動重連成功、被拒後再連之前〕;四個回呼變數除讀取處與 `fError` 交給 `createClientNotifier` 一處外,只作為 `notify` 之引數)
- 判準:已套.測試:callback(五個站點 × 拋錯、關閉、關閉後拋錯〔子行程〕;案名與判準四套件一致)、close-reentry(通知前一刻才關閉者不通知)、api-auth(被拒而於各回呼內關閉).

### R27 連線永久終止時,建構之 Promise 須落定
- 規則(四套件同一段):連線已永久終止(不會再自動重連)而名單尚未取得者,建構之 Promise 以 `code` 為 `W_COMOR_DISCONNECTED` 之 Error reject,訊息為固定詞彙,不含網址與 token;已取得名單者不受影響;已呼叫 `close` 者(含於 `opt.close`、`opt.error` 內呼叫者)維持不落定;`opt.close`、`opt.error` 之通知次數與先後不因此改變.名單被拒而連線仍在或仍會重連者不屬之:維持其通知與其後之重試,Promise 不落定(伺服器端可能稍後才可用,改為 reject 會使原可自行恢復者失敗).
- 本套件之站點:`giveUp` 為唯一出口,呼叫處 4 處:重連次數用盡、中斷而不再重連(不自動重連,或伺服器端主動中斷)、不自動重連而被拒絕或連不上、被伺服器端拒絕而再連之次數用盡(R36);各呼叫處不自行 reject.各次之訊息見 R8.
- reject 延後一個微任務並於其時再判 `closed`:名單與中斷可於同一批封包先後送達,其時名單之 resolve 尚未執行,立即 reject 會使原可取得名單者失敗;延後亦使於 `opt.close`、`opt.error` 內呼叫 `close` 者不落定.
- 永久終止後離開連線(`leave`):清除再連之計時器、移除本使用者端所掛之監聽、`ioc.disconnect()` 並清空 `ioc.sendBuffer`,使已失敗之呼叫不再送出,與應用端共用之連線其後由應用端重新開啟時,本使用者端不送出任何訊息、不觸發任何回呼;不中斷應用端之連線.離開亦延後於上述微任務:底層連上後隨即中斷者,`connect_error` 與 `disconnect` 於同一輪先後觸發,立即移除監聽會漏掉後者之通知.
- 盤點:`git grep -n "giveUp(\|pm\.reject(" src/WComorSocketioClient.mjs`(`giveUp(` 為宣告 1、呼叫 4;`pm.reject(` 3 處:`opt` 或三個選項無效、無法建立連線物件、`giveUp` 內) ; `git grep -n "leave()" src/WComorSocketioClient.mjs`(宣告 1、呼叫 2:`giveUp` 內與 `close` 內)
- 判準:已套.測試:nofuncs〈R27〉(各種永久終止 × 名單已取得或未取得 × 先關閉、於 `opt.close` 或 `opt.error` 內關閉、其後關閉)、client-leave〈R27〉(三種永久終止 × 應用端重新開啟共用之連線).

### R28 沒有可用之 `opt.error` 而取得名單失敗者之提示
- 規則(實作為 `w-comor-core` 之 `createClientNotifier`):取得函數名單失敗一律經 `notifyNoFuncs(err)` 一處處理:已關閉者不做任何事;沒有可用之 `opt.error`(未給或給了而無效,即 `fError` 為 `null`)者先提示,再通知 `opt.error`.提示以 `rd.warn('error', 'a function to receive why the function list can not be obtained', 'none')` 輸出:只於 `opt.debug` 恰為 `true` 時輸出,每個行程一次(由 `rd.warn` 去除重複),訊息為固定詞彙,不含對端之文字、網址與 token.`opt.error` 給了而無效者,讀取選項時另有一則無效值之提示.未給 `opt.error` 又未開 `opt.debug` 者看不出原因.名單尚未取得時之連線失敗(連不上、握手或連線被拒)亦為取得名單失敗,同經此處;連線與取名單分開之套件(`w-comor-socketio`、`w-comor-mqtt`、`w-comor-websocket`)以 `notifyError(err)` 依是否已取得過名單(取得處呼叫 `setGotFuncs()`)判定:已取得者之重連失敗只通知 `opt.error`,不提示.只有中斷而沒有錯誤者不屬之,不提示.
- 盤點:`git grep -n "notifyNoFuncs(\|notifyError(\|setGotFuncs(" src/WComorSocketioClient.mjs`(各 1 處:名單失敗之 `.catch`、`connect_error`、取得名單處)
- 判準:已套.測試:nofuncs〈R28〉(`debug` 為真、假、未給 × `opt.error` 有效、未給、無效 × 失敗一次、多次;連線失敗之各種原因;名單已取得後之重連失敗、只有中斷者不提示).

### R32 交給使用端之連線錯誤不含憑證
- 規則:`connect_error` 之錯誤一律經 `maskConnErr(err, [token])` 才交 `notifyError`:socket.io-client 之傳輸錯誤另帶請求物件或原生事件,可由之取得網址之查詢參數、標頭與 token.交出者一律另組,不以原錯誤為底:`name`、`message`、`stack` 之外,自有而可列舉之鍵只有 `type` 與 `description`(傳輸失敗),或 `data`(伺服器端拒絕時所附者),沒有值者不帶該鍵;不帶 `context`.`description` 為 HTTP 狀態碼(數字),或 `{ type, message, error }`(WebSocket 之錯誤事件).各文字(含 `stack`)皆經 wsemi `maskDiagErr` 遮蔽;原錯誤不改動.可讀之鍵與 README 所載相同.其餘交給使用端之錯誤皆為本套件所產生者(固定詞彙,R8).
- 未處理之拒絕只來自使用端未接住者:建構所回傳之 Promise 或各呼叫所回傳之 Promise;皆接住者 0 筆,本套件內部不產生.
- 盤點:`git grep -n "maskConnErr(\|notifyError(" src/WComorSocketioClient.mjs`(`maskConnErr(` 為宣告 1、使用 1;`notifyError(` 為宣告 1、使用 1,其引數為 `maskConnErr` 之結果)
- 判準:已套.測試:client-leave〈R32〉(三種連線方式;以 `leaks` 走訪各層屬性,含不可列舉者;本機伺服器回 401、500 與連線被拒 × 兩種傳輸 × 含憑證與否,斷言可讀之鍵恰為所列者).

### R36 連線時帶當下之 token,被拒絕者自行再連
- 規則:`ioSettings.auth` 一律改為函數,每次加入命名空間時(首次與每次重新連線)送出 `token`.首次用建立時所讀者;其後每次重讀 `opt.token`(同一個 `readToken`),故使用方改寫所給 `opt` 之 `token` 即於下一次連線生效,其後之呼叫亦用之;重讀時無效者沿用前一個,不中止.使用方自己所給之 `ioSettings.auth`(物件或函數)之其餘之鍵照送,其內之 `token` 不採用.
- 被伺服器端拒絕者(`connect_error` 時 `ioc.active === false`),socket.io-client 不自動重連,由 `retryLater` 依 Manager 之設定再連:間隔自 `reconnectionDelay` 起每次加倍而不逾 `reconnectionDelayMax`,依 `randomizationFactor` 增減;次數達 `reconnectionAttempts` 者依 R27 終止;連上後次數歸零.`reconnection` 為 `false` 者不再連,即依 R27 終止.
- 通知:每次被拒依序為 `opt.error`、`opt.close` 各一次(不再連者只有 `opt.error`),再連之前 `opt.reconn` 一次;各步驟之前皆再判 `closed`.等待再連之期間所發出之呼叫維持 socket.io 之緩衝,連上後送出;建構之 Promise 不落定.`close()` 後計時器清除,不再連線、不再通知.
- 盤點:`git grep -n "retryLater(\|refusals\|settings\.auth\|readToken(" src/WComorSocketioClient.mjs`(非註解者:`retryLater(` 為宣告 1、呼叫 1;`settings.auth` 2;`readToken(` 為宣告 1、呼叫 2) ; `git grep -n "timer = setTimeout\|clearTimeout(timer" src/WComorSocketioClient.mjs`(各 1 處)
- 判準:已套.測試:api-auth〈R36〉.
