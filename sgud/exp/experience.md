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
- **mocha 以 `--no-parallel` 單檔跑而不自行結束者**,為案內留有未關閉之伺服器或仍在重連之使用者端(未給 `ioSettings` 者重連不限次數):找出該案並於案末關閉,不以 `--exit` 掩蓋;`npm test` 為平行模式,worker 由主程序結束,看不出有無遺留.
- **夾具伺服器之關閉**:路徑不符之請求(如使用者端用錯 `path`)不會被 engine.io 回應,`http.Server.close()` 因而不返回,須先 `closeAllConnections()`.
- **使用者端之收尾**:以 `pm.close()` 關閉(晚於 1.0.106 起);直接使用原生 socket.io-client 者給 `reconnection: false` 或有限之 `reconnectionAttempts`,以免伺服器關閉後重連計時器殘留.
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

- **失敗時之備援回覆亦須能處理無法再序列化之 `_id`**(2026-12-23):`send` 於序列化失敗時改送備援回覆,備援回覆仍帶遠端給之 `_id`,其本身亦可能無法再序列化.修法為第二層攔截並改送不帶 `_id` 之固定錯誤.可解析之值不代表可再序列化;案內須先斷言「本引擎無法再序列化此值」為前提,否則測不到.
- **同組套件之一修過之防護須逐一核對其餘**:`w-comor-websocket` 先前已有此第二層保護與測試,本套件漏補.

## E12 驗證恰為 true、關閉、回傳 Promise(2026-12-24)

- **伺服器端關閉只能用 `io.engine.close()`**:`io.close()` 會連使用方之 http 伺服器一起關閉;`io.disconnectSockets(true)` 使使用者端視為伺服器端主動中斷而不再重連(E5).另須自行移除 `upgrade` 監聽:engine.io 掛上後不提供卸下之方法,留著者會在同一外部伺服器重建同路徑之服務時,先一步拒絕 WebSocket 連線.以掛上前後之差集取得自己之監聽.
- **使用者端關閉不可無條件等引擎之 `close` 事件**:本套件之使用者端與使用方直接以 socket.io-client 連往同主機其他命名空間者共用一條連線,關閉其一時引擎不會關閉.只在 `readyState` 為 `closing` 時才等,並設上限.共用之 Manager 上只移除自己所掛之監聽.
- **`async` 函數不可用 `new` 呼叫**:要同時支援 `new` 與直接呼叫並回傳 Promise,外層維持一般函數而回傳內部 async 函數之結果.async 函數於第一個 `await` 之前為同步執行,故「建構當下即掛上」仍成立.
- **檢查函數之失敗分類**:`pm2resolve` 對 `{ reason: 'cancelled' }` 之拒絕值回 `state` 為 `'cancelled'`,故失敗一律以 `!== 'success'` 判定.逾時與一般拋錯於安全摘要(類別、代碼)中完全相同,須以標籤區分.
- **`genErr` 遇空字串之訊息會拋錯**:於回覆處理內拋出會使該次呼叫永不落定,故先以 `|| 'unknown error'` 保證非空.
- **測試之等待上限**:整機滿載時 2~5 秒之防懸置上限可能先到期而轉紅,且每次紅的案不同.只作防懸置之上限一律放寬;斷言「不落定」之觀察窗才用短者.
- **測試替身不可換掉拋錯所在之函數**:為免連網而把 `Manager.open` 換成空函數後,`ioSettings.path` 為數字者不再於建立連線物件時拋錯,該案得到 `pending`.此類情形不套替身(拋錯早於任何連線).
- **斷言之訊息引數不可傳 `undefined`**:Node.js 26 之 `assert` 於不相符時改拋引數型別之錯誤,看不到差異.包裝函數之訊息引數須有預設值.
- **取修前結果時先核對案數**(E9 同一教訓再現):修前沒有 `close`,且會走到被測試之連線守門擋下之位址,兩者皆使 `afterEach` 拋錯而中止其後之案.以 `--dry-run` 之案數比對實跑案數;修前複本之收尾鉤子改為容忍與記錄.
- **變異用之複本須含執行時所讀之檔**:伺服器端路由提供 `web.html` 與 `dist/` 之檔,複本只有 `src`、`test` 時相關案於基準即紅,變異工具隨之中止.
- **已掛上而啟動失敗**者須先卸下再 reject:否則使用方拿不到 `close`,其後自行啟動該外部伺服器時,失敗之服務仍會回應.

## E13 網址只解析一次、名單以路徑綁定(2026-12-24)

