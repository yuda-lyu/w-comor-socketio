# 現況(state)

本檔記當前已開發功能之最新狀態(各功能做到哪裡、對應之規則帳本條目與測試檔、已知缺口與待辦、最近一次驗證或發布之版本),只記現況、不寫過程(過程見`sgud/exp/experience.md`).藍圖見`sgud/rule/rulebook.md`.

## 版本(最近驗證:2026-12-22,Node.js v24.22.1)

| 項目 | 現況 |
|---|---|
| 套件版號 | 1.0.105(`package.json`);晚於 1.0.105 之行為變更見 README〈Breaking changes (after 1.0.105)〉 |
| wsemi | `^1.9.122`(錯誤回覆用其 `cvErr`) |
| socket.io / socket.io-client | 4.8.4(事件歸屬見經驗 E1,斷線後緩衝見 E5) |
| @hapi/hapi | 21.4.14(外部伺服器之 `start()` 語意見經驗 E3) |
| 建置 | `dist/` 為發布時自動產製,本輪未動 |

## 功能

| 功能 | 現況 | 規則帳本 | 測試 |
|---|---|---|---|
| Server 啟動(內建 hapi:`port` 預設 8080,給了而無效即拋錯;`web.html` 與 socket.io 路徑) | 完成 | R5 | `api-server`〈R7〉〈REG〉 |
| Server 掛上外部 `serverHapi`(不加 route、不讀 `port`、未啟動者代為 `start()`) | 完成;呼叫端須於建立本服務前自行啟動(N8,文件化而未改行為) | R5,R11 | `api-server`〈RN8〉 |
| 遠端訊息入口(非 JSON 物件一律略過、不回覆) | 完成 | R1 | `api-server`〈R1〉 |
| 函數映射往返(getFuncs → 映射 → 呼叫,含巢狀名稱、並行呼叫) | 完成 | R2,R4 | `api-server`〈REG〉,`api-client`〈C6〉〈C7〉 |
| 函數名稱須為字串且同時在 `funcs` 與該 token 之 `allowed` | 完成;不得為陣列、物件、原型鏈名稱 | R2 | `api-server`〈R2〉 |
| 函數(與 `filterFuncs`)reject / 拋錯 → `cvErr` 之 `{ err, name?, code? }` + `reject: true` | 完成;憑證遮蔽、函數為 `[Function]`、不含 stack、永不拋錯;回覆之 `reject` 旗標只由本服務設定(請求所帶者不沿用);使用者端以 `W_COMOR_REMOTE_ERROR` reject | R2,R8,R14 | `api-server`〈R2〉〈R14〉,`api-client`〈C4〉 |
| 函數回傳值無法傳輸(函數、Symbol、`toJSON` 回 `undefined`、BigInt、循環參照、`toJSON` 拋錯)→ `{ err: 'can not serialize output' }` + `reject: true`,使用者端 reject;`undefined` → `null` | 完成 | R7,R15 | `api-server`〈R6〉〈R15〉 |
| `authenticate`(reject、拋錯、falsy 皆為驗證失敗) | 完成;給了而非函數即於建構時拋錯,訊息固定 `invalid opt.authenticate: must be a function`(undefined/null 視為未給;不建立 hapi、不綁埠) | R3,R5 | `api-server`〈R3〉〈RA〉 |
| `filterFuncs` 依 token 計算、複本傳入、與 `funcs` 取交集、呼叫時驗證 | 完成;每次呼叫重算(與 w-comor-mqtt 一致);給了而非函數即於建構時拋錯,訊息固定 `invalid opt.filterFuncs: must be a function` | R4,R5 | `api-server`〈R4〉〈RA〉 |
| 錯誤訊息固定詞彙(不回顯 token、函數名、input;找不到函數為 `can not find function`,與 w-comor-hapi 相同,w-comor-mqtt 尚為舊詞彙) | 完成 | R6 | `api-server`〈R8〉 |
| 伺服器端執行期失敗之回報出口(`createServer()`/`server.start()` 失敗、`onClientChange` 拋錯或 rejected → `opt.funLog(msg, { fn, reason })`,未給則 `console.warn`;訊息為固定詞彙 + 安全摘要,不依 `opt.debug`;不再有未處理 rejection) | 完成 | R12 | `api-server`〈RP〉(17 案) |
| 回覆序列化失敗之回覆(請求之 `_id` 本身無法再序列化時回不帶 `_id` 之固定錯誤,行程不結束);`undefined` → `null`;送出拋錯只記錄不成為未處理 rejection | 完成 | R7 | `api-server`〈R6〉 |
| `onClientChange`、`pathPolling`、`funcs` 篩選(只收函數) | 完成(特徵測試) | R5 | `api-server`〈RA〉 |
| opt 之讀取(兩端經 `getOptReader` 讀一次、不寫回;`undefined`/`null` 取預設,非一般物件即拒;`debug` 時無效值有固定詞彙之警告) | 完成 | R5 | `api-server`〈RA〉〈RD〉,`api-client`〈C1〉〈C9〉〈C10〉 |
| Client `opt.token` 給了而無效即 reject(K3 例外,不建立連線) | 完成 | R13 | `api-client`〈C1〉〈C10〉 |
| Client 呼叫失敗:輸入無法序列化或 `send` 拋錯 → `W_COMOR_INVALID_INPUT`(不送出、清除登記) | 完成 | R8 | `api-client`〈C2〉〈C8〉 |
| Client 回覆辨識(`output !== undefined`;0/false/''/null 為有效回覆) | 完成 | R8 | `api-client`〈C3〉 |
| Client 斷線:已送出者以 `W_COMOR_DISCONNECTED` reject;永久斷線(重連放棄、伺服器端主動中斷、`reconnection: false`)時連同緩衝者 reject,其後之呼叫立即 reject(`dead` 旗標) | 完成;仍會自動重連之中斷期間才發出之呼叫維持 socket.io 緩衝(不同於 w-comor-mqtt) | R8 | `api-client`〈C5〉〈C8〉 |
| Client `opt.reconn`(Manager 事件 `reconnect`) | 完成(舊版從未被呼叫) | R9 | `api-client`〈C5〉〈RN1〉 |
| Client `opt.error`(接 socket 之 `connect_error`:連線失敗,含重連之每次嘗試與伺服器端中介層拒絕;另用於取得函數名稱失敗) | 完成(行為變更:舊版 `ioc.on('error')` 不會被觸發,見 README〈Breaking changes〉) | R9 | `api-client`〈R9〉〈C8〉〈RN1〉 |
| 兩端 `send` 不帶回呼(避免 ack 登記洩漏) | 完成 | R10 | `api-server`〈R10〉,`api-client`〈R10〉 |

