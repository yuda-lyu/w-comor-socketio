# 累積經驗

本檔為執行工作時特有之累積經驗,留給後續之嘗試、執行與判斷,由agent自行編列、擴充與維護.過長時抽出舊者為`experience_<年月日>.md`,並於本檔註明何時抽出.

## E1 socket.io-client v4 之事件歸屬(2026-12-07,實測 4.8.4)

- `Socket` 只觸發 `connect`、`disconnect`、`message`、`connect_error`;`reconnect` 系列與 `error` 是 Manager(`socket.io`)事件,Socket 不會觸發.實測:傳輸層中斷後重連,`socket.on('reconnect')` 無事件、`socket.io.on('reconnect')` 觸發;連線失敗時 `socket.on('error')` 無事件、`socket.on('connect_error')` 與 `socket.io.on('error')` 觸發;`build/cjs/socket.js` 全檔只有 `connect_error` 之 `emitReserved`.
- 因此舊版 `opt.reconn` 從不被呼叫,`ioc.on('error')` 亦是不會被觸發之接線.`test/api-client.test.mjs` 〈RN1〉直接驗證此歸屬,socket.io-client 改變歸屬時轉紅.

## E2 `socket.send(data, cb)` 之 cb 是 ack 回呼

- 末位函數引數會被 socket.io 當成 ack 回呼,登記後只在對端 ack 時才呼叫;本套件兩端皆不 ack,故 cb 永不被呼叫,舊版之「send 失敗呼叫 opt.error」是死碼,且每次呼叫在使用者端(`socket.acks`)與伺服器端(`socket.acks` Map)各留一筆登記(實測 5 次 send 後兩端各 +5).兩端 send 改為不帶回呼.

## E3 外部 hapi 伺服器之 `start()`

- 實測(hapi 21.4.14):已啟動者再呼叫 `start()` 為無作用;未啟動者由本服務代為啟動;呼叫端若在建立本服務後立即自行 `start()`,其 `start()` 會拋 `Cannot start server while it is in initializing phase`.故為使用順序之限制,已寫入 JSDoc 與 README,未改行為.

## E4 測試寫法

- **埠**:`Hapi.server` 為 CJS 之 `module.exports` 屬性,測試中暫時替換它即可記錄本套件傳給 Hapi 之設定並把實際埠與位址強制為本機測試埠;驗 `port` 省略時為 8080 不必真綁 8080.替換須於建構後立即還原.
- **未處理 rejection**:mocha 不把案內之 `unhandledRejection` 判為失敗,以 `process.on('unhandledRejection')` 自行收集,斷言前讓出事件迴圈兩輪,以 `Set` 去重(同一 rejection 收到兩次).
- **修前紅**:修前版以鏡像夾放在套件根下之暫存夾(含 `src/` 與 `test/`,測試檔相對匯入自動指向修前之 `src/`,`node_modules` 由上層解析,不建目錄連結)跑同一批測試.
- **mocha 以 `--no-parallel` 單檔跑時不會自行結束**(伺服器、重連計時器仍在):加 `--exit`;`npm test` 為平行模式,worker 由主程序結束.
- **夾具伺服器之關閉**:路徑不符之請求(如使用者端用錯 `path`)不會被 engine.io 回應,`http.Server.close()` 因而不返回,須先 `closeAllConnections()`.
- **使用者端無 close 介面**:測試之使用者端一律 `reconnection: false`,或給有限之 `reconnectionAttempts`,以免伺服器關閉後重連計時器殘留.
- **重連相關之測試**以夾具伺服器對指定請求呼叫 `socket.conn.close()`(中斷傳輸層、不回覆)決定性重現;中斷期間才發出之呼叫於 `opt.close` 回呼內發出(此時 `ioc.connected` 已為 false,由 socket.io 緩衝).

## E5 socket.io-client 斷線後之緩衝與「永久斷線」之辨識(2026-12-07,實測 4.8.4)

