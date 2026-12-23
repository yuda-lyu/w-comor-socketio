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
- 適用:呼叫失敗須依`err.code`分辨原因(伺服端函數拒絕、連線中斷、輸入無法序列化;無此函數或驗證不通過則為resolve `{ err }`)
- 適用:以`opt.authenticate`、`opt.filterFuncs`依token把關,或以`opt.serverHapi`掛入既有hapi伺服器
- 不適用:單次呼叫之輸入超過約1MB(socket.io之預設上限,本套件無選項可調)
- 不適用:瀏覽器頁面與伺服端不同來源且未經反向代理(伺服端未開socket.io之CORS,預設之長輪詢會被瀏覽器擋下)
- 不適用:使用端要接收伺服端廣播或推播,請用`w-conver-socketio`
- 不適用:不需長連線之呼叫,可用`w-comor-hapi`;大檔切片上傳與串流下載,請用`w-conver-hapi`

## API 一覽
<!-- wpt:api:start -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WComorSocketioClient | opt, [opt.url], [opt.token], [opt.ioSettings], opt.open, opt.close, opt.error, opt.reconn, [opt.debug], [opt.funLog] | 建立SocketIO使用者(Node.js與Browser)端物件 |
| WComorSocketioServer | [opt], [opt.serverHapi], [opt.port], [opt.pathPolling], [opt.authenticate], [opt.filterFuncs], [opt.funcs], [opt.onClientChange], [opt.debug], [opt.funLog] | 建立socket.io伺服器 |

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
    authenticate: function(token) { 
        //authenticate user by token
        return new Promise(function(resolve, reject) {
            setTimeout(function() {
                resolve(true)
            }, 1000)
        })
    },
    filterFuncs: function(token, funcs) {
        //resolve funcs by authenticating user
        return new Promise(function(resolve, reject) {
            funcs = funcs.filter(function(v) {
                return v.indexOf('Hide') < 0
            })
            resolve(funcs)
        })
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
        'addHide': function({ p1, p2 }) {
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

new WComorSocketioServer(opt)
```

#### Example for `w-comor-socketio-client`:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-comor-socketio/blob/master/scla.mjs)]
```alias
import WComorSocketioClient from 'w-comor-socketio/dist/w-comor-socketio-client.umd.js'

//opt
let opt = {
    url: 'http://localhost:8080',
    token: '*',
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

//WComorSocketioClient
new WComorSocketioClient(opt)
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
    token: '*',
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

//伺服端
new WComorSocketioServer({
    port: 8080,
    funcs: {
        add: async ({ p1, p2 }) => p1 + p2,
    },
})

//使用端
new WComorSocketioClient({ url: 'http://localhost:8080' })
    .then(async (wo) => {
        let r = await wo.add({ p1: 1, p2: 2 })
        console.log(r)
        // => 3
        process.exit(0) //示範用: 伺服端與使用端未提供停止方法
    })
```

## Breaking changes (1.0.93)
Fixes for remote messages, authentication, function lists and options. Valid calls keep their behavior and message format (`token`, `_id`, `func`, `input`, `output`); the changes below only affect invalid input, failures, and the wording of error text.

### Server (`w-comor-socketio-server`)
* `opt` is read once when the server is created and must be a plain object, otherwise an error is thrown.
* `opt.port` must be an integer from 1 to 65535 (a numeric string is accepted). When omitted, `8080` is used and it is the port actually given to hapi (before, an omitted port made hapi pick a random port). When given but invalid (`0`, `70000`, `Infinity`, `'0x10'`, `1.5`, `true`...), an error is thrown instead of silently using the default. `opt.port` is not read when `opt.serverHapi` is given.
* `opt.authenticate`, `opt.filterFuncs` and `opt.serverHapi` throw an error when given but invalid (before, they were silently ignored: no authentication, no filtering, an own server on another port). The check is made when the server is created: a given `opt.authenticate` or `opt.filterFuncs` that is not a function throws `invalid opt.authenticate: must be a function` or `invalid opt.filterFuncs: must be a function` (fixed text, the given value is not echoed; `undefined` and `null` mean not given).
* `opt.authenticate` that rejects, throws, or resolves a falsy value makes the call fail with `{ err: 'can not authenticate token' }`; it may also return a non-Promise.
* `opt.filterFuncs(token, funcs)` is now evaluated per token and enforced when a function is called: a token can only call the functions its own list contains, and one token's list never changes another token's list. `funcs` is a copy; the result must be an array and names not in `opt.funcs` are dropped. When it rejects, throws, or returns a non-array, that call gets an error reply.
* Messages that are not JSON objects (`null`, numbers, strings, arrays) are ignored without a reply.
* A function that rejects or throws is answered with `reject: true` and `output: { err, name, code? }` (no stack), and the client call rejects with `W_COMOR_REMOTE_ERROR`. Before, the server raised an unhandled rejection (which ends the process by default) and the client call never settled. Output that cannot be serialized (BigInt, circular) is answered the same way with the fixed `err` `can not serialize output` (the native serialization message is not sent). A rejected value that cannot even be read or turned into text (a throwing `toString`, a throwing `message` getter, a revoked Proxy) is answered with the fixed `err` `unknown error`. The `reject` flag of a reply is set only by the server; a `reject` field sent in a request is not copied into the reply.
* The error text for an unknown function and a failed authentication is now fixed (`can not find function`, `can not authenticate token`; the same wording as `w-comor-hapi`); it no longer echoes the function name or the token. Code that matched the old text (`can not find: <name>`) must be updated.
* A failure at run time no longer ends the process or breaks a request: when the server cannot start (for example the port is in use, also when the `opt.serverHapi` server fails to start) and when `opt.onClientChange` throws or returns a rejected Promise, it is reported through `opt.funLog(msg, { fn, reason })` (`console.warn` when `opt.funLog` is not a function) and the server goes on. `reason` is `'start'` or `'onClientChange'`; `msg` is a fixed text plus a safe summary of the error, for example `[w-comor-socketio WComorSocketioServer] server start failed (Error EADDRINUSE)`: only the error class and code, never the error message, the stack or request content. The report does not depend on `opt.debug`. Before, a start failure was an unhandled rejection (the process ends by default), and an `opt.onClientChange` that throws at connection time left that client's calls unanswered (its message listener was never registered) and raised an uncaught exception. A server whose start failed does not serve; handle it from the report.
* Entries of `opt.funcs` that are not functions are ignored; `opt.funcs` that is not an object is treated as not given.
* `opt.serverHapi`: the server must have `start` and `listener`. This package attaches socket.io to its `listener` and starts it when it is not started yet. If you start the server yourself, start it before creating this server (starting a server that is already starting fails).

### Client (`w-comor-socketio-client`)
* `opt` is read once and is no longer written back (`opt.url`, `opt.token` and `opt.ioSettings` are not filled in any more); `opt.token` must be a non-empty string (otherwise `'*'`), `opt.ioSettings` a plain object, and `opt.open`, `opt.close`, `opt.error`, `opt.reconn` functions.
* A call rejects with an `Error` whose `code` is `W_COMOR_INVALID_INPUT` (input that cannot be serialized, or socket.io throws while sending; nothing is sent), `W_COMOR_DISCONNECTED` (the connection was lost before the reply, or the connection is permanently gone) or `W_COMOR_REMOTE_ERROR` (the function rejected or threw on the server; `remoteName` and `remoteCode` carry the server-side error name and code). Before, such calls never settled. Calls made while disconnected but still reconnecting are buffered by socket.io and sent after reconnection.
* The connection is permanently gone when reconnection was given up (`ioSettings.reconnectionAttempts` used up), when `ioSettings.reconnection` is `false` and the connection is lost, or when the server closes the connection on purpose (socket.io-client does not reconnect then). Calls still waiting, and calls made afterwards, reject at once with `W_COMOR_DISCONNECTED` (before, they were buffered by socket.io and never settled). There is no way to revive such a client; create a new one.
* A reply whose `output` is `0`, `false`, `''` or `null` now resolves the call (before, it never settled).
* `opt.reconn` is now called after a reconnection (socket.io-client v3 and later emit `reconnect` on the manager, not on the socket, so it was never called before).
* `opt.error` is now called when the connection fails (server not reachable, connection refused by the server, and each failed automatic reconnection attempt), with the error socket.io-client reports as `connect_error`; it is still called when the function list cannot be obtained. Before, `opt.error` was attached to the socket `error` event, which socket.io-client v4 never emits, so connection failures were never reported. With the default automatic reconnection it can be called once per attempt while the server is down.

## Breaking changes (after 1.0.105)
Error replies are built with `cvErr` of `wsemi`, a function result that cannot be transmitted now rejects the call instead of leaving it waiting, and an invalid `opt.token` is refused. Valid calls keep their behavior and message format.

### Server (`w-comor-socketio-server`)
* `opt` may be omitted (`undefined` or `null`); every key then takes its default (before, an error was thrown). A given `opt` that is not a plain object still throws `invalid opt: must be a readable object`.
* A rejected or thrown value (from a function or from `opt.filterFuncs`) still gives `reject: true` with `output: { err, name?, code? }` and no stack, now converted by `cvErr`:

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
    * Objects: `{ message: '' }` gives `unknown error`, `{ message: 7 }` gives `7`, `{ message: null }` gives `null`, an object with only `cause` gives the cause's message, one whose `message` is a function gives `[Function]`.
    * Circular structures give JSON with `[Circular]` (before `[object Object]`), an object that appears twice is also `[Circular]` the second time, nested `BigInt` becomes a string, objects nested beyond 6 levels are cut to `[Deep]`, `Date` is ISO text without quotes, `RegExp` is its literal, `Map` and `Set` give `[object Map]` and `[object Set]`, `Buffer` gives `[Binary n bytes]`, an object whose `toJSON` returns `undefined` gives `unknown error`, and one whose `toJSON` returns a string gives that string without quotes.
    * A value that cannot be read no longer always gives `unknown error`: a throwing `message` accessor gives `[Getter/Setter]`, a revoked Proxy gives `***`.
* A function result that cannot be transmitted (a function or class, a `Symbol`, or a value whose `toJSON` returns `undefined`) is answered with `reject: true` and `output: { err: 'can not serialize output' }`, like `BigInt` and circular structures, and the client call rejects with `W_COMOR_REMOTE_ERROR` (before, the reply had no `output` and the call never settled). A function that returns `undefined` is still answered with `output: null`.
* A request whose `_id` cannot be serialized again (extremely deep nesting) is answered with `reject: true` and `output: { err: 'can not serialize output' }` without `_id`. Before, one such message ended the server process, even with an invalid token; upgrade servers that are reachable from untrusted networks.

### Client (`w-comor-socketio-client`)
* `opt.token` identifies the user. When it is given but invalid (anything but a non-empty string without lone surrogate code units, or a getter that throws), the Promise returned by the constructor rejects with `invalid opt.token: must be a non-empty well-formed string` and no connection is made (before, `'*'` was used instead, connecting under another identity). `undefined` and `null` still mean `'*'`.
* When `opt` is given but is not a plain object (array, number, string, `Map`, function, class instance...), the Promise rejects with `invalid opt: must be a readable object` (before, every key took its default: it connected to `http://localhost:8080` as `'*'`). `undefined` and `null` still mean all defaults.

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-comor-socketio/global.html).