- **同一個 `opt.url` 有多份解析,結果不同**:socket.io-client(engine.io-client)以自己之正則解析一次;Node.js 之長輪詢再由 xmlhttprequest-ssl 以 `url.parse` 解析,WebSocket 由 ws 以 `new URL()` 解析;瀏覽器則由原生 `XMLHttpRequest` 與 `WebSocket` 解析.先以 `new URL()` 檢查再把原字串交出,檢查者與連線者即可能不是同一個主機.改為解析一次、以解析後之主機重新組出後,約 148 萬筆網址(收下約 73 萬筆)於兩種環境皆無一筆不同.
- **engine.io-client 之解析有三個不易預期之處**:協定只認小寫;以全字串之第一個 `[` 與第一個 `]` 判定 IPv6 主機,故查詢參數含方括號者(如 `?a[0]=1`)其主機被截斷,重新組出時須把主機之後之方括號編碼(查詢參數由其解碼後再編碼,伺服器端收到者不變);沒有所列四種協定者,於瀏覽器補上頁面之協定,於 Node.js 補上之協定為 `undefined`.
- **相對網址**:瀏覽器把 `/` 之後之反斜線視同斜線,並先去除定位與換行字元,故 `/\主機` 為另一個主機;補全後與其他網址依同一規則判定即可:`/\主機`、`/` 後接定位字元再接主機者皆因路徑不是空或 `/` 而拒絕,不必另行排除字元.
- **量測實際連線之對象**:於 `net.Socket.prototype.connect` 攔下即得主機與埠,不需起收件之伺服器,兩種傳輸皆經此處(https 者之 TLS socket 亦同);交出之網址由 socket.io-client 之 `Manager` 之 `uri` 取得.
- **瀏覽器建置檔之驗證不需瀏覽器**:子行程以 `registerHooks` 把 `socket.io-client` 指到其 `dist/socket.io.js`,掛上替身 `location`、`XMLHttpRequest`、`WebSocket` 後才載入被測物;頁面之主機須與各網址者不同,否則看不出改連頁面主機.
- **大量資料之案不用計時輪詢**:Windows 之計時器約 15 毫秒一格,每筆等一格即使 1500 筆耗時近半分鐘;全程不經網路與計時器者改以讓出事件迴圈等待,10000 筆約 4 秒.
- **名稱互相衝突之處置不可依原字串與名單次序**:`set` 逐名設定時,後到者可取代先到者,且同一處有多種寫法;先剖析成路徑、排序,再沿自有屬性逐段建立,結果才與次序無關(R21).

## E14 回呼拋錯、只收文字訊息、連線狀態之判定(2026-12-24)

- **socket.io-client 之狀態須問當事者**:是否會自動重連問 Manager 之 `reconnection()`,不讀呼叫端所給之設定物件(建立後可能被改寫);是否不再重連問 `socket.active`(中斷與 `connect_error` 皆適用);是否已送出看 `sendBuffer` 有無增加,不看 `connected`:心跳已逾期而尚未觸發 `disconnect` 時,`connected` 仍為 `true`,而該則已進入緩衝.
- **把使用端回呼之拋錯改為下一輪事件迴圈拋出後,原以「不成為兩次通知」為判準之案須改寫**:例外已成為 `uncaughtException`,於同一行程內會使 mocha 判該案失敗.改於子行程以 `process.on('uncaughtException')` 收下並核對為同一個物件.
- **序列化會執行使用端之程式**:`JSON.stringify` 呼叫輸入之 `toJSON` 與存取器,其內可呼叫 `close`;狀態之判定須置於序列化之後.
- **socket.io 預設會供應自己之使用者端檔案**:該供應以 `request` 監聽掛上,不在 hapi 之 `server.table()` 內,故只比對路由表看不出;須以實際請求驗證.
- **於 engine.io 之 `packet` 事件即可判定訊息種類**:早於 `data` 事件與 socket.io 之解析;於其內中斷連線後,該則不再往下交.
- **量記憶體之案不以固定時間取樣**:連線中斷後,底層關閉前仍持有所收內容,固定等 50 毫秒取樣會偶發轉紅;改為反覆回收並等到降至界線以下,會累計者則等到逾時.
- **hapi 之 `info.uri` 對 IPv6 位址不加方括號**,且於建構時即決定;使用方自訂 `uri` 者原樣輸出,只在其含未加方括號之監聽位址時才補.

## E15 網址之路徑、底層連線與命名空間(2026-12-24)

