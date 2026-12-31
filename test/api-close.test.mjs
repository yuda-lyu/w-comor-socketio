//兩端之關閉、監聽位址與port 0、外部hapi伺服器之卸下與重建: 以真實socket.io連線, 只連127.0.0.1
//規則帳本: sgud/rule/rulebook.md
import assert from 'assert/strict'
import http from 'http'
import net from 'net'
import Hapi from '@hapi/hapi'
import { io as ioClient } from 'socket.io-client'
import WComorSocketioServer from '../src/WComorSocketioServer.mjs'
import { HOST, waitUntil, settle, rejectOf, mkSink, mockWarn, occupyPort, stopHapi, fakeHapiServer, fakeExternalHapi, spyClientInternals } from './tools/comorSocketioTools.mjs'
import { tt, defer, fixture, client, noNet, captureConsole, assertCallErr, handshake, RECONN } from './tools/caseHelper.mjs'
import { runClosed } from './tools/closeHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


useNetGuard()


let LOST = 'connection is closed before getting the reply'
let CLOSING = 'client is closed before getting the reply'


//serve, 以真實設定(不替換Hapi.server)啟動伺服器, 回傳{ srv, url, opt }
async function serve(opt = {}) {
    let o = { port: 0, host: HOST, authenticate: () => true, funLog: () => {}, funcs: { f: (v) => v }, ...opt }
    let srv = await new WComorSocketioServer(o)
    defer(() => srv.close())
    return { srv, url: `http://${HOST}:${srv.port}` }
}


//external, 使用方自己之hapi伺服器, 另有一條自己之路由
function external() {
    let s = Hapi.server({ port: 0, host: HOST })
    defer(() => stopHapi(s))
    s.route({ method: 'GET', path: '/other', handler: () => 'other' })
    return s
}


//nUpgrade, listener上upgrade監聽之數目
function nUpgrade(s) {
    return s.listener.listeners('upgrade').length
}


//canListen, 該埠是否可再監聽
function canListen(port) {
    return new Promise(function(resolve) {
        let s = net.createServer()
        s.once('error', () => resolve(false))
        s.listen(port, HOST, () => s.close(() => resolve(true)))
    })
}


//assertBoth, 以兩種傳輸各連線並呼叫一次
async function assertBoth(url, path = '/socket.io') {
    for (let t of ['websocket', 'polling']) {
        let { pm } = client(url, { ioSettings: { reconnection: false, transports: [t], path } })
        let s = await settle(pm)
        assert.equal(s.state, 'resolved', t)
        assert.equal(await s.v.f(t), t)
        await pm.close()
    }
}


