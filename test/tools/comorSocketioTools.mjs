//測試輔助: 本機伺服器(只連127.0.0.1, 不外連)、Hapi.server之記錄替身、原生socket.io使用者端、未處理rejection收集器、使用者端內部狀態之攔截器
import assert from 'assert/strict'
import net from 'net'
import http from 'http'
import Hapi from '@hapi/hapi'
import evem from 'wsemi/src/evem.mjs'
import { Server as IoServer } from 'socket.io'
import { io as ioClient, Socket as IoSocket } from 'socket.io-client'


//HOST, 測試一律只綁本機回送位址
export let HOST = '127.0.0.1'


//TAG, 伺服器端之診斷標籤; NOAUTH_MSG, 未設驗證之提示(逐字)
export let TAG = 'w-comor-socketio WComorSocketioServer'
export let NOAUTH_MSG = `[${TAG}] no verification is set, anyone who can connect can use this service; set opt.authenticate to require it`


//muteNoAuth, 濾掉恰為未設驗證提示之console.warn(未給authenticate之案各輸出一行), 其餘照常輸出; 回傳還原函數
export function muteNoAuth() {
    let orig = console.warn
    console.warn = function(...args) {
        if (args[0] !== NOAUTH_MSG) {
            orig.apply(console, args)
        }
    }
    return function() {
        console.warn = orig
    }
}


export function wait(ms) {
    return new Promise(function(resolve) {
        setTimeout(resolve, ms)
    })
}


//yieldLoop, 讓出事件迴圈兩輪, 使已排入之微任務與setImmediate回呼先執行
export async function yieldLoop() {
    await new Promise(function(resolve) {
        setImmediate(resolve)
    })
    await new Promise(function(resolve) {
        setImmediate(resolve)
    })
}


//waitUntil, 以可觀察條件同步(輪詢條件函數, 逾時拋錯), 不以固定延時後即斷言
export async function waitUntil(fn, msg, ms = 15000) {
    let t0 = Date.now()
    while (!fn()) {
        if (Date.now() - t0 > ms) {
            throw new Error(`timeout: ${msg}`)
        }
        await wait(5)
    }
}


//可用埠之探測: 由base起往上, 同一程序內不重複配發(逐檔使用不同之base以免平行時相撞)
let lastPorts = {}
function isFree(port) {
    return new Promise(function(resolve) {
        let s = net.createServer()
        s.once('error', function() {
            resolve(false)
        })
        s.listen(port, HOST, function() {
            s.close(function() {
                resolve(true)
            })
        })
    })
}
export async function findFreePort(base) {
    let p = (lastPorts[base] || (base - 1)) + 1
    for (let i = 0; i < 300; i++, p++) {
        if (await isFree(p)) {
            lastPorts[base] = p
            return p
        }
    }
    throw new Error(`no free port from ${base}`)
}


//spyHapiServer, 暫時替換Hapi.server: 記錄傳入之設定, 實際以forcePort與本機位址建立(測試不綁8080等預設埠, 亦可驗證傳給Hapi之port)
export function spyHapiServer(forcePort) {
    let orig = Hapi.server
    let calls = []
    let servers = []
    Hapi.server = function(o) {
        calls.push(o)
        let s = orig.call(Hapi, Object.assign({}, o, { port: forcePort, host: HOST }))
        servers.push(s)
        return s
    }
    return {
        calls,
        servers,
        restore: function() {
            Hapi.server = orig
        },
    }
}


//waitListening, 等hapi伺服器開始監聽
export async function waitListening(server) {
    await waitUntil(function() {
        return server.listener.listening
    }, 'hapi server listening')
}


//stopHapi, 關閉hapi伺服器(含其上之socket.io連線)
export async function stopHapi(server) {
    if (server.listener.listening) {
        await server.stop({ timeout: 200 })
    }
}


//JOIN, 原生使用者端(openRaw)連線時所帶之token: startLib所起之伺服器於連線時恆放行, 不呼叫該案之authenticate, 使各案只驗每則請求之驗證; 連線時之驗證見test/api-auth.test.mjs
export let JOIN = 'token-to-join'