- **socket.io-client 把網址之路徑當成命名空間**,不是請求之路徑:伺服器沒有該命名空間者回 `Invalid namespace`,Socket 之 `active` 為 `false` 而不再重連,只觸發一次 `connect_error`.請求之路徑由 `ioSettings.path` 決定.
- **收緊某一部分之規則後,須逐列檢查既有之不可用案是否仍由原規則所拒**:原本帶路徑之案(如驗協定、埠、主機字元者)會改由路徑之規則拒絕,原規則被拿掉亦不轉紅.各案只留一處不合規則者.
- **底層連線先於命名空間**:`io.engine` 之 `connection` 於底層連線建立時觸發,`io` 之 `connect` 於使用者端送出 CONNECT 後才觸發.要對每條連線自第一則起設限者須掛於前者;以原生使用者端連上後才送出之測試分不出兩者,須以 `Manager` 開啟後不建立命名空間者驗證.
- **長輪詢之單則過大者,伺服器只回 413 而不中斷該連線**,中斷者為 socket.io-client;WebSocket 則由伺服器中斷.

## E16 組包、重入關閉、交握途中關閉(2026-12-26)

- **判定與送出須為同一次序列化**:先組 `{ [key]: v }` 之字串,得 `{}` 即為無法傳輸,其後以字串接上其餘欄位,不再序列化同一個值.測試以 `toJSON` 之呼叫次數為 1 斷言,並含依鍵、依次數回傳不同值者.
- **無法傳輸分兩種**:會拋錯者(BigInt、循環)與序列化後消失者(函數、Symbol、`toJSON` 回傳 `undefined`),檢查與測試皆須兩種並列;只以 `try/catch` 攔者只涵蓋前者.
- **冪等之關閉函數須先記下 Promise 再執行關閉動作**,並有「於使用端之回呼內再呼叫一次」之案:關閉動作之同步段即可能觸發回呼.
- **略過某名稱須於建立任何一層之前以整條路徑判定**.以列舉(一至三段,每段取自一般、受限、函數本身之屬性、數字)比對「操作物件內沒有空物件」,比逐例可靠.
- **網址之字元檢查須對所寫之原字串,早於解析**;帳密內之 `/`、`\`、`?`、`#` 依網址語法為主機段之結束,文件寫「須以百分比編碼」,不寫「內容不限」.
- **以列舉找全稱句之反例**:「任何」「不限」「一定」「皆」等句,交付前逐句找反例再定稿.
- **關閉之判定須有兩處**:交握之初檢(`allowRequest`)與底層連線建立時(`io.engine` 之 `connection`),兩者之間為非同步.測試以替身延後 `allowRequest` 之回呼,於其間關閉再放行.
- **每條連線先掛妥全部監聽,才通知 `onClientChange`**:使用端可於該通知內關閉服務.
- **socket.io 掛於 http 伺服器之監聽有 `request`、`upgrade`、`close`、`listening` 四種**:後三者以掛上前後之差集移除;`request` 取代原有者並轉呼叫之,不可移除.測試以重建前後之監聽數相同斷言.
- **由同一個埠提供網頁者**:`@hapi/inert` 與靜態路由由使用方自行註冊於 hapi 伺服器,再以 `opt.serverHapi` 給予;寫法見 `srv.mjs`.

## E17 連線永久終止時建構之 Promise 之落定(2026-12-26)

- **永久終止之情形須以實測列舉,不以既有出口之呼叫處為全集**:`reconnection` 為 `false` 而首次連不上者,socket.io-client 只觸發 `connect_error` 而不觸發 `disconnect`,其時 `active` 仍為 `true`,原未經 `giveUp`.
- **名單與中斷可於同一批封包先後送達**:取得名單後之處置為微任務,中斷之處置可能先執行;reject 延後一個微任務並於其時再判是否已關閉,名單已送達者即照常 resolve.
- **由永不落定改為 reject 後,既有測試凡未接住建構之 Promise 者皆成為未處理之 rejection**:以 `await settle(…)` 接住並斷言其 `code`,不以 `.catch(() => {})` 略過.
- **`getOptReader` 之 `rd.warn` 於每個行程內同一鍵與同一說明只輸出一次**:同檔多案須於各案前以 `getOptReader.resetWarned()` 重設,否則其後各案一律 0 則.
- **socket.io-client 以主機快取 Manager,`autoConnect` 以先建立者為準**:應用端先以 `autoConnect: false` 連往同一主機之其他命名空間者,其後本套件以 `true` 建立之 Socket 仍不連線.只固定自己之設定不足,須於建立後看 `active`;`ioc.connect()` 會開啟共用之 Manager,但不使應用端之 Socket 連線.
- **驗「建立時已開始連線」須於關閉前讀 `active`**:關閉後恆為 `false`.
- **只提示名單失敗而不提示連線失敗者,漏掉最常見之原因**:伺服器未啟動或網址寫錯時只有 `connect_error`,從未走到取名單.

## E18 永久終止後離開連線、各自一條連線、錯誤之遮蔽(2027-01-01)

