//測試輔助: 本機伺服器(只連127.0.0.1, 不外連)、Hapi.server之記錄替身、原生socket.io使用者端、未處理rejection收集器、使用者端內部狀態之攔截器
import net from 'net'
import http from 'http'
import Hapi from '@hapi/hapi'
import evem from 'wsemi/src/evem.mjs'
import { Server as IoServer } from 'socket.io'
import { io as ioClient, Socket as IoSocket } from 'socket.io-client'


//HOST, 測試一律只綁本機回送位址
export let HOST = '127.0.0.1'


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
export async function waitUntil(fn, msg, ms = 3000) {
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


//startLib, 以測試用埠啟動本套件伺服器(內建hapi伺服器, port由替身強制為本機測試埠), 回傳{ server, port, url, spy, stop }
export async function startLib(WComorSocketioServer, base, opt) {
    let port = await findFreePort(base)
    let spy = spyHapiServer(port)
    try {
        new WComorSocketioServer(opt)
    }
    finally {
        spy.restore()
    }
    let server = spy.servers[0]
    await waitListening(server)
    return {
        server,
        port,
        url: `http://${HOST}:${port}`,
        spy,
        stop: async function() {
            await stopHapi(server)
        },
    }
}


//openRaw, 原生socket.io使用者端(不經本套件使用者端), 用於送出任意遠端訊息並收集回覆
export async function openRaw(url, ioOpt = {}) {
    let sock = ioClient(url, Object.assign({ reconnection: false, transports: ['websocket'] }, ioOpt))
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
    api.waitMsg = async function(pred, ms = 2000) {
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
    api.rpc = async function(func, input, token = '*', ms = 2000) {
        n++
        let _id = `id-${n}`
        api.send({ token, _id, func, input })
        return api.waitMsg(function(m) {
            return m._id === _id
        }, ms)
    }

    return api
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


//startFixture, 夾具socket.io伺服器(不經本套件伺服器), 供使用者端測試控制回覆內容與連線中斷; handler(socket, req, fx)處理每個請求
export async function startFixture(base, handler) {
    let port = await findFreePort(base)
    let hs = http.createServer()
    let io = new IoServer(hs)
    let fx = {
        port,
        url: `http://${HOST}:${port}`,
        io,
        sockets: [],
        received: [], //收到之請求(已解析)
        handler,
        //reply, 回覆
        reply: function(socket, req, output, extra = {}) {
            socket.send(JSON.stringify(Object.assign({ token: req.token, _id: req._id, func: req.func, output }, extra)))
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
    await new Promise(function(resolve) {
        hs.listen(port, HOST, resolve)
    })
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


//mkSink, 收集器, 供傳入opt.funLog: 記錄每次呼叫之訊息與資訊, waitFor(n)於收到至少n則時resolve(逾時即reject, 以事件同步不以延時)
export function mkSink() {
    let msgs = []
    let infos = []
    let waiters = []
    return {
        msgs,
        infos,
        fn: function(msg, info) {
            msgs.push(msg)
            infos.push(info)
            waiters.slice().forEach(function(w) {
                if (msgs.length >= w.n) {
                    w.resolve()
                }
            })
        },
        waitFor: function(n, ms = 4000) {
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


//mockWarn, 暫時把console.warn換成收集器(不輸出), 供斷言未給funLog時之回報出口; waitFor(n)同mkSink
export function mockWarn() {
    let sink = mkSink()
    let orig = console.warn
    console.warn = function(m) {
        sink.fn(String(m))
    }
    return {
        msgs: sink.msgs,
        waitFor: sink.waitFor,
        restore: function() {
            console.warn = orig
        },
    }
}


//fakeHapiServer, 暫時把Hapi.server換成替身(不綁埠): listener為未監聽之http伺服器(供socket.io掛上), 記錄route之呼叫; 用於測試獨立啟動路徑之失敗(替身之register、route、start可指定失敗)
//opt.registerError、opt.routeError、opt.startError: 有此自有屬性時, 對應方法拒絕或拋出該值
export function fakeHapiServer(opt = {}) {
    let orig = Hapi.server
    let servers = []
    Hapi.server = function(cfg) {
        let s = {
            cfg,
            listener: http.createServer(),
            routes: [],
            started: false,
            info: { uri: 'http://fake.invalid' },
            register: async function() {
                if (Object.hasOwn(opt, 'registerError')) {
                    throw opt.registerError
                }
            },
            route: function(r) {
                if (Object.hasOwn(opt, 'routeError')) {
                    throw opt.routeError
                }
                this.routes.push(r)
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


//fakeExternalHapi, 外部hapi伺服器之替身(只含本服務會用到之start與listener): start拒絕為opt.startError(有此自有屬性時), 否則記錄started
export function fakeExternalHapi(opt = {}) {
    return {
        listener: http.createServer(),
        started: false,
        info: { uri: 'http://fake.invalid' },
        start: async function() {
            if (Object.hasOwn(opt, 'startError')) {
                throw opt.startError
            }
            this.started = true
        },
    }
}
