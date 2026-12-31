# 現況(state)

本檔記當前已開發功能之最新狀態(各功能做到哪裡、對應之規則帳本條目與測試檔、已知缺口與待辦、最近一次驗證或發布之版本),只記現況、不寫過程(過程見`sgud/exp/experience.md`).藍圖見`sgud/rule/rulebook.md`.

## 版本(最近驗證:2027-01-01,Node.js v26.15.1)

| 項目 | 現況 |
|---|---|
| 套件版號 | 1.0.112;其後之行為變更見 README〈Breaking changes (after 1.0.112)〉 |
| wsemi | `^1.9.135`(用其 `getOptReader`、`getDiag`、`cvErr`、`genErr`、`getErrorMessage`、`pm2resolve`、`pmTimeout`、`chkOrmStr`、`getGlobal`) |
| socket.io / socket.io-client | 4.8.4(事件歸屬見經驗 E1,斷線後緩衝見 E5,關閉見 E12) |
| engine.io / ws | 6.6.13 / 8.23.4,列為本套件之依賴以定其下限(R29) |
| @hapi/hapi | 21.4.15(外部伺服器之 `start()` 語意見經驗 E3) |
| 建置 | `dist/` 為發布時自動產製;`src/util/` 併入兩支產物;伺服器端不再匯入 `@hapi/inert`(只有 `srv.mjs` 使用) |

## 功能

測試欄之簡稱見規則帳本 §4.

