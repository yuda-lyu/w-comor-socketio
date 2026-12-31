//關閉途中之重入、關閉前後之通知、交握途中之關閉、關閉後不留下監聽與待送之訊息: 以真實socket.io連線, 只連127.0.0.1
//規則帳本: sgud/rule/rulebook.md
import assert from 'assert/strict'
import { mock } from 'node:test'
import Hapi from '@hapi/hapi'
import { io as ioClient } from 'socket.io-client'
import WComorSocketioServer from '../src/WComorSocketioServer.mjs'
import { HOST, waitUntil, settle, rejectOf, stopHapi, spyClientInternals } from './tools/comorSocketioTools.mjs'
import { tt, defer, lib, fixture, client, raw, assertCallErr, RECONN } from './tools/caseHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


useNetGuard()


//EVENTS, 本服務於關閉時移除自己所掛者之listener事件
let EVENTS = ['upgrade', 'close', 'listening']


//counts, listener上各事件之監聽數
function counts(s) {
    return EVENTS.map((name) => s.listener.listenerCount(name))
}


//start, 依mode起服務: 自建, 或掛入使用方自己之hapi伺服器(已啟動); 回傳{ server, srv, url, stops, args, done }, 後三者為該hapi伺服器被停止之次數、各次之引數與已停止完成之次數
async function start(mode, opt) {
    let r = { server: null, srv: null, url: '', stops: 0, args: [], done: 0 }
    let watch = function(server) {
        let stop = server.stop
        server.stop = function(...args) {
            r.stops++
            r.args.push(args)
            return stop.apply(server, args).then((v) => {
                r.done++
                return v
            })
        }
        return server
    }
    if (mode === '自建') {
        let l = await lib(opt)
        r.server = watch(l.server)
        r.srv = l
        r.url = l.url
        return r
    }
    r.server = Hapi.server({ port: 0, host: HOST })
    defer(() => stopHapi(r.server))
    r.srv = await new WComorSocketioServer({ authenticate: () => true, funLog: () => {}, ...opt, serverHapi: r.server })
    r.url = r.server.info.uri
    watch(r.server)
    return r
}