## 本輪 cs1209(2026-12-22,第 1209、1218 項)

- 伺服器端刪 `packErr` 改用 `cvErr`、函數輸出無法傳輸回固定詞彙、`opt` 未給取預設;使用者端 `opt.token` 給了而無效即拒(R13~R15).
- `cvErr` 於任務表列以外之邊界值亦與改前不同(空字串、`NaN`、`Map`、`Date`、深層物件等,見 README),已以〈R14〉釘住,是否接受待主控裁示.

## 測試(`npm test`,mocha `--parallel`;2026-12-22)

| 檔 | 內容 | 埠 |
|---|---|---|
| `test/all.test.mjs` | 既有占位案,不驗證行為 | — |
| `test/api-server.test.mjs` | 遠端訊息、函數名稱、驗證、函數名單、回覆序列化、port、opt(含 `authenticate`/`filterFuncs` 建構時拒收)、debug 警告、外部 hapi、執行期失敗之回報出口(〈RP〉)、`cvErr` 回覆(〈R14〉)、無法傳輸之回傳值(〈R15〉)、迴歸、`send` 引數 | 8651 起(`Hapi.server` 替身強制為本機測試埠) |
| `test/api-client.test.mjs` | opt 與 debug 警告、`opt.token`/`opt` 拒絕(〈C10〉)、呼叫失敗、斷線與重連、永久斷線與資源清理(含白箱模擬未送出之緩衝呼叫)、函數名稱綁定、socket.io-client 事件歸屬、`opt.error` 接 `connect_error`(〈R9〉)、`send` 引數 | 8751 起 |
| `test/tools/comorSocketioTools.mjs` | 輔助:本機伺服器、`Hapi.server` 記錄替身與假 hapi(`fakeHapiServer`、`fakeExternalHapi`,可注入 register/route/start 失敗)、占用埠(`occupyPort`)、回報收集器(`mkSink`)、`console.warn` 攔截(`mockWarn`)、原生 socket.io 使用者端、未處理 rejection 收集器、夾具伺服器、使用者端內部狀態攔截器 | — |

- 全套結果:353 passing(`npm test`,2026-12-23 Node.js v26.15.1;其中 5 案為極深 `_id` 之回覆);前一輪 348 passing,api-client、api-server 兩檔各單跑 20 次皆綠(於補最後一案前).eslint(改動檔)0 問題,JSDoc 無 ERROR.修前版(HEAD 源碼之鏡像,跑同一批測試):273 綠 / 74 紅(紅者為本輪任務表列之缺陷與新行為).
- 變異驗證(本輪改動行):52 項首輪殺 48;存活 4 項中 1 項補案後轉殺,3 項等價(`isEncodable` 之 catch、`core()` 之回傳值、`opt` 型別 guard 與 `rd.strict` 互為備援).
- 全套期間之 TIME_WAIT:單輪全套約增 450~470 條,無埠耗盡現象(2026-12-07 量測).

## 已知缺口與待辦(範圍外,未修;主控已裁示併入共用內核議題者標明)

已裁示並完成者(不再列為缺口):`opt.error` 接 `connect_error`(R9)、伺服器端 `createServer()` 啟動失敗與 `onClientChange` 失敗之回報出口(R12)、`authenticate`/`filterFuncs` 非函數於建構時拒收(R5)、找不到函數之詞彙對齊 w-comor-hapi(R6);`filterFuncs` 自身之錯誤訊息維持經函數拒絕之同一出口轉出(主控裁示保留,由作者負責;現經 `cvErr`,憑證遮蔽);使用者端 `W_COMOR_INVALID_INPUT` 之訊息維持現狀(主控裁示保留).

1. **初次取得函數名稱因伺服器端驗證失敗**(回 `{ err }`、無 `sys`):使用者端回傳之 Promise 不落定;併入共用內核議題.
2. **使用者端重連後 `wo` 之原地更新**:目前重建 `wo`,已 resolve 之舊物件不更新;併入共用內核議題.
3. **使用者端 `new SocketIOClient` 建立時拋錯**(只 `console.log` 後 return,回傳之 Promise 不落定)與**無 `close()`**(w-comor-mqtt 有):既有行為,範圍外,併入共用內核議題.
4. **三套 `w-comor-*` 共用內核之抽取**(盤查報告 CS14):不做(主控裁示:先修缺陷).
5. **`test/all.test.mjs`** 為占位案,待決定保留或移除.
6. **w-comor-mqtt 之找不到函數詞彙**仍為舊式(`can not find: <name>`),待其自身之輪次對齊(本套件不改他套件).