| 功能 | 現況 | 規則帳本 | 測試 |
|---|---|---|---|
| Server 啟動:回傳 Promise,resolve `{ port, close }`;選項無效與啟動失敗以 reject 回應 | 完成;`opt.funcs` 讀不到者亦拒絕;`port` 收 `0`,`host` 未給即監聽全部介面 | R5,R17 | 〈R7〉〈RP〉,close,transfer |
| Server 掛上外部 `serverHapi`(不加任何路由、未啟動者代為 `start()`,失敗先卸下) | 完成;`port` 與 `host` 仍檢查;讀取即拋錯者拒絕;呼叫端自行啟動者須先於建立本服務 | R5,R11 | 〈RN8〉,close |
| Server `close()` | 完成;外部伺服器不停止,所掛之 `upgrade`、`close`、`listening` 監聽移除,同路徑可重建;重入(含於 `onClientChange` 內)得同一個 Promise;交握途中關閉者其連線於建立時即中斷;仍在等候驗證或過濾之請求通過後仍會執行,結果不送出 | R17 | close,close-reentry |
| 遠端訊息入口(不是 JSON 物件者不回覆) | 完成 | R1 | 〈R1〉,guard |
| 只收文字訊息,收到二進位者中斷該連線 | 完成;三種傳輸皆驗,含未加入命名空間者 | R25 | guard |
| 函數映射往返(getFuncs → 映射 → 呼叫,含巢狀名稱、並行呼叫) | 完成;名稱以路徑解讀,結果與名單次序無關,不提供之名稱略過而不留空的上層 | R2,R4,R21 | 〈REG〉〈C6〉〈C7〉,client-guard,client-bind |
| 函數名稱須為字串且同時在 `funcs` 與該 token 之 `allowed` | 完成 | R2 | 〈R2〉 |
| 函數名單與函數本體於建立時取一次 | 完成(晚於 1.0.112);其後增刪改 `opt.funcs` 不影響已建立之服務,`this` 為所給之 `opt.funcs` | R30 | funcs |
| `getFuncs` 為保留名稱,不列入名單並提示一次 | 完成 | R26 | transfer |
| `authenticate` 恰為 `true` 才通過,有時限 | 完成;未給者全部放行並提示一次 | R3,R19 | 〈R3〉〈RA〉,guard |
| `filterFuncs` 依 token 計算、呼叫時驗證,有時限,失敗只回固定訊息 | 完成;每次呼叫重算 | R4 | 〈R4〉〈RA〉,guard |
| 沒有正常完成之呼叫一律 `reject: true`,使用者端一律 reject | 完成 | R16 | guard,client-guard |
| 函數 reject / 拋錯 → `cvErr` 之 `{ err, name?, code? }` | 完成 | R2,R14 | 〈R2〉〈R14〉〈C4〉 |
| 輸入與函數回傳值無法傳輸 → `can not serialize input`(不送出)、`can not serialize output`;`undefined` → `null` | 完成;值只序列化一次;各種值經傳輸後成為何值見 README 之表 | R7,R8,R15 | 〈R6〉〈R15〉,transfer,json,unit-util |
| 回覆只含 `_id`、`output`、`reject`;每則請求皆有回覆 | 完成;請求之 `_id` 無法再序列化時回不帶 `_id` 之固定錯誤 | R2,R7 | 〈R6〉,guard |
| 錯誤訊息固定詞彙 | 完成;四套件同詞彙 | R6 | 〈R8〉,guard |
| 診斷出口(`opt.funLog`、`opt.logDetail`) | 完成 | R12 | 〈RP〉,guard |
| 單則訊息上限 `opt.maxMessageBytes` | 完成;預設 1000000;伺服器端之回覆不受此限 | R18 | guard,transfer |
| 不提供任何檔案:自建伺服器沒有任何路由,亦不供應 socket.io 自帶之使用者端檔案 | 完成;網頁由使用方以外部 `serverHapi` 提供(`srv.mjs` 為範例) | R20 | guard |
| 請求目標不含路徑者回 400 | 完成 | R22 | guard |
| `onClientChange`(傳複本)、`pathPolling`(須與以網址解析後之路徑相同,晚於 1.0.112)、`funcs`(須為一般物件) | 完成 | R5,R12 | 〈RA〉,guard,unit-util |
| opt 之讀取(讀一次、不寫回、`debug` 時警告含未宣告之鍵) | 完成 | R5 | 〈RA〉〈RD〉〈C1〉〈C9〉〈C10〉 |
| Client `token`、`url`、`ioSettings` 給了而無效、無法建立連線物件 → reject | 完成 | R13 | 〈C1〉〈C10〉,client-guard |
| Client `opt.url` 只解析一次,以解析後之主機重新組出網址再連線 | 完成;主機與埠之後只收空或 `/`、查詢參數與 `#`,其他路徑拒絕(socket.io 當成命名空間而永遠連不上);Node.js 與瀏覽器建置檔皆驗;瀏覽器另收以 `/` 開頭之相對網址,規則相同;去頭尾空白後不可含空白、控制字元或格式字元(後者晚於 1.0.112);`ioSettings.path` 給了須與以網址解析後之路徑相同(晚於 1.0.112);`ioSettings.retries` 固定為 0,`ioSettings.autoConnect` 固定為 `true`;`ioSettings.forceNew` 預設 `true`,各使用者端自有一條連線(晚於 1.0.112) | R23 | client-url,client-iosettings |
| Client 呼叫失敗以 `err.code` 分辨,必定落定 | 完成;含序列化途中關閉、心跳逾期後之首個呼叫、不完整之回覆(`invalid reply`) | R8 | 〈C2〉~〈C5〉〈C8〉,client-guard,close,transfer |
| Client 斷線與永久斷線 | 完成;仍會自動重連之中斷期間才發出之呼叫維持 socket.io 緩衝(不同於 w-comor-mqtt);是否自動重連以建立時之 `ioSettings.reconnection` 為準;被伺服器端拒絕而不再重連者、不自動重連而連不上者視為永久斷線;尚未取得名單而永久斷線者,建構之 Promise 以 `W_COMOR_DISCONNECTED` 失敗;永久斷線後離開連線,已失敗之呼叫不再送出(晚於 1.0.112) | R8,R27 | 〈C5〉〈C8〉,client-guard,nofuncs,client-leave |
| Client `close()` | 完成;重入得同一個 Promise;緩衝而未送出者捨棄,所掛監聽皆移除;其後不再通知任何回呼 | R17,R24 | close,close-reentry |
| Client `opt.reconn`、`opt.error`(連線失敗、名單失敗) | 完成;沒有可用之 `opt.error` 而名單失敗(含尚未取得名單之連線失敗)者,`debug` 為 `true` 時每個行程提示一次;連線錯誤為遮蔽憑證後之複本(晚於 1.0.112) | R9,R21,R28,R32 | 〈C5〉〈R9〉〈RN1〉,client-guard,nofuncs,client-leave |
| Client 之回呼拋錯不影響重連、取得名單與各呼叫,例外照樣浮現 | 完成;四套件同一份 `callUser` | R24 | callback |
| 兩端 `send` 不帶回呼 | 完成 | R10 | 〈R10〉 |
| 相依宣告與實際載入一致 | 完成 | R31 | unit-deps |