describe('api-close-reentry', function() {


    describe('伺服器端: 於onClientChange內呼叫close', function() {

        for (let mode of ['自建', '外部']) {
            tt(`${mode}: 關閉途中之各次通知皆再呼叫close者, 各次皆得同一個Promise而完成, 自建之伺服器恰停止一次, 最後一次通知為空陣列`, async function() {
                let ns = []
                let inner = []
                let on = false
                let r = await start(mode, {
                    onClientChange: (clients) => {
                        ns.push(clients.length)
                        if (on) {
                            inner.push(r.srv.close())
                        }
                    },
                })
                await raw(r)
                await raw(r)
                await waitUntil(() => ns.length === 2, 'connected')
                on = true
                let p = r.srv.close()
                assert.deepEqual(ns, [1, 2, 1, 0])
                assert.deepEqual(inner.map((v) => v === p), [true, true])
                assert.equal(await p, undefined)
                assert.equal(r.srv.close(), p)
                assert.equal(r.stops, mode === '自建' ? 1 : 0)
            })

            for (let t of ['websocket', 'polling']) {
                tt(`${mode}、${t}: 於連線之通知內關閉者, 最後一次通知為空陣列, 該連線中斷而其請求(取得名單)不處理`, async function() {
                    let ns = []
                    let asked = 0
                    let p = null
                    let r = await start(mode, {
                        filterFuncs: (token, funcs) => {
                            asked++
                            return funcs
                        },
                        onClientChange: (clients) => {
                            ns.push(clients.length)
                            p = r.srv.close()
                        },
                    })
                    let { pm, c } = client(r.url, { ioSettings: { reconnection: false, transports: [t] } })
                    let end = settle(pm)
                    await waitUntil(() => p !== null, 'notified')
                    assert.deepEqual(ns, [1, 0])
                    assert.equal(await p, undefined)
                    assert.equal(r.srv.close(), p)
                    await waitUntil(() => c.close + c.errors.length > 0, 'disconnected')
                    assert.equal((await end).e?.code, 'W_COMOR_DISCONNECTED') //不自動重連者連線已永久終止, 建構之Promise失敗(R27)
                    await settle(new Promise(() => {}), 50)
                    assert.deepEqual([ns, asked], [[1, 0], 0])
                })
            }
        }

    })


    describe('伺服器端: 自建之伺服器之停止', function() {

        tt('以1秒之時限停止, 待其停止後才完成', async function() {
            let r = await start('自建', {})
            await r.srv.close()
            assert.deepEqual([r.args, r.done], [[[{ timeout: 1000 }]], 1])
        })

    })


    describe('伺服器端: 交握途中關閉', function() {

        for (let mode of ['自建', '外部']) {
            for (let [t, event] of [['polling', 'request'], ['websocket', 'upgrade']]) {
                tt(`${mode}、${t}: 交握通過初檢後、連線建立前關閉者, 該連線隨即中斷, 不通知onClientChange、不驗證、函數不執行`, async function() {
                    let ns = []
                    let n = 0
                    let p = null
                    let r = await start(mode, {
                        funcs: { f: () => ++n },
                        authenticate: () => {
                            n++
                            return true
                        },
                        onClientChange: (clients) => ns.push(clients.length),
                    })
                    let before = 0
                    r.server.listener.prependOnceListener(event, () => {
                        before++
                        queueMicrotask(() => {
                            p = r.srv.close()
                        })
                    })
                    let { pm, c } = client(r.url, { ioSettings: { reconnection: false, transports: [t] } })
                    let end = settle(pm)
                    await waitUntil(() => c.close + c.errors.length > 0, 'disconnected')
                    assert.equal((await end).e?.code, 'W_COMOR_DISCONNECTED') //不自動重連者連線已永久終止, 建構之Promise失敗(R27)
                    await settle(new Promise(() => {}), 300)
                    assert.equal(before, 1)
                    assert.equal(await p, undefined)
                    assert.deepEqual([ns, n, c.open], [[], 0, 0])
                })
            }
        }

    })


    describe('伺服器端: 交握途中關閉而對端不再來取', function() {

        tt('長輪詢: 該連線於建立當下即已移除, 對端其後以同一識別碼來取者得不明之識別碼', async function() {
            let r = await start('外部', {})
            r.server.listener.prependOnceListener('request', () => {
                queueMicrotask(() => {
                    r.srv.close()
                })
            })
            let url = `${r.url}/socket.io/?EIO=4&transport=polling`
            let first = await fetch(url)
            assert.equal(first.status, 200)
            let { sid } = JSON.parse((await first.text()).slice(1))
            let next = await fetch(`${url}&sid=${sid}`)
            assert.deepEqual([next.status, (await next.json()).code], [400, 1])
        })

    })


    describe('伺服器端: 外部hapi伺服器之監聽', function() {

        tt('反覆建立與關閉, 各事件之監聽數於關閉後皆回到原數, 使用方自己之監聽與並存之另一服務者皆不移除', async function() {
            let s = Hapi.server({ port: 0, host: HOST })
            defer(() => stopHapi(s))
            let mine = EVENTS.map(() => () => {})
            EVENTS.forEach((name, i) => s.listener.on(name, mine[i]))
            let other = await new WComorSocketioServer({ serverHapi: s, pathPolling: '/b', authenticate: () => true, funcs: { f: (v) => v } })
            let base = counts(s)
            for (let i = 0; i < 3; i++) {
                let srv = await new WComorSocketioServer({ serverHapi: s, authenticate: () => true, funcs: { f: (v) => v } })
                assert.deepEqual(counts(s), base.map((n) => n + 1))
                await srv.close()
                assert.deepEqual(counts(s), base)
            }
            let wo = await client(s.info.uri, { ioSettings: { reconnection: false, path: '/b' } }).pm
            assert.equal(await wo.f('v'), 'v')
            await other.close()
            assert.deepEqual(counts(s), base.map((n) => n - 1))
            assert.deepEqual(EVENTS.map((name, i) => s.listener.listeners(name).includes(mine[i])), [true, true, true])
        })

        tt('啟動失敗而卸下者亦同', async function() {
            let s = Hapi.server({ port: 0, host: HOST })
            defer(() => stopHapi(s))
            let base = counts(s)
            let raised = new Error('start')
            let orig = s.start
            s.start = async () => {
                throw raised
            }
            assert.equal(await rejectOf(() => new WComorSocketioServer({ serverHapi: s, authenticate: () => true })), raised)
            s.start = orig
            assert.deepEqual(counts(s), base)
        })

    })


    describe('使用者端', function() {

        tt('與他人共用底層連線時, 於其先收到之reconnect內關閉者: 其後不再觸發任何回呼', async function() {
            let fx = await fixture((socket, req, f) => f.reply(socket, req, { sys: 'sys', funcs: [] }))
            fx.io.of('/b')
            let ioSettings = { ...RECONN, transports: ['websocket'] }
            let other = ioClient(`${fx.url}/b`, ioSettings)
            defer(() => other.close())
            let first = new Promise((resolve) => other.once('connect', resolve))
            let seen = null
            let p = null
            other.io.once('reconnect', () => { //先於本套件之監聽掛上, 故先收到
                p = r.pm.close()
                seen = { ...r.c, errors: [...r.c.errors] }
            })
            let r = client(fx.url, { ioSettings: { ...ioSettings, forceNew: false } })
            await Promise.all([first, r.pm])
            let again = new Promise((resolve) => other.once('connect', resolve))
            fx.sockets[0].conn.close(true)
            await again
            await p
            await settle(new Promise(() => {}), 100)
            assert.equal(seen.reconn, 0)
            assert.deepEqual(r.c, seen)
        })

        tt('關閉途中重入者得同一個Promise而完成, 底層連線恰中斷一次', async function() {
            let spy = spyClientInternals()
            defer(spy.restore)
            let fx = await fixture((socket, req, f) => f.reply(socket, req, { sys: 'sys', funcs: [] }))
            let { pm, c } = client(fx.url)
            await pm
            let sock = Array.from(spy.sockets)[0]
            let n = 0
            let orig = sock.disconnect
            sock.disconnect = function() {
                n++
                return orig.call(this)
            }
            let inner = []
            sock.io.on('close', () => inner.push(pm.close())) //由socket.io-client於中斷底層連線之當下發出
            let p = pm.close()
            assert.deepEqual(inner.map((v) => v === p), [true])
            assert.equal(await p, undefined)
            assert.equal(n, 1)
            assert.deepEqual(c, { open: 1, close: 0, reconn: 0, errors: [] })
        })

        tt('重連中關閉者, 尚未送出之訊息不留在socket.io之緩衝區', async function() {
            let spy = spyClientInternals()
            defer(spy.restore)
            let l = await lib({ funcs: { f: () => 1 } })
            let { pm, c } = client(l.url, { ioSettings: RECONN })
            let wo = await pm
            let sock = Array.from(spy.sockets)[0]
            await l.close()
            await waitUntil(() => c.close === 1, 'disconnected')
            let s = settle(wo.f({ payload: 'buffered' }))
            assert.equal(sock.sendBuffer.length, 1)
            await pm.close()
            assertCallErr(await s, 'W_COMOR_CLOSED', 'client is closed before getting the reply')
            assert.equal(sock.sendBuffer.length, 0)
        })

        tt('底層連線遲未關閉而逾時者, 不在該連線留下監聽', async function() {
            let spy = spyClientInternals()
            defer(spy.restore)
            let l = await lib({})
            let { pm } = client(l.url)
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
            let p = pm.close()
            let waiting = engine.listeners('close').length
            await p
            assert.equal(waiting, 1)
            assert.equal(engine.listeners('close').length, 0)
        })

        for (let [name, end] of [
            ['其關閉後隨即完成', (engine) => engine.emit('close', 'forced close')],
            ['遲未關閉者恰等1秒', () => mock.timers.tick(1)],
        ]) {
            tt(`底層連線正在關閉者, 等其關閉才完成: ${name}`, async function() {
                let spy = spyClientInternals()
                defer(spy.restore)
                let l = await lib({})
                let { pm } = client(l.url)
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

                //以假時鐘走到999毫秒仍未完成, 其後才由所指之事完成
                let done = false
                let turn = () => new Promise((resolve) => setImmediate(resolve))
                mock.timers.enable({ apis: ['setTimeout'] })
                defer(() => mock.timers.reset())
                let p = pm.close().then(() => {
                    done = true
                })
                await turn()
                mock.timers.tick(999)
                await turn()
                assert.equal(done, false)
                end(engine)
                await turn()
                assert.equal(done, true)
                await p
            })
        }

    })

})