- 三種情境斷線後再 `send`,皆為 `sendBuffer.length === 1` 且其後無任何事件(呼叫永懸):①`reconnection: false` 加傳輸層中斷(`disconnect` 之 reason 為 `transport close`,`socket.active` 仍為 `true`,Manager `_reconnection` 為 false);②伺服器端 `socket.disconnect(true)`(reason 為 `io server disconnect`,`socket.active` 為 `false`,不再重連);③重連次數用盡(`reconnect_failed`,`socket.active` 為 `true`).
- 辨識法:`reconnect_failed` 事件;或 `disconnect` 時 `ioc.active === false`(伺服器端主動中斷)或呼叫端給之 `ioSettings.reconnection === false`(socket.io 只以 `!== false` 判斷,故 `0` 仍是會重連).`ioc.active` 須以 `=== false` 判斷,以免舊版 socket.io-client 無此屬性時(`undefined`)誤判為永久斷線.
- 緩衝之呼叫於 `connect` 事件之前已被 socket.io 送出(`onconnect` 內先 `emitBuffered` 再發 `connect`),故 `connect` 時將全部 `pendings` 標為已送出是正確的.
- 白箱驗證清理:暫時攔截 `eventemitter3.prototype.on`(取使用者端內部之 `ev`)、`Map.prototype.set`(以值為 `{ sent, reject }` 辨識 `pendings`)、`Socket.prototype.on`(取使用者端之 socket,可用其 `io.uri` 驗預設網址、`emitReserved('error')` 驗接線),`test/tools` 之 `spyClientInternals` 提供;`removeAllListeners(undefined)` 會清除全部監聽器,故「`_id` 改為 undefined」之變異於單一呼叫之測試下看不出,須有他呼叫共存才能殺(本套件下之 `failPendings` 於該處必同時失敗全部登記者,為等價,見狀態檔之變異處置).

## E6 外審之核對經驗(2026-12-07)

- 外部審查者(兩個不同之模型,各審一端)之條目須逐條自行實測;兩輪各有誤報與真缺陷:①「外部 hapi 已啟動時再 `start()` 為未處理 rejection」誤報(實測無作用);②「`packErr` 遇敵意拒絕值會拋錯而使回覆中斷」屬實(2 個未處理 rejection 加使用者端永懸),已修;③「重連放棄後才發出之呼叫永懸」屬實,已修.
- 部分模型之輸出上限(含推理)僅 32000,提示詞過大(含整份測試檔)會 `finish_reason=length` 而 `errorType: 'incomplete'`;拆為「伺服器端」「使用者端」兩份、只給 4 個檔並要求「讀完即輸出結論」後可完成.

## E7 變異驗證之處理(2026-12-07)

- 第一輪 363 個變異殺 288、存活 75:存活者幾乎全在「無測試觀察到之側通道」——`rd(...)` 之描述與預設值描述字串(只出現在 debug 警告)、清理呼叫(`pendings.delete`、`ev.removeAllListeners`)、錯誤訊息文字、不會被觸發之 `ioc.on('error')` 接線.對策:逐鍵以 `funLog` 斷言整句警告、以白箱攔截斷言清理、逐案斷言訊息、以 `emitReserved('error')` 觸發該接線.
- 等價判斷須有可重跑之依據:`rd(key, null, …)` 預設 `null` 改 `undefined`(只經 `isfun` 或 `!== null` 之判斷取用)、`failPendings(false, …)` 之 `false` 改 `undefined`(兩者皆為假)等,逐條推導並記於狀態檔之處置表.

## E8 設計抉擇

- `filterFuncs` 每次呼叫皆重新計算(與 `w-comor-mqtt` 一致),不快取;其結果與 `opt.funcs` 之名稱取交集,故過濾函數不能新增不存在之函數.
- 使用者端對「仍會自動重連之中斷期間才發出之呼叫」不立即拒絕(`w-comor-mqtt` 為立即拒絕),維持 socket.io 之緩衝語意,以保持舊行為;**永久斷線後**(重連放棄、伺服器端主動中斷、`reconnection: false`)則立即拒絕(見 E5).
- 使用者端不驗證回覆是否物件、也不以 `pendings` 過濾回覆之 `_id`:`get` 對任何值皆安全,`eventemitter3` 對無監聽者之事件名(含 `error`)不拋錯,兩者加了皆為等價程式碼.

## E9 變異第二輪之處置與修前鏡像之跑法(2026-12-07)

