# 現況(state)

本檔記當前已開發功能之最新狀態(各功能做到哪裡、對應之規則帳本條目與測試檔、已知缺口與待辦、最近一次驗證或發布之版本),只記現況、不寫過程(過程見`sgud/exp/experience.md`).藍圖見`sgud/rule/rulebook.md`.

## 版本(最近驗證:2026-12-07,Node.js v24.22.1)

| 項目 | 現況 |
|---|---|
| 套件版號 | 1.0.93(2026-12-07 發布,含第 975 項 cs975、cs975b 之改動;見 README〈Breaking changes (1.0.93)〉;主控重跑全套 242 通過) |
| wsemi | `^1.9.104`(已為最新版) |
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
| 函數 reject / 拋錯 → `{ err, name, code? }` + `reject: true` | 完成;不含 stack;`packErr` 自身不拋錯(敵意 reject 值回 `{ err: 'unknown error' }`);回覆之 `reject` 旗標只由本服務設定(請求所帶者不沿用);使用者端以 `W_COMOR_REMOTE_ERROR` reject | R2,R8 | `api-server`〈R2〉,`api-client`〈C4〉 |
| `authenticate`(reject、拋錯、falsy 皆為驗證失敗) | 完成;給了而非函數即於建構時拋錯,訊息固定 `invalid opt.authenticate: must be a function`(undefined/null 視為未給;不建立 hapi、不綁埠) | R3,R5 | `api-server`〈R3〉〈RA〉 |
| `filterFuncs` 依 token 計算、複本傳入、與 `funcs` 取交集、呼叫時驗證 | 完成;每次呼叫重算(與 w-comor-mqtt 一致);給了而非函數即於建構時拋錯,訊息固定 `invalid opt.filterFuncs: must be a function` | R4,R5 | `api-server`〈R4〉〈RA〉 |
| 錯誤訊息固定詞彙(不回顯 token、函數名、input;找不到函數為 `can not find function`,與 w-comor-hapi 相同,w-comor-mqtt 尚為舊詞彙) | 完成 | R6 | `api-server`〈R8〉 |
| 伺服器端執行期失敗之回報出口(`createServer()`/`server.start()` 失敗、`onClientChange` 拋錯或 rejected → `opt.funLog(msg, { fn, reason })`,未給則 `console.warn`;訊息為固定詞彙 + 安全摘要,不依 `opt.debug`;不再有未處理 rejection) | 完成 | R12 | `api-server`〈RP〉(17 案) |
| 回覆序列化失敗之回覆;`undefined` → `null`;送出拋錯只記錄不成為未處理 rejection | 完成 | R7 | `api-server`〈R6〉 |
| `onClientChange`、`pathPolling`、`funcs` 篩選(只收函數) | 完成(特徵測試) | R5 | `api-server`〈RA〉 |
| opt 之讀取(兩端經 `getOptReader` 讀一次、不寫回;`debug` 時無效值有固定詞彙之警告) | 完成 | R5 | `api-server`〈RA〉〈RD〉,`api-client`〈C1〉〈C9〉 |
| Client 呼叫失敗:輸入無法序列化或 `send` 拋錯 → `W_COMOR_INVALID_INPUT`(不送出、清除登記) | 完成 | R8 | `api-client`〈C2〉〈C8〉 |
| Client 回覆辨識(`output !== undefined`;0/false/''/null 為有效回覆) | 完成 | R8 | `api-client`〈C3〉 |
| Client 斷線:已送出者以 `W_COMOR_DISCONNECTED` reject;永久斷線(重連放棄、伺服器端主動中斷、`reconnection: false`)時連同緩衝者 reject,其後之呼叫立即 reject(`dead` 旗標) | 完成;仍會自動重連之中斷期間才發出之呼叫維持 socket.io 緩衝(不同於 w-comor-mqtt) | R8 | `api-client`〈C5〉〈C8〉 |
| Client `opt.reconn`(Manager 事件 `reconnect`) | 完成(舊版從未被呼叫) | R9 | `api-client`〈C5〉〈RN1〉 |
| Client `opt.error`(接 socket 之 `connect_error`:連線失敗,含重連之每次嘗試與伺服器端中介層拒絕;另用於取得函數名稱失敗) | 完成(行為變更:舊版 `ioc.on('error')` 不會被觸發,見 README〈Breaking changes〉) | R9 | `api-client`〈R9〉〈C8〉〈RN1〉 |
| 兩端 `send` 不帶回呼(避免 ack 登記洩漏) | 完成 | R10 | `api-server`〈R10〉,`api-client`〈R10〉 |

## 測試(`npm test`,mocha `--parallel`;2026-12-07)