## 測試(`npm test`,mocha `--parallel`)

- 檔案與內容見規則帳本 §4.埠:被測伺服器一律 port 0;夾具伺服器自 8651、8751、8851、8901、8951 起.
- 全套(2027-01-01,Node.js v26.15.1,wsemi 1.9.134):865 passing、0 failing,連跑 2 次;依賴升為 wsemi 1.9.135 後主控另跑一次相同.各檔案數:all 1、api-callback 11、api-client 109、api-client-bind 23、api-client-guard 73、api-client-iosettings 17、api-client-leave 20、api-client-url 20、api-close 31、api-close-reentry 20、api-funcs 6、api-json 10、api-nofuncs 103、api-server 266、api-server-guard 105、api-transfer 35、api-upgradeAbort 2、unit-deps 3、unit-util 10
- cm1884(2027-01-01)之範圍:永久終止後離開連線(R27)、各自一條連線與路徑之檢查(R23)、`opt.funcs` 於建立時取一次(R30)、相依宣告之守門(R31)、連線錯誤不含憑證(R32).機械變異(該輪改動行,不抽樣):101 項,首輪被殺 87,補測試或補選測試檔重跑後轉被殺 13,等價 1(`pathPolling` 未給時之 null 與 undefined,只有一處使用),未處置 0
- 變異驗證(2026-12-26,當日改動之行):220 項機械變異,轉紅 217、等價 3(同一個 try 內重拋之訊息、未使用之預設值、`slice` 之起點),逾時 0;逐項改回 22 項皆轉紅.連線永久終止之落定(R27)與名單失敗之提示(R28)、`ioSettings.autoConnect` 之固定(R23)另以逐項改回 24 項驗證,皆轉紅
- 變異驗證(2026-12-25,較早之改動):未跑完.當時 `src/` 之改動行共 683 項機械變異:沿用前次判殺 176(該行文字、運算子、取代文與判殺之案皆未變;前次以單案逾時收場者不沿用)、本次跑 12 皆殺、存活 0、逾時 0,未跑 495(伺服器端 230、使用者端 265).網址之解析(R23)、名單之綁定(R21)與 `serverHapi` 之讀取(R5)另以 73 項自訂變異驗證,皆轉紅;回呼之呼叫(R24)、只收文字訊息(R25)、斷線後之處置與序列化途中關閉(R8)、`ioSettings.path`(R23)、不供應自帶檔案(R20)與啟動紀錄之網址(R17)另以 34 項自訂變異驗證,32 項轉紅,2 項等價(只拒宣告帶附件之文字者,與解析後才中斷者:單獨之二進位由 socket.io 自行中斷,事件之分派晚於中斷,結果相同);網址之路徑與相對網址(R23)、未加入命名空間之底層連線(R25)、共用連線時之關閉(R17)與無法建立連線物件之訊息(R13)另以 12 項自訂變異驗證,皆轉紅

## 已知缺口與待辦

1. 連線本身不驗證(每則訊息才驗證)、JSON 元素數無獨立上限:服務端檢測原則之大小與驗證順序一條因此只部分滿足;各另立一項.
2. 連線數上限、`opt.funcs` 之時限、函數取得呼叫者身分:各另立一項.
3. 使用者端重連後 `wo` 之原地更新:目前重建 `wo`,已 resolve 之舊物件不更新(其函數仍可呼叫);併入共用內核議題.
4. 四套 `w-comor-*` 共用內核之抽取:暫不做(主控裁示).
5. `test/all.test.mjs` 為占位案,待決定保留或移除.
6. 其餘已知限制見規則帳本〈已知限制〉.