//startLib, 啟動本套件伺服器(內建hapi伺服器), 等其開始監聽, 回傳{ server, port, url, spy, close, stop }; port由替身強制為0(系統配發)並只綁本機位址, 故不必由opt給
export async function startLib(WComorSocketioServer, opt) {
    let fn = opt?.authenticate
    if (typeof fn === 'function') {
        opt = { ...opt, authenticate: (token) => token === JOIN || fn(token) }
    }
    let spy = spyHapiServer(0)
    let pm = null
    try {
        pm = new WComorSocketioServer(opt)
    }
    finally {
        spy.restore()
    }
    let srv = await pm
    return {
        server: spy.servers[0],
        port: srv.port,
        url: `http://${HOST}:${srv.port}`,
        spy,
        close: srv.close,
        stop: srv.close,
    }
}


//openRaw, 原生socket.io使用者端(不經本套件使用者端), 用於送出任意遠端訊息並收集回覆
export async function openRaw(url, ioOpt = {}) {
    let sock = ioClient(url, Object.assign({ reconnection: false, transports: ['websocket'], auth: { token: JOIN } }, ioOpt))
    let msgs = [] //收到之message事件, 已j2o
    let raws = [] //收到之原始字串
    sock.on('message', function(m) {
        raws.push(m)
        try {
            msgs.push(JSON.parse(m))
        }
        catch (err) {
            msgs.push(undefined)
        }
    })
    await new Promise(function(resolve, reject) {
        sock.once('connect', resolve)
        sock.once('connect_error', reject)
    })
    let api = {
        sock,
        msgs,
        raws,
        send: function(v) {
            sock.send(typeof v === 'string' ? v : JSON.stringify(v))
        },
        close: function() {
            sock.close()
        },
    }

    //waitMsg, 等符合條件之回覆
    api.waitMsg = async function(pred, ms = 15000) {
        let hit = null
        await waitUntil(function() {
            hit = msgs.find(function(m) {
                return m !== undefined && pred(m)
            })
            return hit !== undefined
        }, 'message from server', ms)
        return hit
    }

    //rpc, 送出一次呼叫並等其回覆
    let n = 0
    api.rpc = async function(func, input, token = '*', ms = 15000) {
        n++
        let _id = `id-${n}`
        api.send({ token, _id, func, input })
        return api.waitMsg(function(m) {
            return m._id === _id
        }, ms)
    }

    return api
}


//assertFail, 伺服器端固定訊息之失敗回覆: output只有固定訊息, 且reject旗標恰為true; msg須有預設, 以undefined傳給assert者於不相符時只得到引數型別之錯誤而看不到差異
export function assertFail(m, err, msg = 'reply of a refused call') {
    assert.deepEqual(m.output, { err }, msg)
    assert.equal(m.reject, true, msg)
}


//rejectOf, 取得建構所回傳Promise之拒絕值: fn同步拋錯、未回傳Promise或未被拒絕者皆使該案失敗
export async function rejectOf(fn) {
    let pm = fn()
    assert.equal(pm instanceof Promise, true, 'must return a Promise')
    return pm.then(function() {
        throw new Error('should be rejected')
    }, function(err) {
        return err
    })
}


//settle, 等Promise落定, 逾時回pending(不以逾時拋錯, 使永懸以斷言失敗呈現); 預設之上限僅防懸置, 斷言「不落定」者自給較短之ms
export function settle(p, ms = 15000) {
    let t = null
    return Promise.race([
        p.then(function(v) {
            return { state: 'resolved', v }
        }, function(e) {
            return { state: 'rejected', e }
        }),
        new Promise(function(resolve) {
            t = setTimeout(function() {
                resolve({ state: 'pending' })
            }, ms)
        }),
    ]).finally(function() {
        clearTimeout(t)
    })
}


//watchUnhandled, 收集未處理之rejection(mocha不判案內產生之unhandledRejection為失敗, 須自行收集; 同一rejection可能收到2次, 以Set去重)
export function watchUnhandled() {
    let got = []
    function h(reason) {
        got.push(reason)
    }
    process.on('unhandledRejection', h)
    return {
        got,
        //stop, 讓出事件迴圈後停止收集, 回傳去重後之rejection訊息陣列
        stop: async function() {
            await yieldLoop()
            process.off('unhandledRejection', h)
            return Array.from(new Set(got.map(function(v) {
                return (v && v.message) ? v.message : String(v)
            })))
        },
    }
}