- 第二輪全範圍 397 個變異殺 376、存活 21.存活者分兩類:①防禦分支之側通道(「連線中斷時未送出而被緩衝之呼叫」該不該被 `onDisconnect` 拒絕,於真實 socket.io 之狀態機下不會出現,故一般測試殺不到)以**白箱模擬**殺:暫將 Socket 之 `connected` 設為 false 使其後之呼叫登記為未送出,再由 Socket 直接 `emitReserved('disconnect', …)`,結束時還原 `connected` 後才關閉;②預設值只經 `isfun`/`isestr`/`!` 取用者(`null` 改 `undefined`、`false` 改 `undefined`、`return false` 改無回傳)為等價,逐條附取用處與實測(`isfun(undefined)`、`keys(undefined)`、`rd.strict` 未給才取預設).
- 非 Error 值之拋出(`throw 'str'`、`throw { code }`)無 `message`,`get(err, 'message', '')` 之預設 `''` 才有可觀察之差異(`undefined` 會被內插為字串);須有「拋出非 Error」之案才殺得到.
- **修前鏡像之跑法**:修前源碼遇敵意輸入會產生未處理 rejection 並使 `afterEach` 掛住,mocha 之根層級 `afterEach` 一旦失敗即略過其後全部測試(於 R2 之敵意 reject 案處中止,只跑了 98 案).作法:`NODE_OPTIONS=--unhandled-rejections=warn`,對肇事案以 `--grep … --invert` 排除、另以 `--grep` 單跑;各端之結果分檔再合計(`--reporter json` 之 `passes`/`failures` 依案名開頭之代號統計).

## E10 連線錯誤接線、執行期失敗回報出口(2026-12-07)

- **`opt.error` 接 `connect_error` 之事件計數**:Socket 之 `connect_error` 來自 `Socket.onerror`(未連線時)與伺服器端中介層拒絕之 CONNECT_ERROR 封包;Manager 每次重連嘗試失敗發一次 `error`、Socket 隨之發一次 `connect_error`(`reconnectionAttempts` 次嘗試後才 `reconnect_failed`),故重連失敗時 `opt.error` 恰被呼叫 `reconnectionAttempts` 次(測試取 5,`RECONN` 設定),等 `reconnect_failed` 後再斷言次數,其後之呼叫以 `W_COMOR_DISCONNECTED` reject 而不再多觸發 `opt.error`.舊接線 `ioc.on('error')`(`ioc` 為 Socket)從不被觸發:`error` 屬 Manager 事件,Socket 不發.
- **紅綠驗證要用真實連線失敗**:對未監聽之本機埠建使用者端(`reconnection: false`)即可得到 1 次 `connect_error`;修前版只有取得函數名稱失敗才呼叫 `opt.error`,故該案紅.伺服器端中介層拒絕以夾具伺服器之 `io.use((s, next) => next(new Error('denied by fixture')))` 取得,錯誤物件之 `data` 帶自訂內容.
- **`onClientChange` 之呼叫位置有危害**:舊版於 `connect` 處理函式內、`client.on('message')` 登記之前同步呼叫,使用者之函式一拋錯即中斷處理函式 → 該連線之訊息監聽從未登記(連線無回應)且變成未捕捉例外.現把呼叫收斂為單一之 `changeClients()`(以 `try/catch` 加 `Promise.resolve(...).catch(...)` 包住,錯誤經 `report('onClientChange', …)` 回報),連線與斷線兩處同走此入口;回傳 rejected promise 亦被收下.
- **回報出口之設計**:訊息 = 固定詞彙(`[<tag>] server start failed`、`[<tag>] onClientChange failed`)+ `getDiagBriefErr(err, { format: 'text' })` 之安全摘要(只有類別與 `code`,例 `(Error EADDRINUSE)`、`(TypeError)`、`(string)`、`(null)`、`(undefined)`),不含 `message`、不含 stack(遮罩規格 D2/D3);`funLog` 為函式時以 `Promise.resolve(fnLog(msg, { fn, reason })).catch(noop)` 呼叫(自身拋錯或 rejected 亦不外洩),否則 `console.warn`;`funLog` 以 `rd.read('funLog')` 取(不受 `opt.debug` 影響,`rd.funLog` 只有 `debug` 為真才有值).`report` 自身以 `try/catch` 包住,回報不得再造成未處理錯誤.
- **假 hapi 夾具**(`fakeHapiServer`):以 `Hapi.server` 替身回傳含 `register`/`route`/`start`/`listener`(`http.createServer()`)之物件,可注入 `registerError`/`routeError`/`startError` 而不綁埠;失敗原因七種(含 `TypeError`、帶 `code` 之 `Error`、字串、純物件、`null`、`undefined`)皆驗摘要形狀.真實 EADDRINUSE 以 `occupyPort` 占一個本機埠、令 `Hapi.server` 替身強制用該埠取得.已啟動之外部 hapi 再 `start()` 為 no-op,不得誤報.
- **未處理 rejection 之收集**:`watchUnhandled`(掛 `process.on('unhandledRejection')`)加 `yieldLoop`(`setImmediate` 讓出數輪)後 `assertNoUnhandled`;只在最後斷言不夠,須等回報出口走完(`mkSink().waitFor`).
- **取 TIME_WAIT 峰值**:以 `quiet-run` 包住全套之同時,另起每 0.7 秒 `netstat -an -p TCP` 之取樣程序(隱藏視窗、停止檔結束),全套 242 案(含新增之 35 案)基線 516 → 峰值 983;新增之案不以多條短連線為主(一案一個伺服器、少量使用者端),故峰值主要來自既有之連線量.
- **mutcheck 之 `--at`**:可給多段 `檔:起-迄`(以逗號分隔)只變異本輪改動之行;`--test-files` 限定跑之測試檔以縮短時間;`--bail` 於首個殺死即停該變異之餘下測試.其執行期間不改 `src/` 與所選測試檔(變異之結果以檔案現狀為準).