| 檔 | 內容 | 埠 |
|---|---|---|
| `test/all.test.mjs` | 既有占位案,不驗證行為 | — |
| `test/api-server.test.mjs` | 遠端訊息、函數名稱、驗證、函數名單、回覆序列化、port、opt(含 `authenticate`/`filterFuncs` 建構時拒收)、debug 警告、外部 hapi、執行期失敗之回報出口(〈RP〉)、迴歸、`send` 引數 | 8651 起(`Hapi.server` 替身強制為本機測試埠) |
| `test/api-client.test.mjs` | opt 與 debug 警告、呼叫失敗、斷線與重連、永久斷線與資源清理(含白箱模擬未送出之緩衝呼叫)、函數名稱綁定、socket.io-client 事件歸屬、`opt.error` 接 `connect_error`(〈R9〉)、`send` 引數 | 8751 起 |
| `test/tools/comorSocketioTools.mjs` | 輔助:本機伺服器、`Hapi.server` 記錄替身與假 hapi(`fakeHapiServer`、`fakeExternalHapi`,可注入 register/route/start 失敗)、占用埠(`occupyPort`)、回報收集器(`mkSink`)、`console.warn` 攔截(`mockWarn`)、原生 socket.io 使用者端、未處理 rejection 收集器、夾具伺服器、使用者端內部狀態攔截器 | — |

- 全套結果:242 passing(`npm test` 平行 5 次與單進程 `--no-parallel --exit` 1 次皆全綠;api-server 168、api-client 73、其餘為占位案與輔助)=前一輪 207 + 本輪新增 35 案(〈RP〉17、〈R9〉4、〈RA〉建構時拒收之補強 14).eslint(`npx eslint --ext .mjs src test`)0 問題.前一輪之修前版(HEAD 源碼之鏡像,跑同一批最終測試):api-client 69 案 22 綠 / 47 紅,api-server 137 案 36 綠 / 101 紅(綠者為合法呼叫不變之回歸守門).本輪修前(前一輪成果之源碼,跑本輪新測試):RP 17 案 2 綠 / 15 紅,R9 與 C8 之 5 案 1 綠 / 4 紅,其餘 server 案 133 綠 / 18 紅(皆為找不到函數之詞彙).
- 變異驗證:前一輪 397 個變異殺 376、存活 21;補 8 案後重跑該 21 個,殺 8、餘 13 個皆判等價(預設值只經 `isfun`/`isestr` 取用、`rd.strict` 只在未給時取預設、`false` 與 `undefined` 同為假等),0 個未處置.本輪只變異本輪改動之行(使用者端 `connect_error` 接線 6 行、伺服器端 `report`/`changeClients`/回報呼叫/詞彙/建構時拒收等):50 個變異殺 50、存活 0.
- 全套期間之 TIME_WAIT:單輪全套約增 450~470 條(基線 516 → 峰值 983);連跑 6 輪(約 107 秒)自 1277(含先前變異驗證之殘留)累積至 4007,本機 TCP 連線總數 4054 以內,無埠耗盡現象.
- 外部審查:兩位外部審查者(不同模型)各審一端,共提出 25 條,核對後屬實或部分屬實 20 條、誤報 5 條;兩項真缺陷(`packErr` 遇敵意 reject 值;永久斷線後之呼叫永懸)已修,其餘採納者已補測試或文件.

## 已知缺口與待辦(範圍外,未修;主控已裁示併入共用內核議題者標明)

已裁示並完成者(不再列為缺口):`opt.error` 接 `connect_error`(R9)、伺服器端 `createServer()` 啟動失敗與 `onClientChange` 失敗之回報出口(R12)、`authenticate`/`filterFuncs` 非函數於建構時拒收(R5)、找不到函數之詞彙對齊 w-comor-hapi(R6);`filterFuncs` 自身之錯誤訊息維持經 `packErr` 原樣轉出(主控裁示保留,與函數自身 reject 同,由作者負責);使用者端 `W_COMOR_INVALID_INPUT` 之訊息維持現狀(主控裁示保留).

1. **初次取得函數名稱因伺服器端驗證失敗**(回 `{ err }`、無 `sys`):使用者端回傳之 Promise 不落定;併入共用內核議題.
2. **使用者端重連後 `wo` 之原地更新**:目前重建 `wo`,已 resolve 之舊物件不更新;併入共用內核議題.
3. **使用者端 `new SocketIOClient` 建立時拋錯**(只 `console.log` 後 return,回傳之 Promise 不落定)與**無 `close()`**(w-comor-mqtt 有):既有行為,範圍外,併入共用內核議題.
4. **三套 `w-comor-*` 共用內核之抽取**(盤查報告 CS14):不做(主控裁示:先修缺陷).
5. **`test/all.test.mjs`** 為占位案,待決定保留或移除.
6. **w-comor-mqtt 之找不到函數詞彙**仍為舊式(`can not find: <name>`),待其自身之輪次對齊(本套件不改他套件).