- **`ioc.disconnect()` 不清除送出緩衝**:已以 `W_COMOR_DISCONNECTED` 失敗之呼叫仍留在 `sendBuffer`,應用端以同一個 Manager 重新開啟連線時會補送而使函數多執行一次.永久終止時須清空緩衝並移除本套件之監聽.
- **移除監聽不可與判定為永久終止同步進行**:`connect_error` 與其後之 `disconnect` 可能在同一輪先後發出,先移除者會少一次 `opt.close`.延後一個微任務,使同一輪之其餘監聽先執行完.
- **預設共用 Manager 使兩個使用者端共用一條連線**:後建立者之 `extraHeaders`、`query` 不生效,一端關閉或伺服器主動中斷時兩端皆受影響.預設改為 `forceNew: true`;要共用者明給 `false`.
- **engine.io-client 以 WebSocket 連線失敗時,錯誤之 `description` 為事件物件**:它持有整個連線,含完整網址與標頭,原樣交給 `opt.error` 即帶出權杖.另組一個錯誤且 `description` 只取 `type`、`message`、`error`,再以本次設定之憑證遮蔽;共用連線時原物件亦交給他人,不可改寫.驗證時以 `util.inspect`(含不可列舉與 `cause`)、`JSON.stringify` 與自寫走訪三種方式各查一次.
- **以網址解析後之路徑與所給者相同為準,不逐一列舉不可用之字元**:`?`、`#`、`\`、空白、非 ASCII 與 `.`、`..` 皆由同一個判斷涵蓋.
- **同一設定物件之引號須一致**(eslint `quote-props`):測試檔亦在檢查範圍,`--ext` 須含 `.mjs`.
- **只驗[應用端重新開啟後不送出]分不出有沒有離開連線**:刪去移除監聽或刪去 `ioc.disconnect()` 仍全綠.另驗共用之底層連線其後自動重連時,不再連上根命名空間、不觸發任何回呼.
- **驗錯誤之遮蔽須含[伺服器端以自訂訊息與附帶資料拒絕而其中含憑證]者**:只驗下層自己產生之錯誤時,不遮蔽 `message` 與 `data` 仍全綠.

## E19 改用共用核心、連線時驗證、被拒絕後再連(2027-01-02)

- **被 `io.use` 拒絕者,socket.io-client 不自動重連**:`active` 為 `false` 而只觸發一次 `connect_error`.須自行以 `ioc.connect()` 再連,次數、間隔、上限與增減比例取自 Manager 之設定,並於 `close()` 與永久終止時清除計時器.
- **`auth` 給函數者,每次連線(含重連)由 socket.io-client 呼叫一次**:首次用建立時已讀之 `opt.token`,其後重讀;無效者沿用前一個而不使重連中斷.使用端原本所給之 `ioSettings.auth`(物件或函數)須合併,不可覆蓋.
- **伺服器端之 `connectTimeout` 自底層連線起算至加入命名空間**,預設 45 秒:驗證於此期間執行,`opt.checkTimeoutMs` 較長者會在驗證完成前被中斷,故取較長者,並以計時器之上限 2147483647 為界.
- **測試以計時之毫秒數辨認計時器者,先查下層有沒有同值者**:心跳之 `pingInterval` 加 `pingTimeout` 亦為 45000 毫秒,只看數值會把兩者混為一談.
- **`forceNew` 為 `false` 之測試須用沒有用過之埠**:Manager 依主機與埠快取,同埠之前一案會留下其重連設定.
- **長輪詢之連線錯誤另帶 `context`(請求物件)**:另組錯誤時只取列明之欄位,不逐一剔除;測試斷言可讀鍵恰為 README 所載者,下層日後增加欄位時才會轉紅.另組者須沿用原錯誤之 `stack`,其首行含 `message`,故一併遮蔽.
- **改用共用核心後,盤點以[取用處]為單位**:核心自己之行為由該套件之測試涵蓋,本套件只驗每一處有沒有接上、引數有沒有傳對(`test/api-core.test.mjs`).
- **伺服器端於傳輸升級途中強制中斷連線者,使用者端收不到關閉之通知**,等到心跳逾時(約 45 秒)才重連:長輪詢已暫停而 WebSocket 尚未接手.屬下層行為;測試於收到請求當下即中斷者恰落於此期間,40 次中 4 次懸置.夾具伺服器改為不提供升級(`allowUpgrades: false`);要驗升級者以本套件之伺服器.
- **先探測可用埠、關閉後才監聽者,平行執行時會相撞**:十五個測試檔共用同一起始埠,兩個行程探測到同一埠而後者得 `EADDRINUSE`.夾具伺服器改為監聽 port 0,監聽後才由 `address()` 取埠.
- **套件內之資料夾刪除後,測試輔助工具內複製該夾者亦須改**:以檔名搜尋匯入找不到它,同系列套件曾因此使 10 個不相干之案轉紅.