//spyClientInternals, 暫時攔截使用者端內部之三樣物件(白箱, 驗證呼叫結束後不殘留, 與預設值之落點): 事件發射器(wsemi evem即eventemitter3)、等待回覆之登記表(值為{ sent, reject }之Map)、socket.io-client之Socket; 須於建立使用者端之前呼叫, 結束時restore
export function spyClientInternals() {
    let EE = Object.getPrototypeOf(evem())
    let origOn = EE.on
    let origSet = Map.prototype.set
    let hadOwnSockOn = Object.prototype.hasOwnProperty.call(IoSocket.prototype, 'on')
    let origSockOn = IoSocket.prototype.on
    let emitters = new Set()
    let pendingMaps = new Set()
    let sockets = new Set()
    EE.on = function(...args) {
        emitters.add(this)
        return origOn.apply(this, args)
    }
    //白箱攔截使用者端內部之登記表, 刻意暫時替換Map.prototype.set(restore還原)
    // eslint-disable-next-line no-extend-native
    Map.prototype.set = function(k, v) {
        if (typeof k === 'string' && v !== null && typeof v === 'object' && typeof v.reject === 'function' && Object.hasOwn(v, 'sent')) {
            pendingMaps.add(this)
        }
        return origSet.call(this, k, v)
    }
    IoSocket.prototype.on = function(...args) {
        sockets.add(this)
        return origSockOn.apply(this, args)
    }
    return {
        emitters,
        pendingMaps,
        sockets,
        //left, 殘留之監聽事件名稱與等待回覆之登記筆數
        left: function() {
            let names = []
            emitters.forEach(function(e) {
                names.push(...e.eventNames())
            })
            let pendings = 0
            pendingMaps.forEach(function(m) {
                pendings += m.size
            })
            return { names, pendings }
        },
        //closeAll, 關閉所攔截到之socket(停止其重連計時器)
        closeAll: function() {
            sockets.forEach(function(s) {
                s.close()
            })
        },
        restore: function() {
            EE.on = origOn
            // eslint-disable-next-line no-extend-native
            Map.prototype.set = origSet
            if (hadOwnSockOn) {
                IoSocket.prototype.on = origSockOn
            }
            else {
                delete IoSocket.prototype.on
            }
        },
    }
}


//startFixture, 夾具socket.io伺服器(不經本套件伺服器, 埠由系統配發), 供使用者端測試控制回覆內容與連線中斷; handler(socket, req, fx)處理每個請求
export async function startFixture(handler) {
    let hs = http.createServer()
    let io = new IoServer(hs, { allowUpgrades: false }) //不由長輪詢升級: 升級途中由伺服器端中斷者, 使用者端收不到關閉之通知而等到心跳逾時(約45秒)
    let fx = {
        port: null, //監聽後給予
        url: '',
        io,
        sockets: [],
        received: [], //收到之請求(已解析)
        handler,
        //reply, 回覆(形狀同本套件伺服器: 只有_id、output與extra所給之reject)
        reply: function(socket, req, output, extra = {}) {
            socket.send(JSON.stringify(Object.assign({ _id: req._id, output }, extra)))
        },
        close: async function() {
            io.close()
            hs.closeAllConnections() //路徑不符之請求不會被回應, 須強制結束連線才能關閉
            await new Promise(function(resolve) {
                if (!hs.listening) {
                    resolve()
                    return
                }
                hs.close(function() {
                    resolve()
                })
            })
        },
    }
    io.on('connect', function(socket) {
        fx.sockets.push(socket)
        socket.on('message', function(msg) {
            let req = JSON.parse(msg)
            fx.received.push(req)
            fx.handler(socket, req, fx)
        })
    })
    await new Promise(function(resolve, reject) {
        hs.once('error', reject)
        hs.listen(0, HOST, resolve)
    })
    fx.port = hs.address().port
    fx.url = `http://${HOST}:${fx.port}`
    return fx
}