## E11 錯誤轉換改用 `cvErr`、函數輸出之拒絕、`opt.token`(2026-12-22)

- **換轉換器不只修表列之缺陷**:以同一批 68 個值對照舊自寫轉換與 `cvErr`,35 個輸出不同,其中多數不在任務之差異表內(空字串、`NaN`、非字串之 `message`/`name`、`Map`、`Date`、`Buffer`、深層物件、`toJSON` 物件、`password` 鍵等).先做對照再訂案與 README,不可只照差異表寫案.
- **函數、Symbol、`toJSON` 回 `undefined` 之回傳值**:`JSON.stringify` 只丟掉 `output` 鍵而不拋錯,使用者端以 `output !== undefined` 辨識回覆,故永懸.判定放在函數回傳值處(`isOmitted`);`toJSON` 於判定與送出各被呼叫一次,第二次才回 `undefined` 之有狀態 `toJSON` 仍會缺鍵(病態,與 w-comor-mqtt 之參考實作同).
- **使用者端測 `opt` 未給或非一般物件時不連任何位址**:修前版會以預設 `url` 連 `localhost:8080`(本機可能有他人之服務).暫時把 socket.io-client 之 `Manager.prototype.open` 換成空函數即無任何連線;要看送出之 token 時,以 `socket.emitReserved('connect')` 觸發並攔截 `Socket.prototype.send`.
- 回覆之原始字串以原生使用者端收到之 `message` 事件內容斷言(即連線上實際送出者);stack 以自訂之 `e.stack` 標記字串斷言不外洩.
- 含孤立代理碼元之字串以 `String.fromCharCode(0xD800)` 組(編輯工具會先把跳脫序列解碼).

- **失敗時之備援回覆也會序列化遠端給之值**(2026-12-23):`send` 於序列化失敗時改送備援回覆,備援回覆仍帶請求之 `_id`;一則約 10 KB、`token` 不必有效之訊息(`_id` 為 `{"toJSON":0,"d":[[…5000 層…]]}`)使兩次 `JSON.stringify` 皆拋 RangeError,於 async 函數內成為未處理 rejection 而使行程結束(離開碼 1).修法為第二層攔截並改送不帶 `_id` 之固定錯誤.
- **重現時須帶非函數之 `toJSON` 鍵**:Node 26 之純巢狀陣列(5,000 與 100,000 層)序列化不拋錯,只用純巢狀會誤判為無此問題;案內先斷言「本引擎無法再序列化此 `_id`」為前提.
- **同組套件之一修過之防護須逐一核對其餘**:`w-comor-websocket` 先前已有此第二層保護與測試,本套件漏補.
