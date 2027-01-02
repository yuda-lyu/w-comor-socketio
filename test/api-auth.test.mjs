//連線時之驗證: 伺服器端於連線時執行opt.authenticate, 不通過者不建立連線; 使用者端每次連線帶當下之opt.token, 被拒絕者依重連設定自行再連
//規則帳本: sgud/rule/rulebook_server.md R35; rulebook_client.md R36
import assert from 'assert/strict'
import Hapi from '@hapi/hapi'
import SocketIOClient, { Manager } from 'socket.io-client'
import WComorSocketioServer from '../src/WComorSocketioServer.mjs'
import { HOST, TAG, mkSink, settle, stopHapi, wait, waitUntil } from './tools/comorSocketioTools.mjs'
import { tt, defer, lib, raw, client, fixture, assertCallErr, RECONN } from './tools/caseHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


useNetGuard()


let AUTH = 'can not authenticate token'


//spyTimers, 記錄經全域setTimeout所起而isMine(毫秒, 呼叫處)成立之計時器: all為各次之毫秒數, live為尚未到期亦未清除者; 本案結束時還原
function spyTimers(isMine) {
    let { setTimeout: set, clearTimeout: clear } = global
    let r = { all: [], live: new Set() }
    global.setTimeout = function(f, ms, ...args) {
        let id = set(function(...rest) {
            r.live.delete(id)
            f(...rest)
        }, ms, ...args)
        if (isMine(ms, new Error().stack)) {
            r.all.push(ms)
            r.live.add(id)
        }
        return id
    }
    global.clearTimeout = function(id) {
        r.live.delete(id)
        clear(id)
    }
    defer(function() {
        global.setTimeout = set
        global.clearTimeout = clear
    })
    return r
}