//occupyPort, 以本測試自建之net伺服器占住一個127.0.0.1之埠(由系統配發), 供重現綁埠失敗(EADDRINUSE)
export async function occupyPort() {
    let srv = net.createServer()
    await new Promise(function(resolve, reject) {
        srv.once('error', reject)
        srv.listen(0, HOST, resolve)
    })
    return {
        port: srv.address().port,
        close: function() {
            return new Promise(function(resolve) {
                srv.close(resolve)
            })
        },
    }
}


//mkSink, 收集器, 供傳入opt.funLog: 記錄每次呼叫之訊息、資訊、錯誤與引數個數, waitFor(n)於收到至少n則時resolve(逾時即reject, 以事件同步不以延時)
export function mkSink() {
    let msgs = []
    let infos = []
    let errs = []
    let counts = []
    let waiters = []
    return {
        msgs,
        infos,
        errs,
        counts,
        fn: function(...args) {
            msgs.push(args[0])
            infos.push(args[1])
            errs.push(args[2])
            counts.push(args.length)
            waiters.slice().forEach(function(w) {
                if (msgs.length >= w.n) {
                    w.resolve()
                }
            })
        },
        waitFor: function(n, ms = 15000) {
            if (msgs.length >= n) {
                return Promise.resolve()
            }
            return new Promise(function(resolve, reject) {
                let w = { n }
                let t = setTimeout(function() {
                    waiters = waiters.filter((x) => x !== w)
                    reject(new Error(`expected ${n} messages, got ${msgs.length}`))
                }, ms)
                w.resolve = function() {
                    clearTimeout(t)
                    waiters = waiters.filter((x) => x !== w)
                    resolve()
                }
                waiters.push(w)
            })
        },
    }
}


//mockWarn, 暫時把console.warn換成收集器(不輸出), 供斷言未給funLog時之回報出口; msgs、infos、counts與waitFor(n)同mkSink
export function mockWarn() {
    let sink = mkSink()
    let orig = console.warn
    console.warn = sink.fn
    return {
        infos: sink.infos,
        counts: sink.counts,
        msgs: sink.msgs,
        waitFor: sink.waitFor,
        restore: function() {
            console.warn = orig
        },
    }
}


//fakeHapiServer, 暫時把Hapi.server換成替身(不綁埠): listener為未監聽之http伺服器(供socket.io掛上), 記錄ext與stop之呼叫; 用於測試獨立啟動路徑之失敗(替身之start可指定失敗). 本服務不加入路由, 故不提供register與route
//opt.startError: 有此自有屬性時, start拒絕為該值; opt.listener: 改用所給之listener
export function fakeHapiServer(opt = {}) {
    let orig = Hapi.server
    let servers = []
    Hapi.server = function(cfg) {
        let s = {
            cfg,
            listener: Object.hasOwn(opt, 'listener') ? opt.listener : http.createServer(),
            exts: [],
            stops: [],
            started: false,
            info: { uri: 'http://fake.invalid', port: 12345 },
            ext: function(...args) {
                this.exts.push(args)
            },
            stop: async function(...args) {
                this.stops.push(args)
            },
            start: async function() {
                if (Object.hasOwn(opt, 'startError')) {
                    throw opt.startError
                }
                this.started = true
            },
        }
        servers.push(s)
        return s
    }
    return {
        servers,
        restore: function() {
            Hapi.server = orig
        },
    }
}


//fakeExternalHapi, 外部hapi伺服器之替身(只含本服務會用到之start、ext與listener, 另記錄stop是否被呼叫): start拒絕為opt.startError(有此自有屬性時), 否則記錄started
export function fakeExternalHapi(opt = {}) {
    return {
        listener: http.createServer(),
        started: false,
        stops: 0,
        info: { uri: 'http://fake.invalid', port: 23456 },
        ext: function() {},
        stop: async function() {
            this.stops++
        },
        start: async function() {
            if (Object.hasOwn(opt, 'startError')) {
                throw opt.startError
            }
            this.started = true
        },
    }
}