describe('api-close', function() {


    describe('伺服器端: 啟動', function() {

        tt('resolve{ port, close }, port為實際監聽之埠, 0與字串0皆由系統配發; 有無new皆同', async function() {
            for (let [port, isNew] of [[0, true], ['0', false]]) {
                let con = captureConsole()
                let srv = null
                try {
                    let opt = { port, host: HOST, authenticate: () => true, funcs: { f: (v) => v } }
                    srv = await (isNew ? new WComorSocketioServer(opt) : WComorSocketioServer(opt))
                }
                finally {
                    con.restore()
                }
                defer(srv.close)
                assert.deepEqual(Object.keys(srv), ['port', 'close'])
                assert.equal(Number.isInteger(srv.port) && srv.port > 0, true)
                assert.deepEqual(con.lines, [`Server running at: http://${HOST}:${srv.port}`])
                await assertBoth(`http://${HOST}:${srv.port}`)
            }
        })

        //hapi於建立時即算出其網址, 不真的監聽, 故與本機有無IPv6無關; 使用方自己給hapi之uri原樣輸出
        for (let [name, o, uri] of [['IPv6位址', { host: '::1' }, 'http://[::1]:12345'], ['IPv6位址(完整寫法)', { host: '0:0:0:0:0:0:0:1' }, 'http://[0:0:0:0:0:0:0:1]:12345'], ['IPv4位址', { host: HOST }, `http://${HOST}:12345`], ['IPv6位址而另給uri', { host: '::1', uri: 'http://public.example/x' }, 'http://public.example/x']]) {
            tt(`啟動紀錄之網址: ${name}`, async function() {
                let server = Hapi.server({ port: 12345, ...o })
                server.start = async () => {}
                let con = captureConsole()
                try {
                    await new WComorSocketioServer({ serverHapi: server, authenticate: () => true })
                }
                finally {
                    con.restore()
                }
                assert.deepEqual(con.lines, [`Server running at: ${uri}`])
            })
        }

        tt('port與host照所給者傳給hapi, 未給host(undefined、null)者設定無host鍵', async function() {
            for (let [o, want] of [[{ port: '0', host: 'localhost' }, { port: 0, host: 'localhost' }], [{ port: 5 }, { port: 5 }], [{ host: undefined }, { port: 8080 }], [{ host: null }, { port: 8080 }]]) {
                let fk = fakeHapiServer()
                try {
                    await new WComorSocketioServer({ authenticate: () => true, ...o })
                }
                finally {
                    fk.restore()
                }
                let { routes, ...cfg } = fk.servers[0].cfg
                assert.deepEqual(cfg, want)
                assert.deepEqual(routes, { cors: true })
            }
        })

        for (let [name, host] of [['空字串', ''], ['5', 5], ['空物件', {}]]) {
            tt(`host為${name}: 以固定訊息reject, 不改為監聽全部介面, 不建立伺服器`, async function() {
                let fk = fakeHapiServer()
                let err = null
                try {
                    err = await rejectOf(() => new WComorSocketioServer({ host, authenticate: () => true }))
                }
                finally {
                    fk.restore()
                }
                assert.equal(err.message, 'invalid opt.host: must be a non-empty string')
                assert.equal(fk.servers.length, 0)
            })
        }

        tt('host無法解析時以原錯誤reject', async function() {
            let sink = mkSink()
            let orig = net.Server.prototype.listen
            let raised = Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' }) //替身: 不查詢名稱伺服器
            net.Server.prototype.listen = function() {
                process.nextTick(() => this.emit('error', raised))
                return this
            }
            let err = null
            try {
                err = await rejectOf(() => new WComorSocketioServer({ port: 0, host: 'no-such-host.invalid', authenticate: () => true, funLog: sink.fn }))
            }
            finally {
                net.Server.prototype.listen = orig
            }
            assert.equal(err, raised)
            assert.deepEqual(sink.msgs, [])
        })

        //掛入之途中即失敗者: 建立socket.io伺服器時拋錯
        for (let mode of ['自建', '外部']) {
            tt(`${mode}之hapi伺服器於掛上socket.io時拋錯: 以原錯誤reject, 不回報、主控台0行、不停止伺服器`, async function() {
                let raised = new Error('listeners')
                let listener = http.createServer()
                let orig = listener.listeners
                listener.listeners = function(name) {
                    if (name === 'request') {
                        throw raised
                    }
                    return orig.call(this, name)
                }
                let sink = mkSink()
                let ext = Object.assign(fakeExternalHapi(), { listener })
                let fk = fakeHapiServer({ listener })
                let con = captureConsole()
                let err = null
                try {
                    err = await rejectOf(() => new WComorSocketioServer({ authenticate: () => true, funLog: sink.fn, ...(mode === '外部' ? { serverHapi: ext } : {}) }))
                }
                finally {
                    con.restore()
                    fk.restore()
                }
                assert.equal(err, raised)
                assert.deepEqual([sink.msgs, con.lines], [[], []])
                assert.equal(orig.call(listener, 'upgrade').length, 0)
                assert.equal(ext.stops, 0)
            })
        }

    })


    describe('伺服器端: close', function() {

        for (let t of ['websocket', 'polling']) {
            tt(`${t}: 等待中之呼叫失敗而函數跑完, 同埠可再監聽, 重啟後使用者端自動恢復`, async function() {
                let end = null
                let ended = 0
                let hold = () => new Promise((resolve) => {
                    end = () => {
                        ended++
                        resolve(1)
                    }
                })
                let { srv, url } = await serve({ funcs: { hold, f: (v) => v } })
                let { pm, c } = client(url, { ioSettings: { ...RECONN, transports: [t] } })
                let wo = await pm
                let held = settle(wo.hold(null))
                await waitUntil(() => end !== null, 'hold called')
                let p = srv.close()
                assert.equal(srv.close(), p)
                assertCallErr(await held, 'W_COMOR_DISCONNECTED', LOST)
                assert.equal(await p, undefined)
                assert.equal(srv.close(), p)
                end()
                assert.equal(ended, 1)
                assert.equal(await canListen(srv.port), true)
                assert.equal(c.close, 1)
                await serve({ port: srv.port })
                await waitUntil(() => c.reconn === 1, 'reconnected')
                assert.equal(await wo.f('again'), 'again')
            })
        }

        tt('自建者以1秒之時限停止且只停止一次, 外部者不停止', async function() {
            let fk = fakeHapiServer()
            let srv = null
            try {
                srv = await new WComorSocketioServer({ authenticate: () => true })
            }
            finally {
                fk.restore()
            }
            assert.equal(srv.port, 12345)
            await srv.close()
            await srv.close()
            assert.deepEqual(fk.servers[0].stops, [[{ timeout: 1000 }]])
            let ext = fakeExternalHapi()
            srv = await new WComorSocketioServer({ serverHapi: ext, authenticate: () => true })
            assert.equal(srv.port, 23456)
            await srv.close()
            assert.equal(ext.stops, 0)
        })

        tt('外部hapi伺服器: 關閉後其他路由與並存之另一路徑服務照常, 交握得403, 同路徑可重建而兩種傳輸皆可連', async function() {
            let s = external()
            let base = nUpgrade(s)
            let a = await serve({ serverHapi: s })
            let b = await serve({ serverHapi: s, pathPolling: '/b' })
            assert.equal(a.srv.port, s.info.port)
            assert.equal(nUpgrade(s), base + 2)
            let ca = client(a.url)
            let cb = client(b.url, { ioSettings: { reconnection: false, path: '/b' } })
            let [, wb] = await Promise.all([ca.pm, cb.pm])
            assert.equal((await handshake(a.url)).status, 200)

            await a.srv.close()
            await waitUntil(() => ca.c.close === 1, 'client of the closed service disconnected')
            assert.equal(nUpgrade(s), base + 1)
            assert.equal((await handshake(a.url)).status, 403)
            assert.equal((await s.inject('/other')).payload, 'other')
            assert.equal(s.listener.listening, true)
            assert.equal(await wb.f(1), 1)
            assert.equal(cb.c.close, 0)
            await assertBoth(b.url, '/b')

            await serve({ serverHapi: s })
            assert.equal(nUpgrade(s), base + 2)
            await assertBoth(a.url)
            assert.equal(await wb.f(2), 2)
        })

        tt('外部hapi伺服器之start首次拒絕: 以原錯誤reject並卸下, 於同一伺服器可重建而兩種傳輸皆可連', async function() {
            let s = external()
            let base = nUpgrade(s)
            let raised = Object.assign(new Error('first start'), { code: 'EFIRST' })
            let orig = s.start
            s.start = async () => {
                s.start = orig
                throw raised
            }
            let sink = mkSink()
            let err = await rejectOf(() => new WComorSocketioServer({ serverHapi: s, authenticate: () => true, funLog: sink.fn }))
            assert.equal(err, raised)
            assert.deepEqual(sink.msgs, [])
            assert.equal(nUpgrade(s), base)

            //使用方自行啟動該伺服器: 失敗之服務不再回應
            await s.start()
            assert.equal((await handshake(s.info.uri)).status, 403)
            let { url } = await serve({ serverHapi: s })
            assert.equal(nUpgrade(s), base + 1)
            await assertBoth(url)
        })

    })


    describe('使用者端: close', function() {

        tt('已連線: 等待中與其後之呼叫皆以W_COMOR_CLOSED失敗, 不再觸發回呼, 重複呼叫為同一個Promise', async function() {
            let spy = spyClientInternals()
            defer(spy.restore)
            let ns = []
            let got = 0
            let { url } = await serve({
                onClientChange: (clients) => ns.push(clients.length),
                funcs: {
                    hold: () => {
                        got++
                        return new Promise(() => {})
                    },
                },
            })
            let { pm, c } = client(url, { ioSettings: RECONN })
            let wo = await pm
            let held = settle(wo.hold(null))
            await waitUntil(() => got === 1, 'hold called')
            let p = pm.close()
            assert.equal(pm.close(), p)
            assertCallErr(await held, 'W_COMOR_CLOSED', CLOSING)
            assertCallErr(await settle(wo.hold(null)), 'W_COMOR_CLOSED', 'client is closed, can not call: hold')
            assert.equal(await p, undefined)
            assert.equal(Array.from(spy.sockets)[0].io.engine.readyState, 'closed')
            assert.equal(pm.close(), p)
            await waitUntil(() => ns.at(-1) === 0, 'server saw the disconnection')
            assert.deepEqual(c, { open: 1, close: 0, reconn: 0, errors: [] })
            assert.deepEqual(spy.left(), { names: [], pendings: 0 })
            assert.equal(got, 1)
            assert.equal(Object.hasOwn(pm.then(() => {}), 'close'), false)
        })

        //input於序列化時會執行其toJSON與存取器, 皆為使用方之程式
        let inputs = [
            ['toJSON', (close) => ({ toJSON: close })],
            ['存取器', (close) => Object.defineProperty({}, 'a', { enumerable: true, get: close })],
            ['toJSON, 其後拋錯', (close) => ({
                toJSON: () => {
                    close()
                    throw new Error('toJSON')
                },
            })],
        ]
        for (let [name, get] of inputs) {
            tt(`輸入於序列化途中呼叫close者(${name}): 該次呼叫與其後者皆以W_COMOR_CLOSED失敗而不執行`, async function() {
                let spy = spyClientInternals()
                defer(spy.restore)
                let ns = []
                let got = 0
                let { url } = await serve({ onClientChange: (clients) => ns.push(clients.length), funcs: { f: () => ++got } })
                let { pm, c } = client(url, { ioSettings: RECONN })
                let wo = await pm
                let n = 0
                let s = await settle(wo.f(get(() => {
                    n++
                    pm.close()
                })))
                assertCallErr(s, 'W_COMOR_CLOSED', 'client is closed, can not call: f')
                assertCallErr(await settle(wo.f(1)), 'W_COMOR_CLOSED', 'client is closed, can not call: f')
                assert.equal(n, 1)
                assert.deepEqual(spy.left(), { names: [], pendings: 0 })
                await waitUntil(() => ns.at(-1) === 0, 'server saw the disconnection')
                assert.equal(got, 0)
                assert.deepEqual(c, { open: 1, close: 0, reconn: 0, errors: [] })
            })
        }

        tt('重連中: 緩衝而未送出之呼叫亦以W_COMOR_CLOSED失敗, 不再重連', async function() {
            let { srv, url } = await serve()
            let { pm, c } = client(url, { ioSettings: RECONN })
            let wo = await pm
            await srv.close()
            await waitUntil(() => c.errors.length > 0, 'reconnecting')
            let buffered = settle(wo.f(1))
            await pm.close()
            assertCallErr(await buffered, 'W_COMOR_CLOSED', CLOSING)
            assertCallErr(await settle(wo.f(1)), 'W_COMOR_CLOSED', 'client is closed, can not call: f')
            let seen = { ...c, errors: c.errors.length }

            //同埠重啟後, 以另一使用者端之連線作屏障, 已關閉者不再連入
            let ns = []
            await serve({ port: srv.port, onClientChange: (clients) => ns.push(clients.length) })
            await client(url).pm
            await settle(new Promise(() => {}), 200) //已逾數次重連間隔(30毫秒)
            assert.deepEqual(ns, [1])
            assert.deepEqual({ ...c, errors: c.errors.length }, seen)
        })

        tt('永久斷線後關閉者, 其後之呼叫為W_COMOR_CLOSED', async function() {
            let { srv, url } = await serve()
            let { pm, c } = client(url)
            let wo = await pm
            await srv.close()
            await waitUntil(() => c.close === 1, 'disconnected')
            assertCallErr(await settle(wo.f(1)), 'W_COMOR_DISCONNECTED', 'client is disconnected, can not call: f')
            await pm.close()
            assertCallErr(await settle(wo.f(1)), 'W_COMOR_CLOSED', 'client is closed, can not call: f')
        })

        tt('從未連上: 停止重連而不再通知, Promise不落定', async function() {
            let busy = await occupyPort()
            await busy.close()
            let { pm, c } = client(`http://${HOST}:${busy.port}`, { ioSettings: RECONN })
            await waitUntil(() => c.errors.length > 0, 'failed to connect')
            await pm.close()
            let n = c.errors.length
            assert.equal((await settle(pm, 200)).state, 'pending') //已逾數次重連間隔(30毫秒)
            assert.deepEqual({ ...c, errors: c.errors.length }, { open: 0, close: 0, reconn: 0, errors: n })
        })

        tt('建立後立即關閉者, 不連入伺服器', async function() {
            let ns = []
            let { url } = await serve({ onClientChange: (clients) => ns.push(clients.length) })
            let { pm, c } = client(url, { ioSettings: RECONN })
            await pm.close()
            await client(url).pm
            assert.equal((await settle(pm, 50)).state, 'pending')
            assert.deepEqual(ns, [1])
            assert.deepEqual(c, { open: 0, close: 0, reconn: 0, errors: [] })
        })

        tt('選項無效或無法建立連線物件而已reject者, close直接完成, 重複呼叫為同一個Promise', async function() {
            let check = async function(opt) {
                let { pm } = client('http://127.0.0.1:1', opt)
                let p = pm.close()
                assert.equal((await settle(pm)).state, 'rejected', JSON.stringify(opt))
                assert.equal(await p, undefined)
                assert.equal(pm.close(), p)
            }
            await noNet(async function(spy) {
                for (let opt of [{ token: '' }, { url: 5 }, { ioSettings: 'x' }]) {
                    await check(opt)
                }
                assert.equal(spy.sockets.size, 0)
            })
            await check({ ioSettings: { parser: {} } }) //由socket.io-client於建立連線物件時拋錯, 早於任何連線, 故不可換掉Manager.open
        })

        tt('forceNew為false而與直接使用socket.io-client連往同主機之其他命名空間者共用同一條連線時, 只關閉自己: 另一者之訊息、事件與重連照常', async function() {
            let spy = spyClientInternals()
            defer(spy.restore)
            let fx = await fixture((socket, req, f) => f.reply(socket, req, { sys: 'sys', funcs: [] }))
            fx.io.of('/b').on('connect', (socket) => {
                socket.on('message', (msg) => socket.send(msg))
            })
            let { pm, c } = client(fx.url, { ioSettings: { ...RECONN, forceNew: false } })
            let sa = Array.from(spy.sockets)[0]
            let sb = ioClient(`${fx.url}/b`, RECONN)
            defer(() => sb.close())
            let ev = []
            sb.on('connect', () => ev.push('connect'))
            sb.on('disconnect', () => ev.push('disconnect'))
            sb.on('connect_error', () => ev.push('connect_error'))
            sb.io.on('reconnect', () => ev.push('reconnect'))
            let echo = (v) => new Promise((resolve) => {
                sb.once('message', resolve)
                sb.send(v)
            })
            await pm
            await waitUntil(() => ev.length === 1, 'the other client connected')
            assert.equal(sa.io, sb.io)
            await pm.close()
            assert.equal(sb.io.engine.readyState, 'open')
            assert.equal(await echo('v1'), 'v1')
            sb.io.engine.close()
            await waitUntil(() => ev.length === 4, 'the other client reconnected')
            assert.equal(await echo('v2'), 'v2')
            assert.deepEqual([...ev].sort(), ['connect', 'connect', 'disconnect', 'reconnect'])
            assert.deepEqual(c, { open: 1, close: 0, reconn: 0, errors: [] })
        })

        tt('底層連線遲未關閉者, 至多等1秒即完成', async function() {
            let spy = spyClientInternals()
            defer(spy.restore)
            let { url } = await serve()
            let { pm } = client(url)
            await pm
            let engine = Array.from(spy.sockets)[0].io.engine
            let proto = Object.getPrototypeOf(engine)
            engine.close = function() {
                this.readyState = 'closing'
                return this
            }
            defer(() => { //不論成敗皆真的關閉底層連線
                engine.readyState = 'open'
                proto.close.call(engine)
            })
            let real = global.setTimeout
            let ms = []
            global.setTimeout = function(f, t, ...args) {
                ms.push(t)
                return real(f, t, ...args)
            }
            let p = null
            try {
                p = pm.close()
            }
            finally {
                global.setTimeout = real
            }
            assert.equal((await settle(p, 100)).state, 'pending')
            assert.deepEqual(ms.filter((t) => t === 1000), [1000])
            assert.equal((await settle(p)).state, 'resolved')
        })

        tt('底層連線關閉後即完成, 不等滿1秒之時限', async function() {
            let { url } = await serve()
            let { pm } = client(url)
            await pm
            let real = global.setTimeout
            let n = 0
            global.setTimeout = function(f, t, ...args) {
                if (t !== 1000) {
                    return real(f, t, ...args)
                }
                n++
                return real(f, 600000, ...args).unref() //時限延後, 只剩底層連線之close事件可使其完成
            }
            let p = null
            try {
                p = pm.close()
            }
            finally {
                global.setTimeout = real
            }
            assert.equal(n, 1)
            assert.equal((await settle(p)).state, 'resolved')
        })

        tt('兩端關閉後, 所在之行程可自行結束', async function() {
            assert.deepEqual(await runClosed(), { msgs: ['closed'], code: 0, signal: null })
        })

        tt('對照: 原生socket.io使用者端於伺服器端關閉後亦可自動重連', async function() {
            let { srv, url } = await serve()
            let sock = ioClient(url, { ...RECONN, transports: ['websocket'] })
            defer(() => sock.close())
            let n = 0
            let wn = mockWarn()
            defer(wn.restore)
            sock.on('connect', () => n++)
            await waitUntil(() => n === 1, 'connected')
            await srv.close()
            await waitUntil(() => !sock.connected, 'disconnected')
            assert.equal(sock.active, true)
            await serve({ port: srv.port })
            await waitUntil(() => n === 2, 'reconnected')
        })

    })

})