describe('api-auth', function() {


    describe('R35 伺服器端: 連線時驗證', function() {

        //列: [案名, 驗證函數, 是否通過, 診斷標籤(null為不留紀錄)]
        let NOT_BOL = 'authenticate (result is not a boolean)'
        let rows = [
            ['true', () => true, true, null],
            ['Promise之true', async () => true, true, null],
            ['false', () => false, false, null],
            ['1', () => 1, false, NOT_BOL],
            ['字串true', async () => 'true', false, NOT_BOL],
            ['undefined', () => undefined, false, NOT_BOL],
            ['{ err }', () => ({ err: 'MARK' }), false, NOT_BOL],
            ['拋錯', () => {
                throw new Error('MARK')
            }, false, 'authenticate'],
            ['拒絕', () => Promise.reject(new Error('MARK')), false, 'authenticate'],
            ['以code為TIMEOUT之錯誤拒絕', () => Promise.reject(Object.assign(new Error('MARK'), { code: 'TIMEOUT' })), false, 'authenticate'],
            ['永不完成', () => new Promise(() => {}), false, 'authenticate (timeout)'],
        ]
        for (let t of ['websocket', 'polling']) {
            for (let [name, authenticate, pass, label] of rows) {
                tt(`${t}, 結果為${name}: ${pass ? '連上' : '以固定訊息拒絕'}, 驗證恰一次, 紀錄${label === null ? 0 : 1}筆`, async function() {
                    let got = []
                    let changes = []
                    let sink = mkSink()
                    let l = await lib({
                        checkTimeoutMs: 60,
                        authenticate: (token) => {
                            got.push(token)
                            return authenticate()
                        },
                        onClientChange: (clients) => changes.push(clients.length),
                        funLog: sink.fn,
                    })
                    let s = await settle(raw(l, { transports: [t], auth: { token: 'tk-mark' } }))
                    assert.equal(s.state, pass ? 'resolved' : 'rejected')
                    if (!pass) {
                        assert.deepEqual([s.e.message, s.e.data], [AUTH, undefined])
                    }
                    assert.deepEqual([got, changes], [['tk-mark'], pass ? [1] : []])
                    assert.deepEqual(sink.msgs, label === null ? [] : [`[${TAG}] ${label} failed`])
                    assert.equal(/MARK|tk-mark/.test(JSON.stringify([sink.msgs, sink.infos])), false)
                })
            }
        }

        tt('被拒絕者其後於同一條底層連線送出之訊息不處理: 不再驗證、不過濾、不執行、不回覆、不列入連線清單, 該連線中斷', async function() {
            let n = { auth: 0, filter: 0, f: 0, change: 0 }
            let l = await lib({
                authenticate: (token) => {
                    n.auth++
                    return token === 'good'
                },
                filterFuncs: (token, names) => {
                    n.filter++
                    return names
                },
                funcs: { f: () => ++n.f },
                onClientChange: () => n.change++,
            })
            for (let t of ['websocket', 'polling']) {
                let m = new Manager(l.url, { reconnection: false, transports: [t] })
                let packets = []
                let closed = false
                await new Promise((resolve, reject) => m.once('open', resolve).once('error', reject).open())
                defer(() => m.engine.close())
                m.engine.on('message', (v) => packets.push(v))
                m.engine.on('close', () => {
                    closed = true
                })
                m.engine.write('0{"token":"bad"}')
                await waitUntil(() => packets.length === 1, 'refused')
                assert.equal(packets[0], `4{"message":"${AUTH}"}`)

                //內容帶可通過之token, 仍不處理
                m.engine.write(`2["message",${JSON.stringify(JSON.stringify({ token: 'good', _id: 'a', func: 'f', input: null }))}]`)
                await waitUntil(() => closed, 'closed')
                assert.equal(packets.length, 1)
            }
            assert.deepEqual(n, { auth: 2, filter: 0, f: 0, change: 0 })

            //對照: 通過者照常
            let r = await raw(l, { auth: { token: 'good' } })
            assert.equal((await r.rpc('f', null, 'good')).output, 1)
            assert.deepEqual(n, { auth: 4, filter: 1, f: 1, change: 1 })
        })

        tt('交給opt.authenticate者為連線時所帶之token, 沒有帶者為空字串; 不是字串者原樣', async function() {
            let got = []
            let l = await lib({ authenticate: (token) => got.push(token) > 0 })
            for (let auth of [undefined, {}, { token: null }, { token: 5 }, { token: { a: 1 } }, { token: 'x', user: 'y' }]) {
                await raw(l, { auth })
            }
            assert.deepEqual(got, ['', '', null, 5, { a: 1 }, 'x'])
        })

        tt('未給opt.authenticate者不帶token亦可連上', async function() {
            let l = await lib({ authenticate: undefined, funcs: { f: () => 1 } })
            let r = await raw(l, { auth: undefined })
            assert.equal((await r.rpc('f', null)).output, 1)
        })

        tt('連上後每則請求仍各驗證一次, 不通過者連線不中斷', async function() {
            let got = []
            let pass = true
            let l = await lib({
                authenticate: (token) => {
                    got.push(token)
                    return pass
                },
                funcs: { f: () => 1 },
            })
            let { pm, c } = client(l.url, { token: 'tk' })
            let wo = await pm
            assert.deepEqual(got, ['tk', 'tk']) //連線、取名單
            pass = false
            assertCallErr(await settle(wo.f(null)), 'W_COMOR_REMOTE_ERROR', AUTH)
            pass = true
            assert.equal(await wo.f(null), 1)
            assert.deepEqual([got.length, c.close, c.errors], [4, 0, []])
        })

        tt('底層連線至加入連線之時限長於opt.checkTimeoutMs, 不短於45秒', async function() {
            for (let [checkTimeoutMs, want] of [[undefined, 45000], [40000, 45000], [60000, 65000], [2147483647, 2147483647]]) {
                let l = await lib({ authenticate: undefined, checkTimeoutMs })

                //只計socket.io伺服器端於底層連線建立時所起者, 心跳之計時器亦為45000毫秒
                let timers = spyTimers((ms, at) => /socket\.io[\\/]dist[\\/]client\.js/.test(at))
                await raw(l)
                assert.deepEqual(timers.all, [want], String(checkTimeoutMs))
            }
        })

    })


    describe('R36 使用者端: 每次連線帶當下之token, 被拒絕者自行再連', function() {

        tt('先錯後對: 每次被拒絕依序恰通知error與close各一次, 再連之前通知reconn一次, Promise不落定; 改opt.token後自動連上, 其後之呼叫亦帶新token', async function() {
            let got = []
            let l = await lib({
                authenticate: (token) => {
                    got.push(token)
                    return token === 'new'
                },
                funcs: { f: (v) => v },
            })
            let evs = []
            let errs = []
            let opt = {
                token: 'old',
                ioSettings: RECONN,
                open: () => evs.push('open'),
                close: () => evs.push('close'),
                reconn: () => evs.push('reconn'),
                error: (err) => {
                    evs.push('error')
                    errs.push(err)
                },
            }

            //以原物件建立, 其後改其token
            opt.url = l.url
            let { default: WComorSocketioClient } = await import('../src/WComorSocketioClient.mjs')
            let pm = new WComorSocketioClient(opt)
            defer(() => pm.close())
            await waitUntil(() => errs.length === 3, 'refused 3 times')
            assert.equal((await settle(pm, 1)).state, 'pending')
            opt.token = 'new'
            let wo = await pm
            assert.equal(await wo.f('x'), 'x')

            let n = errs.length
            assert.deepEqual(evs, [...Array(n).fill(['error', 'close', 'reconn']).flat(), 'open'])
            assert.deepEqual(errs.map((e) => [e instanceof Error, e.message]), Array(n).fill([true, AUTH]))
            assert.deepEqual(got, [...Array(n).fill('old'), 'new', 'new', 'new']) //連線、取名單、f
        })

        tt('重新連線時opt.token無效者沿用前一個, 未給者為預設', async function() {
            let got = []
            let fx = await fixture((socket, req, f) => {
                got.push(`${socket.handshake.auth.token} ${req.token}`)
                f.reply(socket, req, { sys: 'sys', funcs: [] })
            })
            let opt = { url: fx.url, token: 'a', ioSettings: RECONN }
            let { default: WComorSocketioClient } = await import('../src/WComorSocketioClient.mjs')
            let pm = new WComorSocketioClient(opt)
            defer(() => pm.close())
            await pm
            for (let [token, want] of [[5, 'a a'], ['', 'a a'], ['b', 'b b'], ['\ud800', 'b b'], [undefined, '* *']]) {
                opt.token = token
                let n = got.length
                fx.sockets.at(-1).conn.close(true)
                await waitUntil(() => got.length === n + 1, 'reconnected')
                assert.equal(got[n], want)
            }
        })

        tt('ioSettings.auth所給之其餘之鍵照送(物件或函數), 其內之token不採用', async function() {
            for (let auth of [{ token: 'x', a: 1 }, (cb) => cb({ token: 'x', a: 1 })]) {
                let fx = await fixture((socket, req, f) => f.reply(socket, req, { sys: 'sys', funcs: [] }))
                await client(fx.url, { token: 'tk', ioSettings: { reconnection: false, auth } }).pm
                assert.deepEqual(fx.sockets[0].handshake.auth, { token: 'tk', a: 1 })
            }
        })

        tt('伺服器端驗證逾時者亦自行再連, 其後通過者連上', async function() {
            let n = 0
            let l = await lib({ checkTimeoutMs: 50, authenticate: () => ++n <= 2 ? new Promise(() => {}) : true, funcs: { f: () => 1 } })
            let { pm, c } = client(l.url, { ioSettings: RECONN })
            assert.equal(await (await pm).f(null), 1)
            assert.deepEqual([c.errors.map((e) => e.message), c.open, c.close, c.reconn], [[AUTH, AUTH], 1, 2, 2])
        })

        tt('伺服器端重啟後只收新token: 以舊token被拒絕而續連, 改opt.token後連上; 其間發出之呼叫帶發出當時之token', async function() {
            let hapi = Hapi.server({ port: 0, host: HOST })
            await hapi.start()
            defer(() => stopHapi(hapi))
            let begin = (good) => new WComorSocketioServer({ serverHapi: hapi, authenticate: (token) => token === good, funcs: { f: () => good }, funLog: () => {} })
            let srv = await begin('t1')
            let errs = []
            let opens = 0
            let opt = { url: `http://${HOST}:${hapi.info.port}`, token: 't1', ioSettings: RECONN, open: () => opens++, error: (err) => errs.push(err.message) }
            let { default: WComorSocketioClient } = await import('../src/WComorSocketioClient.mjs')
            let pm = new WComorSocketioClient(opt)
            defer(() => pm.close())
            let wo = await pm
            assert.equal(await wo.f(null), 't1')

            await srv.close()
            srv = await begin('t2')
            defer(srv.close)
            await waitUntil(() => errs.filter((v) => v === AUTH).length >= 2, 'refused twice')
            let held = settle(wo.f(null))
            opt.token = 't2'
            await waitUntil(() => opens === 2, 'connected again')
            assertCallErr(await held, 'W_COMOR_REMOTE_ERROR', AUTH)
            assert.equal(await wo.f(null), 't2')
        })

        tt('間隔依ioSettings: 自reconnectionDelay起每次加倍而不逾reconnectionDelayMax, 依randomizationFactor增減; 連上後自起始值重算', async function() {
            let pass = false
            let fx = await fixture((socket, req, f) => f.reply(socket, req, { sys: 'sys', funcs: [] }))
            fx.io.use((socket, next) => next(pass ? undefined : new Error('refused')))
            let { random } = Math
            defer(() => {
                Math.random = random
            })
            let mine = [11.5, 23, 34.5, 46, 69, 100.5]
            let timers = spyTimers((ms) => mine.includes(ms))
            let begin = async function(ioSettings, want) {
                timers.all.length = 0
                pass = false
                let { pm } = client(fx.url, { ioSettings: { reconnectionDelay: 23, reconnectionDelayMax: 100.5, ...ioSettings } })
                await waitUntil(() => timers.all.length >= want.length, 'retried')
                pass = true
                await pm
                assert.deepEqual(timers.all.slice(0, want.length), want)
                return pm
            }
            await begin({ randomizationFactor: 0 }, [23, 46, 92, 100.5].filter((ms) => mine.includes(ms)))
            Math.random = () => 0
            await begin({ randomizationFactor: 0.5 }, [11.5, 23, 46])
            Math.random = () => 1
            await begin({ randomizationFactor: 0.5 }, [34.5, 69, 100.5, 100.5])
            Math.random = random

            //連上後再被拒絕者, 自起始值重算
            let { pm } = client(fx.url, { ioSettings: { ...RECONN, reconnectionDelay: 23, reconnectionDelayMax: 100.5 } })
            await pm
            timers.all.length = 0
            pass = false
            fx.sockets.at(-1).conn.close(true)
            await waitUntil(() => timers.all.length >= 3, 'retried')
            assert.deepEqual(timers.all.slice(0, 3), [23, 23, 46]) //首個為socket.io-client於斷線後之自動重連
        })

        //列: [案名, 於何時關閉]
        for (let [name, when] of [
            ['opt.error內', 'error'],
            ['opt.close內', 'close'],
            ['opt.reconn內', 'reconn'],
            ['等候再連時', null],
        ]) {
            tt(`於${name}呼叫close(): 計時器為0, 不再連線, 其後沒有任何回呼, Promise不落定`, async function() {
                let asked = 0
                let l = await lib({ authenticate: () => ++asked < 0 })
                let timers = spyTimers((ms) => ms === 37)
                let evs = []
                let pmc = null
                let on = (k) => () => {
                    evs.push(k)
                    if (k === when) {
                        pmc = pm.close()
                    }
                }
                let { pm } = client(l.url, {
                    ioSettings: { reconnectionDelay: 37, reconnectionDelayMax: 37, randomizationFactor: 0 },
                    ...Object.fromEntries(['open', 'close', 'error', 'reconn'].map((k) => [k, on(k)])),
                })
                if (when === null) {
                    await waitUntil(() => evs.includes('close'), 'refused')
                    assert.equal(timers.live.size, 1)
                    pmc = pm.close()
                }
                await waitUntil(() => pmc !== null, 'closed')
                await pmc
                assert.equal(timers.live.size, 0)
                let all = [...evs]
                await wait(150)
                assert.deepEqual([asked, evs, timers.live.size], [1, all, 0])
                assert.deepEqual(all, { error: ['error'], close: ['error', 'close'], reconn: ['error', 'close', 'reconn'] }[when ?? 'close'])
                assert.equal((await settle(pm, 1)).state, 'pending')
            })
        }

        tt('與應用端共用一條連線者被拒絕: 應用端之連線不受影響, 其後通過者連上', async function() {
            let n = 0
            let fx = await fixture((socket, req, f) => f.reply(socket, req, { sys: 'sys', funcs: ['f'] }))
            fx.io.use((socket, next) => next(++n <= 2 ? new Error('refused') : undefined))
            fx.io.of('/app').on('connect', () => {})
            let ioSettings = { ...RECONN, transports: ['websocket'] }
            let { pm, c } = client(fx.url, { ioSettings: { ...ioSettings, forceNew: false } })
            let app = SocketIOClient(`${fx.url}/app`, ioSettings)
            defer(() => app.disconnect())
            let gone = 0
            app.on('disconnect', () => gone++)
            await waitUntil(() => app.connected, 'app is connected')
            assert.deepEqual(Object.keys(await pm), ['f'])
            assert.deepEqual([c.errors.length, c.reconn, gone, app.connected], [2, 2, 0, true])
        })

    })

})
