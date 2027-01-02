# w-comor-socketio
A http and websocket communicator in nodejs and browser. Mapping functions from nodejs to other end points, like a simple RPC.

![language](https://img.shields.io/badge/language-JavaScript-orange.svg) 
[![npm version](http://img.shields.io/npm/v/w-comor-socketio.svg?style=flat)](https://npmjs.org/package/w-comor-socketio) 
[![license](https://img.shields.io/npm/l/w-comor-socketio.svg?style=flat)](https://npmjs.org/package/w-comor-socketio) 
[![npm download](https://img.shields.io/npm/dt/w-comor-socketio.svg)](https://npmjs.org/package/w-comor-socketio) 
[![npm download](https://img.shields.io/npm/dm/w-comor-socketio.svg)](https://npmjs.org/package/w-comor-socketio) 
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-comor-socketio.svg)](https://www.jsdelivr.com/package/npm/w-comor-socketio)

## 定位
以socket.io溝通前後端並映射函數之RPC套件

## 何時用 / 不適用
- 適用:瀏覽器或Node.js使用端經socket.io(含長輪詢退路,斷線自動重連)像呼叫本地函數一樣呼叫Node.js伺服端函數(輸入為單一物件)
- 適用:呼叫失敗須依`err.code`分辨原因:伺服端未正常完成者(函數拒絕或拋錯、驗證不通過、無此函數或該token不可用、結果無法序列化)為`W_COMOR_REMOTE_ERROR`,再以`err.message`分辨;另有斷線、已關閉、輸入無法傳輸.四者皆為reject
- 適用:以`opt.authenticate`、`opt.filterFuncs`依token把關(連線時與每次呼叫),或以`opt.serverHapi`掛入既有hapi伺服器
- 適用:函數須知道呼叫者是誰:以`opt.getUserIdByToken`由token取得使用者識別碼,函數以第2引數`{ userId }`收到.本項只回答「是誰」,能動哪些資料仍由各函數自行判定
- 適用:要由程式停止伺服端(`close()`)與使用端(`client.close()`)
- 不適用:由本套件判定能動哪些資料.`opt.filterFuncs`限制的是「能呼叫哪些函數」,不是「能動哪些資料」;`input`內自報之身分不可當成授權依據
- 不適用:單次呼叫之輸入很大.單則訊息預設至多1,000,000位元組,以`opt.maxMessageBytes`調整;超過者不執行,且使用端之該連線中斷(WebSocket由伺服端中斷;長輪詢由伺服端回413,使用端隨之中斷),該連線等待中之呼叫皆以`W_COMOR_DISCONNECTED`失敗,依設定自動重連後恢復
- 不適用:瀏覽器頁面與伺服端不同來源且未經反向代理(伺服端未開socket.io之CORS,預設之長輪詢會被瀏覽器擋下)
- 不適用:使用端要接收伺服端廣播或推播,請用`w-conver-socketio`
- 不適用:不需長連線之呼叫,可用`w-comor-hapi`;大檔切片上傳與串流下載,請用`w-conver-hapi`

## API 一覽
<!-- wpt:api:start -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WComorSocketioClient | opt, [opt.url], [opt.token], [opt.ioSettings], [opt.open], [opt.close], [opt.error], [opt.reconn], [opt.debug], [opt.funLog] | 建立SocketIO使用者(Node.js與Browser)端物件 |
| WComorSocketioServer | [opt], [opt.serverHapi], [opt.port], [opt.host], [opt.pathPolling], [opt.authenticate], [opt.filterFuncs], [opt.getUserIdByToken], [opt.checkTimeoutMs], [opt.funcs], [opt.maxMessageBytes], [opt.maxNodes], [opt.onClientChange], [opt.debug], [opt.funLog], [opt.logDetail] | 建立socket.io伺服器 |

<!-- wpt:api:end -->

## Parts
`w-comor-socketio` includes 2 parts: 
* `w-comor-socketio-server`: for nodejs server
* `w-comor-socketio-client`: for browser client (in Node.js, import `w-comor-socketio/src/WComorSocketioClient.mjs`)

## Installation

### Using npm(ES6 module):
```alias
npm i w-comor-socketio
```

#### Example for `w-comor-socketio-server`:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-comor-socketio/blob/master/srv.mjs)]
```alias
import WComorSocketioServer from 'w-comor-socketio/dist/w-comor-socketio-server.umd.js'

function random(min, max) {
    return Math.floor(Math.random() * max) + min
}

let opt = {
    port: 8080,
    authenticate: async (token) => {
        //only true passes; anything else is refused
        return ['token-of-user', 'token-of-admin'].includes(token)
    },
    filterFuncs: async (token, funcs) => {
        //list the functions each user may call; anything not listed stays closed, including functions added later
        let allow = ['group.plus', 'group.div', 'add', 'minu']
        if (token === 'token-of-admin') {
            allow = [...allow, 'reset']
        }
        return funcs.filter((v) => allow.includes(v))
    },
    onClientChange: function(clients, opt) {
        console.log(`Server[port:${opt.port}] now clients: ${clients.length}`)
    },
    funcs: {
        'group.plus': function({ p1, p2 }) {
            return new Promise(function(resolve, reject) {
                setTimeout(function() {
                    resolve(p1 * p2)
                }, random(100, 3000))
            })
        },
        'group.div': function({ p1, p2 }) {
            return new Promise(function(resolve, reject) {
                setTimeout(function() {
                    resolve(p1 / p2)
                }, random(100, 3000))
            })
        },
        'add': function({ p1, p2 }) {
            return new Promise(function(resolve, reject) {
                setTimeout(function() {
                    resolve(p1 + p2)
                }, random(100, 3000))
            })
        },
        'reset': function({ p1, p2 }) {
            return new Promise(function(resolve, reject) {
                setTimeout(function() {
                    resolve(p1 + p2)
                }, random(100, 3000))
            })
        },
        'minu': function({ p1, p2 }) {
            return new Promise(function(resolve, reject) {
                setTimeout(function() {
                    resolve(p1 - p2)
                }, random(100, 3000))
            })
        },
    },
}

//resolves once the server is listening, and rejects when an option is invalid or the server can not start
new WComorSocketioServer(opt)
    .then(function(srv) {
        console.log(`Server[port:${srv.port}] started`)
        //srv.close() stops the server
    })
    .catch(function(err) {
        console.log(err)
    })
```

#### Example for `w-comor-socketio-client`:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-comor-socketio/blob/master/scla.mjs)]
```alias
import WComorSocketioClient from 'w-comor-socketio/src/WComorSocketioClient.mjs'

//opt
let opt = {
    url: 'http://localhost:8080',
    token: 'token-of-user',
    open: function() {
        console.log('client nodejs: open')
    },
    close: function() {
        console.log('client nodejs: close')
    },
    error: function(err) {
        console.log('client nodejs: error:', err)
    },
    reconn: function() {
        console.log('client nodejs: reconn')
    },
}

//WComorSocketioClient, keep the returned Promise to call client.close() later
let client = new WComorSocketioClient(opt)
client
    .then(function(wo) {
        console.log('client nodejs: funcs: ', wo)
        
        function core(ps) {
            wo.group.plus(ps)
                .then(function(r) {
                    console.log('client nodejs: plus(' + JSON.stringify(ps) + ')=' + r)
                })
                .catch(function(err) {
                    console.log('client nodejs: plus: catch: ', err)
                })
            wo.group.div(ps)
                .then(function(r) {
                    console.log('client nodejs: div(' + JSON.stringify(ps) + ')=' + r)
                })
                .catch(function(err) {
                    console.log('client nodejs: div: catch: ', err)
                })
            wo.add(ps)
                .then(function(r) {
                    console.log('client nodejs: add(' + JSON.stringify(ps) + ')=' + r)
                })
                .catch(function(err) {
                    console.log('client nodejs: add: catch: ', err)
                })
            wo.minu(ps)
                .then(function(r) {
                    console.log('client nodejs: minu(' + JSON.stringify(ps) + ')=' + r)
                })
                .catch(function(err) {
                    console.log('client nodejs: minu: catch: ', err)
                })
        }

        let i = 100
        setInterval(function() {
            i += 1
            core({
                p1: i,
                p2: 10,
            })
        }, 1000)

    })
    .catch(function(err) {
        console.log('client nodejs: catch', err)
    })
```

### In a browser(UMD module):

Add script for w-comor-socketio-client.
```alias
<script src="https://yuda-lyu.github.io/w-comor-socketio/dist/w-comor-socketio-client.umd.js"></script>
```

#### Example for `w-comor-socketio-client`:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-comor-socketio/blob/master/web.html)]
```alias
//opt
let opt = {
    url: 'http://localhost:8080',
    token: 'token-of-user',
    open: function() {
        console.log('client web: open')
    },
    close: function() {
        console.log('client web: close')
    },
    error: function(err) {
        console.log('client web: error:', err)
    },
    reconn: function() {
        console.log('client web: reconn')
    },
}

//WComorSocketioClient
let WComorSocketioClient = window['w-comor-socketio-client']
new WComorSocketioClient(opt)
    .then(function(wo) {
        console.log('client web: funcs: ', wo)
        
        function core(ps) {
            wo.group.plus(ps)
                .then(function(r) {
                    console.log('client web: plus(' + JSON.stringify(ps) + ')=' + r)
                })
                .catch(function(err) {
                    console.log('client web: plus: catch: ', err)
                })
            wo.group.div(ps)
                .then(function(r) {
                    console.log('client web: div(' + JSON.stringify(ps) + ')=' + r)
                })
                .catch(function(err) {
                    console.log('client web: div: catch: ', err)
                })
            wo.add(ps)
                .then(function(r) {
                    console.log('client web: add('+JSON.stringify(ps)+')='+r)
                })
                .catch(function(err) {
                    console.log('client web: add: catch: ', err)
                })
            wo.minu(ps)
                .then(function(r) {
                    console.log('client web: minu('+JSON.stringify(ps)+')='+r)
                })
                .catch(function(err) {
                    console.log('client web: minu: catch: ', err)
                })
        }

        let i = 100
        setInterval(function() {
            i += 1
            core({
                p1: i,
                p2: 10,
            })
        }, 1000)

    })
    .catch(function(err) {
        console.log('client web: catch: ', err)
    })
```

## 用法

伺服端與Node.js使用端寫在同一支程式(由`srv.mjs`與`scla.mjs`精簡而成),存成`.mjs`執行。Node.js使用端請由`src`匯入:`dist`之使用端檔依瀏覽器環境打包,在Node.js以預設設定連不上。

```alias
import WComorSocketioServer from 'w-comor-socketio/dist/w-comor-socketio-server.umd.js'
import WComorSocketioClient from 'w-comor-socketio/src/WComorSocketioClient.mjs'

//伺服端, 只供本機使用故設host
let srv = await new WComorSocketioServer({
    port: 8080,
    host: '127.0.0.1',
    authenticate: async (token) => token === 'token-of-user', //只有true才通過
    funcs: {
        add: async ({ p1, p2 }) => p1 + p2,
    },
})

//使用端, 保留client之參考才可關閉
let client = new WComorSocketioClient({ url: 'http://127.0.0.1:8080', token: 'token-of-user' })
let wo = await client
console.log(await wo.add({ p1: 1, p2: 2 }))
// => 3

//關閉
await client.close()
await srv.close()
```

- 伺服端與使用端須為同一版,且皆晚於1.0.113:使用端於連線時帶token,給了`opt.authenticate`之伺服端據以決定是否建立連線
- 每次呼叫皆須接住reject(`await`置於`try/catch`,或`.catch`),未接住者成為未處理之rejection,Node.js預設使行程結束
- 要表達驗證不通過請回`false`;`opt.authenticate`拋錯與reject代表檢查本身失敗,同樣不通過並會留紀錄(交`opt.funLog`,未給則`console.warn`)
- `new WComorSocketioServer(opt)`回傳之Promise須`await`或`.catch`:選項無效或啟動失敗(如埠被占用)時reject,未接住者成為未處理之rejection而使行程結束
- 未給`opt.host`即監聽全部網路介面;只供本機使用者應設`opt.host: '127.0.0.1'`
- 伺服端不提供任何檔案,自建之hapi伺服器對socket.io以外之路徑皆回404;要由同一個埠提供網頁者,自建hapi伺服器加入路由後以`opt.serverHapi`給予(範例見`srv.mjs`)
- `client.close()`掛在建構所回傳之Promise上,`.then()`所回傳之新Promise沒有此方法,故須保留原Promise
- 使用端之`opt.url`須為`協定://主機:埠`之形式,其後只可接`/`、查詢參數與`#`,不可接其他路徑(socket.io把路徑當成命名空間,永遠連不上;反向代理之子路徑請用`opt.ioSettings.path`):協定為`http`、`https`、`ws`或`wss`;主機只含英數、`-`、`_`、`.`,或為方括號內之IPv6位址(如`http://[::1]:8080`);其內之使用者名稱與密碼不使用,身分請用`opt.token`,兩者內之`/`、`\`、`?`、`#`須以百分比編碼(未編碼者即為主機段之結束);頭尾空白會先去除,其餘任何一處不可含空白、控制字元或格式字元(如零寬空格)。於瀏覽器另可用相對網址:`/`、`/?a=1`或`//主機:埠`,未寫者取自頁面
- 使用端之`opt.ioSettings.path`須為以`/`起首而可直接用於網址之路徑,如`/my-path/`:不可含`?`、`#`、`\`、空白、非ASCII字元與`.`、`..`之路徑段,要用其他文字者以百分比編碼書寫(如`/%E4%B8%AD/`),未給、`null`與空字串取預設;伺服端以`opt.pathPolling`給同一文字(由反向代理改寫路徑者除外),規則相同.使用端於Node.js以輪詢連線者,路徑內之`|`與`'`亦須以百分比編碼,否則連不上
- 各使用端各自一條連線(`opt.ioSettings.forceNew`預設`true`).給`false`者與同一頁面或行程內以`socket.io-client`連往同一主機者共用一條:重連等連線層之設定由先建立者決定,由任一方中斷底層連線時兩者皆中斷
- 使用端接收單則訊息之上限:於Node.js以WebSocket連線者為`opt.ioSettings.maxPayload`(位元組,下層`ws`之預設為104857600),超過者該連線中斷並依設定重連,等待中之呼叫以`W_COMOR_DISCONNECTED`失敗;以輪詢連線者與瀏覽器內沒有上限,此設定無作用
- `opt.error`所收之連線錯誤為另組而遮蔽憑證者:可讀`name`、`message`、`stack`、`type`與`description`(以輪詢連線者為HTTP狀態碼;以WebSocket連線者為`{ type, message, error }`,其`message`含狀態碼);伺服端拒絕連線者為`name`、`message`、`stack`與`data`(伺服端有附者).不含請求物件、完整網址與標頭
- 使用端之`opt.ioSettings.extraHeaders`:於Node以輪詢連線時,伺服器若把請求轉址至另一來源,這些標頭會一併送去;憑證請以`opt.token`給,不放標頭
- 使用端之`opt.ioSettings.auth`(物件或函數):其內之`token`一律由本套件以`opt.token`給,其餘之鍵照送
- 不支援`opt.ioSettings.retries`(socket.io-client之重送):一律以0建立,給了0以外之值者於`opt.debug: true`時警告一次;`ackTimeout`因此沒有作用。須重試者請由程式自行再次呼叫
- 不支援延後連線(`opt.ioSettings.autoConnect`):一律以`true`建立,給了其他值者於`opt.debug: true`時警告一次;要延後連線者請延後建立`WComorSocketioClient`
- 輸入與結果之傳輸見〈輸入與結果之傳輸〉
- 函數名單與各函數於建立伺服端時取一次,其後增加、刪除或改寫`opt.funcs`之成員者,不影響已建立之伺服端;要更換請關閉後重新建立
- 使用端之回呼(`opt.open`、`opt.close`、`opt.error`、`opt.reconn`)拋錯時,該錯誤照樣拋出(Node.js預設使行程結束),但不影響自動重連與各呼叫之結果
- 伺服端只收文字訊息,收到二進位者中斷該連線;使用端之輸入皆以JSON文字送出
- `opt.maxMessageBytes`以實際傳輸之位元組計,JSON內之引號與反斜線因跳脫而各多算;超過者以WebSocket送出時由伺服端中斷該連線,以長輪詢送出時由伺服端回413,本套件之使用端隨之中斷並依設定重連
- `opt.maxNodes`(伺服端,預設5000000)為單則訊息之元素數上限,元素數為字串以外之`{`、`[`、`,`之個數(呼叫本身占4個):超過者不解析、不執行,只有該次呼叫以`W_COMOR_REMOTE_ERROR`與`too many elements in message`失敗,連線與其他呼叫不受影響
- `opt.getUserIdByToken`(伺服端):傳入`(token)`,回傳非空字串或其Promise;每次呼叫於`opt.authenticate`與`opt.filterFuncs`通過之後執行一次,不快取.取得者函數以第2引數`{ userId }`收到;結果為其他值、拋錯、拒絕或逾`opt.checkTimeoutMs`者,函數不執行,該次呼叫以`W_COMOR_REMOTE_ERROR`與`can not identify user`失敗.未給者函數只收到`input`
- 函數名稱以路徑解讀(同`lodash`之`toPath`):`a.b`與`a["b"]`指同一處,使用端只提供其一;各層皆為一般物件,`a.0`之`a`亦不是陣列
- 一個函數名稱可為另一名稱之前段(如`user`與`user.group`),使用端兩者皆可呼叫,與`opt.funcs`內之次序無關。下列名稱略過而無法呼叫,其餘照常可用:下層名稱與函數本身之屬性同名者(如有`user`時之`user.name`、`user.length`),以及任一段為`constructor`、`prototype`或`__proto__`者
- 函數名稱勿取為`then`或`toJSON`(含`["then"]`等同一路徑之寫法),使用端略過這兩個名稱而無法呼叫:使用端之操作物件由Promise交出,含名為`then`之函數者會被當成Promise;含名為`toJSON`之函數者,以`JSON.stringify`處理該物件即送出一次呼叫.`then.x`、`a.then`、`a.toJSON`可用
- `getFuncs`為保留名稱(使用端以此取得函數名單):`opt.funcs`內有此名稱之函數時不列入名單,啟動時提示一次,其餘函數照常
- 自寫伺服端者:回覆須帶與請求相同之`_id`,正常完成者帶`output`,沒有完成者另帶`reject: true`,兩者皆無者該次呼叫以`undefined`成功;對函數名稱`getFuncs`之回覆,其`output`須為`{ sys: 'sys', funcs: 名稱陣列 }`,其他形狀視為取得名單失敗
- `opt.debug: true`時,給了而無效因而改用預設之選項,每個行程對同一選項各警告一次;`debug`、`funLog`、`logDetail`三者本身無效者除外
- 取得函數名單失敗(如驗證不通過)而連線仍在或仍會重連者,建構之Promise不落定,待其後某次重連取得名單才完成;失敗之原因只經`opt.error`通知.沒有可用之`opt.error`(未給或非函數)者,於`opt.debug: true`時警告一次(每個行程一次,不含原因);未給`opt.error`又未開`opt.debug`者看不出原因.連線失敗之原因同樣只經`opt.error`通知:尚未取得函數名單者依前述警告,已取得者之重連失敗不警告
- 使用端之連線已永久終止(重連次數用盡、`opt.ioSettings.reconnection`為`false`而連不上或中斷、伺服端主動中斷、`reconnection`為`false`而被伺服端拒絕)而尚未取得函數名單者,建構之Promise以`err.code`為`W_COMOR_DISCONNECTED`失敗;未接住者成為未處理之rejection,Node.js預設使行程結束
- 使用端之連線已永久終止者,尚未送出與其後之呼叫皆以`W_COMOR_DISCONNECTED`失敗且不再送出,亦不再觸發任何回呼;須重連者請另行建立
- 給了`opt.authenticate`之伺服端於連線時與每則訊息各驗證一次:連線時不通過者不建立連線,每則訊息不通過者只該次呼叫失敗
- 使用端被伺服端拒絕連線時,依`opt.ioSettings`之`reconnectionDelay`、`reconnectionDelayMax`、`randomizationFactor`與`reconnectionAttempts`再連,至連上、`close()`或次數用盡為止:每次依序呼叫`opt.error`(token驗證不通過之訊息為`can not authenticate token`)與`opt.close`,再連之前呼叫`opt.reconn`.每次重新連線時重讀所給`opt`物件之`token`(無效者沿用前一個),故token到期者改寫`opt.token`即可
- 部署:不限制連線數,請於伺服端之前(反向代理、防火牆)限制

### 輸入與結果之傳輸
- 輸入與結果皆依`JSON.stringify`之規則以JSON傳輸,下列之值於收到時與給出時不同:

| 給出之值 | 收到之值 |
| --- | --- |
| 物件內為`undefined`、函數、類別或`Symbol`之成員 | 沒有該鍵 |
| 陣列內之`undefined`、函數、類別或`Symbol` | `null` |
| `NaN`、`Infinity`、`-Infinity` | `null` |
| `-0` | `0` |
| `Date` | ISO 8601格式之字串;無效之日期為`null` |
| `Map`、`Set`、`RegExp`、`Error` | `{}`(內容與錯誤訊息皆不傳,請先轉為一般物件、陣列或字串) |
| 有`toJSON`之物件 | 其`toJSON`之回傳值 |

- 只有整個值無法表示者該次呼叫才失敗:值本身為函數、類別、`Symbol`或其`toJSON`回傳`undefined`,或任何一層有`BigInt`、循環參照、拋錯之`toJSON`
- 整個輸入為`undefined`(含未給輸入者)以`null`傳輸;函數回傳`undefined`者,使用端得`undefined`
- 輸入無法傳輸者不送出,該次呼叫以`W_COMOR_INVALID_INPUT`失敗;結果無法傳輸者以`W_COMOR_REMOTE_ERROR`失敗,訊息為`can not serialize output`

## Breaking changes (after 1.0.113)

**The server and the client must have the same version, and it must be later than 1.0.113.** The client sends its token when it connects, and a server with `opt.authenticate` does not accept a connection without a good one.

| Item | Now | What to do |
| --- | --- | --- |
| Connecting to a server with `opt.authenticate` | The token is checked when the client connects, and again for each call as before. When it is not accepted there is no connection: `opt.error` gets an `Error` with the message `can not authenticate token`, then `opt.close` is called, and the client connects again by its reconnection settings (`opt.reconn` is called before each attempt). The Promise stays pending until a token is accepted. With `reconnection: false`, or when `reconnectionAttempts` is used up, it rejects with `W_COMOR_DISCONNECTED` | Upgrade both sides together. Hand-written socket.io clients: give the token as `auth: { token }` |
| `opt.token` (client) | Read again from the `opt` you gave each time the client connects again. The calls after that use it too | To change the token, set `opt.token` |
| `token` in `opt.ioSettings.auth` (client) | Always the one of `opt.token`. The other keys are sent as given | Use `opt.token` |
| A function that returns `undefined` (server) | The reply has no `output`, and the call resolves `undefined`. The client takes a reply with neither `output` nor `reject` as this | Compare with `undefined`, or return `null` from the function |
| A check that rejects with an error whose `code` is `'TIMEOUT'` (server) | Reported like any other failed check. `(timeout)` is used only when the check takes longer than `opt.checkTimeoutMs` | Nothing |
| `opt.ioSettings` given but not a plain object (client) | The message is `invalid opt.ioSettings: must be a readable object` | Nothing |
| Connection errors given to `opt.error` (client) | An error that is made for you, with `name`, `message`, `stack`, `type` and `description` (the HTTP status for polling; `{ type, message, error }` for WebSocket), or with `name`, `message`, `stack` and `data` when the server refused the connection | Read these only |
| A function whose name is an empty string (server) | Not in the function list | Give it a name |

### New
* `opt.getUserIdByToken` (server): `(token) => userId`. A function in `opt.funcs` then gets `{ userId }` as its second argument. It only tells who is calling; which data the user may use is still decided by each function. When no user is found the call rejects with `can not identify user` and the function does not run.
* `opt.maxNodes` (server): the largest number of elements in one message, 5000000 by default, counted as the characters `{`, `[` and `,` outside strings. A call with more rejects with `too many elements in message`; the connection and the other calls go on.

## Breaking changes (after 1.0.112)

| Item | Now | What to do |
| --- | --- | --- |
| Connection of a client (`opt.ioSettings.forceNew`) | Every client has its own connection: the default is `true`. With `false` it shares one connection with the connections that the page or the process makes by `socket.io-client` to the same host, and their settings, such as reconnection, apply | Give `false` only when the connection has to be shared |
| `opt.ioSettings.path` (client) and `opt.pathPolling` (server) | It must be a path that can be used in a url as it is: no `?`, `#`, `\`, white space or non-ASCII character, and no `.` or `..` as a part. Otherwise the Promise rejects, on the client with `invalid opt.url or opt.ioSettings: can not create a connection`, on the server with `invalid opt.pathPolling: must be a percent-encoded URL path starting with /` | Percent-encode other characters, for example `/%E4%B8%AD/`, and give the same text on both sides |
| Connection errors given to `opt.error` (client) | A copy without credentials. `name`, `message`, `type` and `description` (the HTTP status for polling; `{ type, message, error }` for WebSocket) can be read. The request object, the full url and the headers are not included | Read these four only |
| Members of `opt.funcs` that are added, removed or replaced after the server was created (server) | They have no effect on that server: the list and the functions are taken once | Close the server and create a new one |
| A function named `toJSON` (client) | The name is skipped, like `then`, and the other functions can be used. `a.toJSON` can be used | Give the function another name |
| `opt.url` with a format character inside it, such as a zero width space (client) | The Promise rejects with `invalid opt.url or opt.ioSettings: can not create a connection` and nothing is connected | Remove it, or percent-encode it |

### Fixes
* When the connection is permanently gone, calls that were not sent yet reject and are never sent, also when the application opens a shared connection again.

## Breaking changes (after 1.0.107)

| Item | Before | Now | What to do |
| --- | --- | --- | --- |
| The Promise returned by `WComorSocketioClient`, when the connection is permanently gone before the function list was received: `ioSettings.reconnectionAttempts` is used up, `ioSettings.reconnection` is `false` and the connection fails or is lost, the server closes the connection on purpose, or the server refuses the connection and socket.io does not reconnect | It stayed pending forever | It rejects with an `Error` whose `code` is `W_COMOR_DISCONNECTED`. The message is a fixed text without the url and the token. `opt.close` and `opt.error` are called as before. Nothing changes when the function list was already received, or after `close()`. When only the function list is refused, and the connection is kept or will reconnect, the Promise still stays pending | Handle the rejection (`await` in `try/catch`, or `.catch`): an unhandled one ends a Node.js process by default. To connect again, create a new client |
| `opt.ioSettings.autoConnect` (client) | Passed to socket.io-client. With `false` the client never connected, because this package has no way to start the connection later: no callback was called and the Promise stayed pending | Not supported: always `true`, with one warning when `opt.debug` is `true` and another value is given | Leave it out. To connect later, create the client later |

### New
* A warning when the function list can not be obtained, also because the connection fails before the list was received, and there is no usable `opt.error` (client): with `opt.debug: true` one fixed line is printed (`opt.funLog` or `console.warn`), once for each process. It does not contain the reason; give `opt.error` to get it. Without `opt.error` and without `opt.debug` nothing shows the reason, as before.

### Fixes
* The client connects also when it shares its connection with one that the application itself made by socket.io-client with `autoConnect: false` (versions after 1.0.112 share only with `ioSettings.forceNew: false`).
* (1.0.111) The server keeps working when an upgrade request is dropped half way. `engine.io` (6.6.13 or later) and `ws` (8.23.4 or later) are now dependencies of this package, so updating it also updates them. After the update, check with `npm ls engine.io ws` that no older version is left, and restart the service.

## Breaking changes (after 1.0.106)

**The server and the client must be upgraded together.** Whether a refused call rejects is decided by the server: with an upgraded server, a client that is not upgraded rejects too; with an older server, an upgraded client still gets a resolved `{ err }`.

| Item | Before | Now | What to do |
| --- | --- | --- | --- |
| A refused call (the token is not accepted, or the function does not exist or is not allowed for the token) | The call **resolved** `{ err: 'can not authenticate token' }` or `{ err: 'can not find function' }` | The call **rejects** with an `Error`: `err.code === 'W_COMOR_REMOTE_ERROR'` and `err.message` is the same text. A function that itself resolves `{ err }` is unchanged: the call still resolves that data | Replace `let r = await wo.f(input); if (r.err) { ... }` with `try { ... } catch (err) { ... }` or `.catch`. A call without either becomes an unhandled rejection |
| Result of `opt.authenticate` (server) | Any truthy value passed, for example a user object, `1` or a string | Only `true` passes, returned directly or by a Promise. Everything else is refused, so a function that returns a user object refuses **everyone** after the upgrade | Return `true` to accept and `false` to refuse. A throw, a rejection or a result that is not a boolean means that the check itself failed; it is refused and reported to `opt.funLog` |
| Time limit of `opt.authenticate` and `opt.filterFuncs` (server) | None: a check that never finished left the call waiting | `opt.checkTimeoutMs`, 10000 ms by default, for each run of each function. A check that takes longer counts as failed. The limit has no effect on a synchronous function: it can not be interrupted, and its result is used however long it took. An asynchronous one still runs to its end, but its result is dropped | Set `opt.checkTimeoutMs` if your check needs more than 10 seconds |
| `opt.filterFuncs` throws, rejects, or its result is not an array (server) | The text of the error was sent to the client (`err.remoteName` and `err.remoteCode` too) | The call rejects with the fixed message `can not filter functions`, no function runs, and the reason is reported to `opt.funLog` on the server only | Do not read the reason on the client |
| `new WComorSocketioServer(opt)` | Returned an empty object at once | Returns a Promise. It resolves to `{ port, close }` once the server is listening | Use `await` or `.then` to get `port` and `close` |
| An invalid option (server) | Threw an error | The Promise rejects with the same error; nothing is thrown | Use `await` or `.catch` |
| The server can not start, for example the port is in use | Reported to `opt.funLog` with `reason: 'start'`, and the program went on | The Promise rejects with the original error (its `code` is kept) and the failure is not reported to `opt.funLog` (the notices about a missing `opt.authenticate` or a function named `getFuncs` may already have been printed). The `upgrade`, `close` and `listening` listeners added to `opt.serverHapi` are removed first; its `request` listener and `onRequest` extension stay, and answer only requests to the path of this service or without a path. When nothing handles the rejection, the process ends | Use `await` or `.catch` |
| `opt.pathPolling` that is not a string starting with `/` (server), for example `'my-path/'` or a number | `'my-path/'` was used, and no client could connect; other values meant the default path | The Promise rejects with `invalid opt.pathPolling: must be a string starting with /`. `undefined`, `null` and an empty string mean the default path `/socket.io` | Start it with `/`, for example `'/my-path/'` |
| `opt.serverHapi` (server) | `listener` was hardly checked: with a wrong one nothing was attached and nothing was reported. A getter that throws meant that it was not given, so an own server was started. `opt.port` was not read | It must have `start` and `ext` functions, and its `listener` must have `listen` and `listeners` functions; anything else, also a getter that throws, is refused with `invalid opt.serverHapi: must be a hapi server`. `opt.port` and `opt.host` are not used but still checked | Pass a real hapi server, and leave out invalid `port` and `host` |
| `opt.funcs` is a class instance or an object made by `Object.create(proto)` (server) | Its own functions were used | Treated as not given: every call gets `can not find function`. A plain object, `Object.create(null)` and a module namespace (`import * as funcs`, new) are used. When `opt.funcs` or a member of it can not be read (a getter that throws, a revoked `Proxy`), the Promise rejects with `invalid opt.funcs: must be a readable object` | Pass a plain object, for example `{ ...instance }` for its own functions |
| A function named `getFuncs` in `opt.funcs` (server) | It was in the function list, but a call to it got the function list and the function never ran | It is not in the list, and one line is printed when the server starts (`opt.funLog` or `console.warn`, `reason` is `'reservedName'`). The other functions can be used | Rename the function |
| Fields of a reply (server) | The fields of the request (`token`, `func` and any extra field) plus `output` | Only `_id`, `output` and, for a call that did not finish normally, `reject: true` | Hand-written socket.io clients: read only these fields |
| A message that is not JSON (server) | Answered with `can not find function`, or with `can not authenticate token` when the token is not accepted | Not answered, like JSON that is not an object | Send a JSON object |
| A binary message, or a message with a binary part (server) | Answered like a message that is not JSON | Only text messages are accepted: the connection is closed, and nothing is answered | Hand-written socket.io clients: send the request as JSON text. The client of this package always sends text |
| `/web.html`, `/dist/w-comor-socketio-client.umd.js` and its `.map` (server without `opt.serverHapi`) | Served from the working directory of the process | Not served: the server has no route of its own, and every path but the one of socket.io gets 404 | Create a hapi server with your own routes and pass it as `opt.serverHapi`; `srv.mjs` is an example |
| `/socket.io/socket.io.js` and the other client files that come with socket.io (server) | Served, also with `opt.serverHapi` | Not served | Use the client of this package, or take these files from `socket.io-client` |
| `opt.funLog` for runtime failures (server) | `(msg, { fn, reason })`, and `msg` ended with the error class and code, for example `onClientChange failed (TypeError)`; a failure to send a reply was printed by `console.log` | `(msg, { fn, reason, errType, errCode }, err)`: `msg` is a fixed text without the class, `errCode` is there only for a known code (a system code, or `TIMEOUT` for a check that took too long), and `err` is the error with credentials masked, so it **contains the error message**. Without `funLog`, `console.warn` gets the first two; with `opt.logDetail: true` (new) it gets `msg` and the masked error. `reason` is `'authenticate'`, `'filterFuncs'`, `'onClientChange'`, `'execFunction'`, `'send'`, `'noAuthenticate'` or `'reservedName'`; `'start'` is gone | Match `reason` and `errType`, not the text. Do not send `err` to a public place |
| `opt.url` given but invalid (client): an empty string, a number, a boolean, an object, an array, a function, a getter that throws | The default `http://localhost:8080` was used, so the token was sent there | The Promise rejects with `invalid opt.url: must be a non-empty string` and nothing is connected. `undefined` and `null` still mean the default | Pass a non-empty string or leave it out, and handle the rejection |
| `opt.url` that is not of the form `protocol://host` (client), for example `'localhost:8080'` (the protocol is missing), `'http:/myhost'` or `'http:///myhost'` (one or three slashes), `'http://'` (no host), or a protocol other than `http`, `https`, `ws` and `wss` | Accepted. In Node.js the host was not the one you wrote. In a browser a missing protocol was taken from the page | The Promise rejects with `invalid opt.url or opt.ioSettings: can not create a connection` and nothing is connected. The protocol may be in upper case, which was not understood before. In a browser `/`, `/?a=1` and `//myhost:8080` can still be used: what you leave out comes from the page | Write the protocol, two slashes and the host, for example `http://localhost:8080` |
| `opt.url` whose host has anything but letters, digits, `-`, `_` and `.` (client), for example `'http://${host}:8080'` when the variable was not filled in, or several hosts joined by commas; a host longer than 253 characters or with a part longer than 63; port `0`, or a port that is not a number up to `65535`; a backslash after the host | Accepted | The Promise rejects with the same error and nothing is connected, because the underlying package cuts such a host. An IPv6 address in brackets is fine, and a name in another script is changed to its `xn--` form first. The user name and the password are not used, as before; percent-encode `/`, `\`, `?` and `#` in them, because each of these ends the host | Write one host without percent-encoding, and the real port |
| `opt.url` with white space or a control character inside it, such as a tab or a line break (client) | Accepted, with the tabs and line breaks removed | The Promise rejects with `invalid opt.url or opt.ioSettings: can not create a connection` and nothing is connected. White space at both ends is still removed | Percent-encode them (`%20`), and check that the address is read from your settings in one piece |
| `opt.url` with a path (client), for example `'http://myhost:8080/api'`, or `'/api'` in a browser | Accepted, but it never worked: socket.io reads the path as a namespace, and the server of this package has only the root one. `opt.error` got `Invalid namespace`, and the Promise stayed pending | The Promise rejects with `invalid opt.url or opt.ioSettings: can not create a connection` and nothing is connected. After the host and the port only `/`, a query and a `#` part are accepted; `//`, `/./` and `/%2f` are paths too | Take the path out of `opt.url`. For a sub path of a reverse proxy set `opt.ioSettings.path`, for example `'/my-path/'`, and give the server the same value in `opt.pathPolling` unless the proxy rewrites the path |
| `opt.ioSettings` given but not a plain object (client) | `{}` was used, so the default path was connected | The Promise rejects with `invalid opt.ioSettings: must be a plain object` and nothing is connected | Pass a plain object or leave it out |
| `opt.ioSettings.path` that is not a string starting with `/` (client), for example `'my-path/'` or a number | Accepted. When `opt.url` had no port, another host than the one you wrote was connected; when it had one, nothing could be connected | The Promise rejects with `invalid opt.url or opt.ioSettings: can not create a connection` and nothing is connected. `undefined`, `null` and an empty string mean the default path | Start it with `/`, for example `'/my-path/'` |
| `opt.ioSettings.retries` (client) | Passed to socket.io-client, whose resending does not work with the replies of this package | Not supported: always `0`, with one warning when `opt.debug` is `true` and another value is given. `ackTimeout` has no effect for this reason | Leave it out, and call again in your own code when a call fails |
| socket.io-client can not even create the connection (client), for example `ioSettings.parser` is not a parser | Printed to the console, and the Promise stayed pending | The Promise rejects with `invalid opt.url or opt.ioSettings: can not create a connection` | Handle the rejection |
| Getting the function list is refused (client), because the token is not accepted | Nothing was reported, and the Promise stayed pending | `opt.error` is called once for each connection with an `Error` whose `code` is `W_COMOR_REMOTE_ERROR`. The Promise still stays pending and the connection is kept | Handle it in `opt.error` |
| An input that JSON can not carry at all (client): a function, a class, a `Symbol`, or an object whose `toJSON` returns `undefined` | The request was sent without the input, so the function ran and got `undefined` | The call rejects with `W_COMOR_INVALID_INPUT` and `can not serialize input`, and nothing is sent. `undefined` and a call without an input are still sent as `null` | Pass a value that JSON can carry |
| A reply that has the `_id` of a waiting call but neither `output` nor `reject: true` (client) | Ignored, and the call stayed pending | The call rejects with `W_COMOR_REMOTE_ERROR` and `invalid reply`. A server of this package never sends such a reply | Hand-written servers: always send `output` |
| `err.message` of `W_COMOR_INVALID_INPUT` (client) | Contained the function name and the native error text | `can not serialize input`, or `can not send: <function name>` when socket.io throws while sending | Match `err.code` |
| `err.message` of a failed call when the other end sent no usable text (client) | `''`, `'null'` or `'[object Object]'`; some replies left the call pending | `'unknown error'`, or the JSON of the value. A server of this version always sends a text | Nothing |
| A function named `then` (client) | The Promise stayed pending | The name is skipped and the other functions can be used. `then.x` and `a.then` can be used | Rename the function |
| A function name with a number as one part, such as `a.0` (client) | `a` was an array, unless another name below it was added first | `a` is a plain object. The call `wo.a[0](input)` stays the same, and `a.length` can be a name too | Use `Object.keys(wo.a)` instead of the length or the methods of an array |
| A function name with brackets, such as `a["b"]` (client) | Read as a path only when the brackets were a pair. Of two names for one place, such as `a.b` and `a["b"]`, the later one in the list was used | Always read as a path, by the rules of `toPath` of `lodash`: a bracket that is not part of a pair only separates the parts, so `a[` is offered as `a`. Of two names for one place the shorter one is used, in any order of the list | Do not use brackets in a name |
| A request whose target has no path (server) | Was passed to hapi | Answered with HTTP 400, also with `opt.serverHapi`; other requests are not changed. A target written as `http://host` counts as the path `/` | Nothing |
| A key of `opt` that this package does not know, with `opt.debug: true` (server and client) | Ignored silently | Still ignored, with a warning such as `[w-comor-socketio WComorSocketioServer] invalid opt.hosts: unknown option, ignored` | Fix the name of the key, or remove it |
| The examples of this package | `authenticate` accepted everyone, and `filterFuncs` hid the functions whose name contains `Hide` | `authenticate` compares the token, and `filterFuncs` lists the names each user may call. The clients use the token `'token-of-user'` | If you copied the old example, list the allowed names: with the old one a function added later is open to everyone |

### New
* `srv.close()` (server): refuses new connections, ends all connections and stops the server. Calls still waiting reject with `W_COMOR_DISCONNECTED` on the client, and clients reconnect by their own settings. A server given by `opt.serverHapi` is not stopped, and its other routes keep working; new connections to this service then get HTTP 403 with long polling and 400 with WebSocket. A request that is still waiting for `opt.authenticate` or `opt.filterFuncs` runs its function when the check passes, and its result is not sent. A client that is still connecting is dropped. What this package attached to `opt.serverHapi` is removed. Calling it again returns the same Promise, also inside `opt.onClientChange`, whose last call then gets an empty array.
* `client.close()` (client): stops reconnecting and ends the connection. Calls still waiting, and calls made afterwards, reject with `W_COMOR_CLOSED` (new). No callback is called after it, and what socket.io has not sent yet is dropped. It is a method of the Promise returned by the constructor; the Promise returned by `.then()` does not have it.
* `opt.host` (server): the address to listen on. Set `'127.0.0.1'` when only this computer uses the service. Without it the server listens on all network interfaces, as before. A value that is given but is not a non-empty string rejects the Promise.
* Port `0` (server): the system chooses a free port; read it from `port` of the resolved object. The `opt` passed to `onClientChange` still holds the `0` you gave. The error text for an invalid port now says `must be an integer from 0 to 65535`.
* `opt.checkTimeoutMs` and `opt.logDetail` (server): see the table.
* `opt.maxMessageBytes` (server): the largest message accepted from a client, 1000000 bytes by default (the same as before), up to 2147483647. The bytes that are really sent are counted, so each quotation mark and each backslash in the JSON counts as more than one. A larger one is not run. With WebSocket the server closes the connection; with long polling the server answers HTTP 413, and the client of this package then closes the connection and reconnects by its settings. Replies are not limited.
* A callback (`opt.open`, `opt.close`, `opt.error` or `opt.reconn` of the client) that throws no longer stops the reconnection, the function list or the calls. The error is still thrown, so in Node.js it ends the process unless you handle it.
* A notice when `opt.authenticate` is not given (server): the service still accepts everyone, and one line is printed when it starts (`opt.funLog` or `console.warn`, `reason` is `'noAuthenticate'`). It does not depend on `opt.debug`.

### Fixes
* The functions of the client no longer depend on the order of the function list. A name may be the front part of another one, such as `user` and `user.group`, and both can be called (before, one could replace the other). A name that can not be offered is skipped and the other functions can be used: a name that a function already has by itself (`user.name` when there is `user`), and a name with `constructor`, `prototype` or `__proto__` as one of its parts, which leaves no empty object either.
* An input and a result are serialized once, so their `toJSON` runs once, and what is checked is what is sent.
* The result of `opt.filterFuncs` is read by its elements only: a `filter` method that the array itself has is not called, and an array without one can be used (server).
* The query of `opt.url` may have `[` and `]`, for example `http://myhost:8080/?a[0]=1` (client). Before, the host was cut.
* `opt.onClientChange` gets a copy of the list of clients, so changing it no longer affects the next calls.
* A call always settles in these cases too (client): changing `reconnection` in your `ioSettings` object after the client is created (the change has no effect), a call made after the heartbeat has expired but before the disconnection is noticed (it is sent after the reconnection and gets its reply), a reconnection that the server refuses for good (`W_COMOR_DISCONNECTED`), and an input that calls `client.close()` while it is being serialized (`W_COMOR_CLOSED`).
* The address printed when the server starts has brackets around an IPv6 address.

## Breaking changes (1.0.93)
Fixes for remote messages, authentication, function lists and options. Valid calls keep their behavior and message format; the changes below only affect invalid input, failures, and the wording of error text. Items changed again later are marked; see [after 1.0.106](#breaking-changes-after-10106).

### Server (`w-comor-socketio-server`)
* `opt` is read once when the server is created and must be a plain object, otherwise it is refused (now by rejecting the returned Promise; see after 1.0.106).
* `opt.port` must be an integer (a numeric string is accepted). When omitted, `8080` is used and it is the port actually given to hapi (before, an omitted port made hapi pick a random port). When given but invalid (`70000`, `Infinity`, `'0x10'`, `1.5`, `true`...), it is refused instead of silently using the default. The range, and what happens with `opt.serverHapi`, changed after 1.0.106.
* `opt.authenticate`, `opt.filterFuncs` and `opt.serverHapi` are refused when given but invalid (before, they were silently ignored: no authentication, no filtering, an own server on another port). The messages are fixed, for example `invalid opt.authenticate: must be a function`; the given value is not echoed, and `undefined` and `null` mean not given.
* `opt.authenticate` that rejects or throws makes the call fail with `can not authenticate token`; it may also return a non-Promise. Which results pass, and how the call fails, changed after 1.0.106.
* `opt.filterFuncs(token, funcs)` is now evaluated per token and enforced when a function is called: a token can only call the functions its own list contains, and one token's list never changes another token's list. `funcs` is a copy; the result must be an array and names not in `opt.funcs` are dropped. For a check that fails, see after 1.0.106.
* Messages that are not JSON objects (`null`, numbers, strings, arrays) are ignored without a reply.
* A function that rejects or throws is answered with `reject: true` and `output: { err, name, code? }` (no stack), and the client call rejects with `W_COMOR_REMOTE_ERROR` (before, the client call never settled). Output that cannot be serialized (BigInt, circular) is answered the same way with the fixed `err` `can not serialize output` (the native serialization message is not sent). The `reject` flag of a reply is set only by the server; a `reject` field sent in a request is not copied into the reply.
* The error text for an unknown function and a failed authentication is now fixed (`can not find function`, `can not authenticate token`; the same wording as `w-comor-hapi`); it no longer echoes the function name or the token. Code that matched the old text (`can not find: <name>`) must be updated.
* A failure of `opt.onClientChange` (it throws or returns a rejected Promise) no longer ends the process or breaks a request: it is reported through `opt.funLog` (`console.warn` when `opt.funLog` is not a function) and the server goes on. The report does not depend on `opt.debug`. The arguments of `opt.funLog`, and what happens when the server cannot start, changed after 1.0.106.
* Entries of `opt.funcs` that are not functions are ignored; `opt.funcs` that is not a plain object is treated as not given.
* `opt.serverHapi`: this package attaches socket.io to its `listener` and starts it when it is not started yet. If you start the server yourself, start it before creating this server (starting a server that is already starting fails).

### Client (`w-comor-socketio-client`)
* `opt` is read once and is no longer written back (`opt.url`, `opt.token` and `opt.ioSettings` are not filled in any more); `opt.open`, `opt.close`, `opt.error` and `opt.reconn` must be functions, otherwise they are treated as not given. An invalid `opt.token`, `opt.url` or `opt.ioSettings` is refused (see the later sections).
* A call rejects with an `Error` whose `code` is `W_COMOR_INVALID_INPUT` (input that cannot be serialized, or socket.io throws while sending; nothing is sent), `W_COMOR_DISCONNECTED` (the connection was lost before the reply, or the connection is permanently gone) or `W_COMOR_REMOTE_ERROR` (the server answered with a failure; when the function itself rejected or threw, `remoteName` and `remoteCode` carry the server-side error name and code). Before, such calls never settled. Calls made while disconnected but still reconnecting are buffered by socket.io and sent after reconnection.
* The connection is permanently gone when reconnection was given up (`ioSettings.reconnectionAttempts` used up), when `ioSettings.reconnection` is `false` and the connection is lost, or when the server closes the connection on purpose (socket.io-client does not reconnect then). Calls still waiting, and calls made afterwards, reject at once with `W_COMOR_DISCONNECTED` (before, they were buffered by socket.io and never settled). There is no way to revive such a client; create a new one.
* A reply whose `output` is `0`, `false`, `''` or `null` now resolves the call (before, it never settled).
* `opt.reconn` is now called after a reconnection (socket.io-client v3 and later emit `reconnect` on the manager, not on the socket, so it was never called before).
* `opt.error` is now called when the connection fails (server not reachable, connection refused by the server, and each failed automatic reconnection attempt), with the error socket.io-client reports as `connect_error`; it is still called when the function list cannot be obtained. Before, `opt.error` was attached to the socket `error` event, which socket.io-client v4 never emits, so connection failures were never reported. With the default automatic reconnection it can be called once per attempt while the server is down.

## Breaking changes (after 1.0.105)
Error replies of functions are built with `cvErr` of `wsemi`, a function result that cannot be transmitted now rejects the call instead of leaving it waiting, and an invalid `opt.token` is refused. Valid calls keep their behavior and message format.

### Server (`w-comor-socketio-server`)
* `opt` may be omitted (`undefined` or `null`); every key then takes its default. A given `opt` that is not a plain object is still refused with `invalid opt: must be a readable object`.
* A value rejected or thrown by a function still gives `reject: true` with `output: { err, name?, code? }` and no stack, now converted by `cvErr` (for `opt.filterFuncs`, see after 1.0.106):

| Rejected or thrown value | Before | Now |
| --- | --- | --- |
| a function or class | its whole source text | `[Function]` |
| text containing credentials (connection string, `password` key, `code`) | sent as is | masked (`mongodb://***@...`, `***`) |
| a non-error object with a non-empty string `message`, e.g. `{ message: 'm', code: 'E1' }` | the JSON of the whole object | only `m` |
| an error whose `code` is `''`, `NaN` or `Infinity` | kept | no `code` |
| an error of another realm (`vm`) | treated as a plain object | treated as an error (`name`, `code`) |
| `Error`, string, plain object, number, boolean, `null`, `undefined`, `Symbol`, `BigInt` in their usual forms | | unchanged |

* Other results that also differ, by the same `cvErr` rules:
    * An `Error` with an empty or non-string `name` has no `name`; with a non-string `message` its `err` is the name; with `message` and `name` both empty, and for a rejected `''`, `err` is `unknown error` (before `''`). A rejected `NaN` or `Infinity` gives `'NaN'` or `'Infinity'` (before `'null'`).
    * Objects: `{ message: '' }` gives `unknown error`, `{ message: 7 }` gives `7`, `{ message: null }` gives `null`, an object with only `cause` gives `{}` (the `cause` is not sent), one whose `message` is a function gives `[Function]`.
    * Circular structures give JSON with `[Circular]` (before `[object Object]`), an object that appears twice is also `[Circular]` the second time, nested `BigInt` becomes a string, objects nested beyond 6 levels are cut to `[Deep]`, `Date` is ISO text without quotes, `RegExp` is its literal, `Map` and `Set` give `[object Map]` and `[object Set]`, `Buffer` gives `[Binary n bytes]`, an object whose `toJSON` returns `undefined` gives `unknown error`, and one whose `toJSON` returns a string gives that string without quotes.
    * A value that cannot be read no longer always gives `unknown error`: a throwing `message` accessor gives `[Getter/Setter]`, a revoked Proxy gives `***`.
* A function result that cannot be transmitted (a function or class, a `Symbol`, or a value whose `toJSON` returns `undefined`) is answered with `reject: true` and `output: { err: 'can not serialize output' }`, like `BigInt` and circular structures, and the client call rejects with `W_COMOR_REMOTE_ERROR` (before, the reply had no `output` and the call never settled). A function that returns `undefined` is still answered with `output: null`.
* A request whose `_id` cannot be serialized again is answered with `reject: true` and `output: { err: 'can not serialize output' }` without `_id`. Upgrading is recommended for servers that are reachable from untrusted networks.

### Client (`w-comor-socketio-client`)
* `opt.token` identifies the user. When it is given but invalid (anything but a non-empty string without lone surrogate code units, or a getter that throws), the Promise returned by the constructor rejects with `invalid opt.token: must be a non-empty well-formed string` and no connection is made (before, `'*'` was used instead, connecting under another identity). `undefined` and `null` still mean `'*'`.
* When `opt` is given but is not a plain object (array, number, string, `Map`, function, class instance...), the Promise rejects with `invalid opt: must be a readable object` (before, every key took its default: it connected to `http://localhost:8080` as `'*'`). `undefined` and `null` still mean all defaults.

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-comor-socketio/global.html).