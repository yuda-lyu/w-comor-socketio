//伺服器端(WComorSocketioServer)之驗證與過濾之判定、診斷出口、回覆欄位、訊息之解析、函數物件、大小上限、二進位訊息、路由與不含路徑之請求: 以真實socket.io連線, 只連127.0.0.1
//規則帳本: sgud/rule/rulebook.md
import assert from 'assert/strict'
import http from 'http'
import { setFlagsFromString } from 'v8'
import { runInNewContext } from 'vm'
import Hapi from '@hapi/hapi'
import { Socket as ServerSocket } from 'socket.io'
import { Manager } from 'socket.io-client'
import WComorSocketioServer from '../src/WComorSocketioServer.mjs'
import { HOST, TAG, NOAUTH_MSG, wait, waitUntil, spyHapiServer, occupyPort, mkSink, mockWarn, fakeHapiServer, fakeExternalHapi, stopHapi, assertFail, rejectOf, settle } from './tools/comorSocketioTools.mjs'
import { tt, defer, lib, raw, client, captureConsole, assertCallErr, handshake, RECONN } from './tools/caseHelper.mjs'
import { askNoPath } from './tools/noPathHelper.mjs'
import { useNetGuard, takeBlocked } from './tools/netGuard.mjs'
import * as nsFuncs from './tools/nsFuncs.mjs'


useNetGuard()


let AUTH = 'can not authenticate token'
let FIND = 'can not find function'
let FILTER = 'can not filter functions'
let SER = 'can not serialize output'
let MARK = 'MARK-inner-text' //放於使用方錯誤之訊息, 不得出現於回覆與診斷之第1、2引數


//genRevoked, 已撤銷之Proxy, 任何讀取皆拋錯
function genRevoked() {
    let r = Proxy.revocable({}, {})
    r.revoke()
    return r.proxy
}


//genBadGetter, 讀取該鍵即拋錯之物件
function genBadGetter(key, msg = 'getter') {
    return Object.defineProperty({}, key, {
        enumerable: true,
        configurable: true,
        get: function() {
            throw new Error(msg)
        },
    })
}


describe('api-server-guard', function() {


    describe('authenticate: 恰為true才通過, 且有時限', function() {

        let THROWN = 'authenticate failed'
        let NOT_BOL = 'authenticate (result is not a boolean) failed'

        //列: [案名, 取得結果之函數, 是否通過, 診斷標籤(null為不留紀錄)]
        let rows = [
            ['true', () => true, true, null],
            ['false', () => false, false, null],
            ['undefined', () => undefined, false, NOT_BOL],
            ['null', () => null, false, NOT_BOL],
            ['0', () => 0, false, NOT_BOL],
            ['空字串', () => '', false, NOT_BOL],
            ['1', () => 1, false, NOT_BOL],
            ['字串true', () => 'true', false, NOT_BOL],
            ['字串false', () => 'false', false, NOT_BOL],
            ['空物件', () => ({}), false, NOT_BOL],
            ['{ err }', () => ({ err: MARK }), false, NOT_BOL],
            ['空陣列', () => [], false, NOT_BOL],
            ['Object(true)', () => Object(true), false, NOT_BOL],
            ['拋錯', () => {
                throw new Error(MARK)
            }, false, THROWN],
        ]
        for (let [name, get, pass, label] of rows) {
            for (let [how, authenticate] of [['直接回傳', () => get()], ['Promise', async () => get()]]) {
                tt(`${name}(${how}): ${pass ? '通過' : '不通過, 呼叫與getFuncs皆以固定訊息回覆而函數不執行'}`, async function() {
                    let called = 0
                    let sink = mkSink()
                    let l = await lib({ authenticate, funcs: { f: () => ++called }, funLog: sink.fn })
                    let r = await raw(l)
                    let m = await r.rpc('f', null)
                    let g = await r.rpc('getFuncs', null)
                    if (pass) {
                        assert.deepEqual(m, { _id: 'id-1', output: 1 })
                        assert.deepEqual(g.output, { sys: 'sys', funcs: ['f'] })
                    }
                    else {
                        assertFail(m, AUTH)
                        assertFail(g, AUTH)
                        assert.equal(called, 0)
                    }
                    assert.deepEqual(sink.msgs, label === null ? [] : Array(2).fill(`[${TAG}] ${label}`))
                    if (label !== null) {
                        assert.deepEqual(sink.infos, Array(2).fill({ fn: TAG, reason: 'authenticate', errType: 'Error' }))
                        assert.deepEqual(sink.errs.map((v) => v.message), Array(2).fill(label === THROWN ? MARK : 'invalid authenticate result: must be true or false'))
                    }
                })
            }
        }

        tt('永不完成: 逾checkTimeoutMs後以固定訊息回覆, 標籤可與其他失敗區分', async function() {
            let called = 0
            let sink = mkSink()
            let l = await lib({ authenticate: () => new Promise(() => {}), checkTimeoutMs: 100, funcs: { f: () => ++called }, funLog: sink.fn })
            let r = await raw(l)
            assertFail(await r.rpc('f', null), AUTH)
            assertFail(await r.rpc('getFuncs', null), AUTH)
            assert.equal(called, 0)
            assert.deepEqual(sink.msgs, Array(2).fill(`[${TAG}] authenticate (timeout) failed`))
            assert.deepEqual(sink.infos, Array(2).fill({ fn: TAG, reason: 'authenticate', errType: 'Error', errCode: 'TIMEOUT' }))
            assert.deepEqual(sink.errs.map((v) => v.message), ['timeout[100ms]', 'timeout[100ms]'])
        })

        tt('逾時後才resolve true或reject者, 其結果捨棄: 不執行函數、不再回覆、不成為未處理rejection', async function() {
            let ends = []
            let called = 0
            let l = await lib({
                authenticate: (token) => new Promise((resolve, reject) => ends.push(() => token === 'late' ? resolve(true) : reject(new Error(MARK)))),
                checkTimeoutMs: 50,
                funcs: { f: () => ++called },
            })
            let r = await raw(l)
            assertFail(await r.rpc('f', null, 'late'), AUTH)
            assertFail(await r.rpc('f', null, 'bad'), AUTH)
            ends.forEach((f) => f())
            await wait(50)
            assert.equal(called, 0)
            assert.equal(r.msgs.length, 2)
        })

        tt('時限內完成之非同步檢查照常通過', async function() {
            let l = await lib({ authenticate: () => wait(30).then(() => true), checkTimeoutMs: 20000, funcs: { f: () => 'ok' } })
            let r = await raw(l)
            assert.equal((await r.rpc('f', null)).output, 'ok')
        })

        //拒絕值之形狀不影響回覆與紀錄筆數; 使用方自己以code TIMEOUT拒絕者記為逾時(只影響標籤)
        let odd = [
            ['undefined', () => undefined, THROWN, { errType: 'undefined' }],
            ['已撤銷之Proxy', genRevoked, THROWN, { errType: 'Proxy' }],
            ['讀取code即拋錯者', () => genBadGetter('code'), THROWN, { errType: 'object' }],
            ['{ reason }為cancelled者', () => ({ reason: 'cancelled' }), THROWN, { errType: 'string' }],
            ['{ code }為TIMEOUT者', () => ({ code: 'TIMEOUT' }), 'authenticate (timeout) failed', { errType: 'object', errCode: 'TIMEOUT' }],
        ]
        for (let [name, get, label, brief] of odd) {
            tt(`拒絕值為${name}: 仍以固定訊息回覆, 恰一筆紀錄`, async function() {
                let sink = mkSink()
                let l = await lib({ authenticate: () => Promise.reject(get()), funcs: { f: () => 1 }, funLog: sink.fn })
                let r = await raw(l)
                assertFail(await r.rpc('f', null), AUTH)
                assert.deepEqual(sink.msgs, [`[${TAG}] ${label}`])
                assert.deepEqual(sink.infos, [{ fn: TAG, reason: 'authenticate', ...brief }])
            })
        }

        tt('checkTimeoutMs之有效值照用, 無效值取預設10000', async function() {
            let real = global.setTimeout
            let vals = [[1, 1], ['500', 500], [2147483647, 2147483647], [undefined, 10000], [null, 10000], [0, 10000], [-1, 10000], [1.5, 10000], [2147483648, 10000], ['x', 10000], [Infinity, 10000], [{}, 10000]]
            for (let [v, want] of vals) {
                let end = null
                let authenticate = () => new Promise((resolve) => {
                    end = resolve
                })
                let l = await lib({ authenticate, checkTimeoutMs: v, funcs: { f: () => 'ok' } })
                let r = await raw(l)
                let ms = []
                global.setTimeout = function(f, t, ...args) {
                    ms.push(t)
                    return real(f, t === 1 ? 60000 : t, ...args) //時限1毫秒者延後其計時, 只驗所用之值
                }
                try {
                    r.send({ token: '*', _id: 'a', func: 'f', input: null })
                    await waitUntil(() => end !== null, 'authenticate called')
                    assert.equal(ms.filter((t) => t === want).length, 1, `${String(v)}: ${ms.join(',')}`)
                }
                finally {
                    global.setTimeout = real
                    end?.(true)
                }
                assert.equal((await r.waitMsg((m) => m._id === 'a')).output, 'ok')
            }
        })

    })


    describe('filterFuncs: 失敗只回固定訊息, 且有時限', function() {

        let NOT_ARR = ['filterFuncs (result is not an array) failed', 'invalid filterFuncs result: must be an array']
        let text = `${MARK} table_a at 10.0.0.9`
        let genE = () => Object.assign(new Error(text), { code: 'E_MARK' })

        //列: [案名, filterFuncs, [診斷標籤, 第3引數之訊息, 摘要之代碼(未給者摘要無errCode鍵)]]
        let rows = [
            ['同步拋錯', () => {
                throw genE()
            }, ['filterFuncs failed', text]],
            ['reject', () => Promise.reject(genE()), ['filterFuncs failed', text]],
            ['永不完成', () => new Promise(() => {}), ['filterFuncs (timeout) failed', 'timeout[100ms]', 'TIMEOUT']],
            ['undefined', () => undefined, NOT_ARR],
            ['null', async () => null, NOT_ARR],
            ['字串', () => MARK, NOT_ARR],
            ['類陣列', async () => ({ 0: 'f', length: 1 }), NOT_ARR],
            ['數字', () => 5, NOT_ARR],
            ['讀取元素即拋錯之陣列', () => Object.defineProperty(['f'], 0, {
                get: function() {
                    throw genE()
                },
            }), ['filterFuncs failed', text]],
        ]
        for (let [name, filterFuncs, [label, msg, errCode]] of rows) {
            tt(`${name}: getFuncs、呼叫存在與不存在之函數皆以固定訊息回覆而函數不執行, 細節只留在伺服器端`, async function() {
                let called = 0
                let sink = mkSink()
                let l = await lib({ filterFuncs, checkTimeoutMs: 100, funcs: { f: () => ++called }, funLog: sink.fn })
                let r = await raw(l)
                for (let func of ['getFuncs', 'f', 'ghost']) {
                    assertFail(await r.rpc(func, null), FILTER, func)
                }
                assert.equal(/MARK|table_a|10\.0\.0\.9|"name"|"code"/.test(r.raws.join('')), false)
                assert.equal(called, 0)
                assert.deepEqual(sink.msgs, Array(3).fill(`[${TAG}] ${label}`))
                assert.deepEqual(sink.infos, Array(3).fill({ fn: TAG, reason: 'filterFuncs', errType: 'Error', ...(errCode === undefined ? {} : { errCode }) }))
                assert.deepEqual(sink.errs.map((v) => v.message), Array(3).fill(msg))
            })
        }

        tt('驗證不通過者不呼叫filterFuncs, 通過者才以其token呼叫; 直接回傳陣列者照用', async function() {
            let got = []
            let l = await lib({
                authenticate: (token) => token === 'ok',
                filterFuncs: (token, funcs) => {
                    got.push(token)
                    return funcs
                },
                funcs: { f: () => 1 },
            })
            let r = await raw(l)
            assertFail(await r.rpc('f', null, 'no'), AUTH)
            assert.deepEqual(got, [])
            assert.equal((await r.rpc('f', null, 'ok')).output, 1)
            assert.deepEqual(got, ['ok'])
        })

        tt('對照: 遠端函數自身拋錯者仍回其訊息', async function() {
            let l = await lib({ funcs: { f: () => Promise.reject(new Error('own text')) } })
            let r = await raw(l)
            assert.deepEqual(await r.rpc('f', null), { _id: 'id-1', output: { err: 'own text', name: 'Error' }, reject: true })
        })

    })


    describe('未設驗證之提示', function() {

        for (let [name, o] of [['未給', {}], ['為undefined', { authenticate: undefined }], ['為null', { authenticate: null }]]) {
            tt(`authenticate${name}: 以funLog輸出恰一次, debug有無皆同`, async function() {
                for (let debug of [undefined, true]) {
                    let sink = mkSink()
                    let fk = fakeHapiServer()
                    try {
                        await new WComorSocketioServer({ ...o, debug, funLog: sink.fn })
                    }
                    finally {
                        fk.restore()
                    }
                    assert.deepEqual(sink.msgs, [NOAUTH_MSG])
                    assert.deepEqual(sink.infos, [{ fn: TAG, reason: 'noAuthenticate' }])
                    assert.deepEqual(sink.errs, [undefined])
                }
            })
        }

        tt('早於建立伺服器與掛入外部伺服器; 未給funLog者走console.warn, 有logDetail亦同', async function() {
            for (let logDetail of [undefined, true]) {
                let wn = mockWarn()
                let orig = Hapi.server
                try {
                    Hapi.server = function() {
                        throw new Error(`warned ${wn.msgs.length}`)
                    }
                    assert.equal((await rejectOf(() => new WComorSocketioServer({ logDetail }))).message, 'warned 1')
                }
                finally {
                    Hapi.server = orig
                    wn.restore()
                }
                assert.deepEqual(wn.msgs, [NOAUTH_MSG])
                assert.deepEqual(wn.infos, [{ fn: TAG, reason: 'noAuthenticate' }])
            }
            let ext = fakeExternalHapi()
            let seen = []
            await new WComorSocketioServer({ serverHapi: ext, funLog: () => seen.push(ext.listener.listeners('upgrade').length) })
            assert.deepEqual(seen, [0])
            assert.equal(ext.listener.listeners('upgrade').length, 1)
        })

        tt('任一選項無效而reject者0次, 給了函數者0次; 埠被占用而啟動失敗者恰一次', async function() {
            let sink = mkSink()
            let bads = [{ port: 'x' }, { host: 5 }, { serverHapi: 'x' }, { authenticate: 5 }, { filterFuncs: 5 }, { funcs: genBadGetter('f') }]
            for (let o of bads) {
                let err = await rejectOf(() => new WComorSocketioServer(Object.assign({ funLog: sink.fn }, o)))
                assert.equal(err.message.startsWith(`invalid opt.${Object.keys(o)[0]}: must be `), true, err.message)
            }
            await lib({ funLog: sink.fn })
            assert.deepEqual(sink.msgs, [])
            let busy = await occupyPort()
            defer(busy.close)
            let err = await rejectOf(() => new WComorSocketioServer({ port: busy.port, host: HOST, funLog: sink.fn }))
            assert.equal(err.code, 'EADDRINUSE')
            assert.deepEqual(sink.msgs, [NOAUTH_MSG])
        })

        tt('funLog於此時拋錯或reject不影響啟動與服務', async function() {
            let funLogs = [() => {
                throw new Error('x')
            }, () => Promise.reject(new Error('y'))]
            for (let funLog of funLogs) {
                let l = await lib({ authenticate: undefined, funLog, funcs: { f: () => 1 } })
                let r = await raw(l)
                assert.equal((await r.rpc('f', null)).output, 1)
            }
        })

    })


    describe('診斷出口', function() {

        let RAW = `${MARK} mongodb://user:pa55word@db.local/x`
        let MASKED = `${MARK} mongodb://***@db.local/x`
        let genE = () => Object.assign(new Error(RAW), { code: 'ECONNRESET' })
        let boom = () => {
            throw genE()
        }

        //sabotage, 暫時替換一個函數, 使其在條件成立時拋錯
        function sabotage(obj, key, when) {
            let orig = obj[key]
            obj[key] = function(...args) {
                return when(args) ? boom() : orig.apply(this, args)
            }
            return () => {
                obj[key] = orig
            }
        }

        //列: [reason, 標籤之詞, 選項(isOn為true時失敗), 觸發前之替換(無則null)]
        let stations = [
            ['onClientChange', 'onClientChange', (isOn) => ({ onClientChange: () => isOn() && boom() }), null],
            ['authenticate', 'authenticate', (isOn) => ({ authenticate: () => isOn() ? boom() : true }), null],
            ['filterFuncs', 'filterFuncs', (isOn) => ({ filterFuncs: (token, funcs) => isOn() ? boom() : funcs }), null],
            ['send', 'send output', () => ({}), () => sabotage(ServerSocket.prototype, 'send', () => true)],
            ['execFunction', 'execFunction', () => ({}), () => sabotage(JSON, 'stringify', (args) => Object.hasOwn(Object(args[0]), 'output'))],
        ]

        //fire, 使該站點失敗一次, 等回報後恢復, 再確認同一伺服器之服務正常
        async function fire([, , getOpt, patch], opt, waitFor) {
            let on = true
            let l = await lib({ funcs: { f: () => 1 }, ...getOpt(() => on), ...opt })
            let r = await raw(l)
            let restore = patch === null ? () => {} : patch()
            try {
                r.send('{"token":"TK-mark","_id":"a","func":"f","input":"IN-mark"}')
                await waitFor()
            }
            finally {
                on = false
                restore()
            }
            assert.equal((await r.rpc('f', null)).output, 1)
        }

        for (let st of stations) {
            let [reason, what] = st
            let label = `[${TAG}] ${what} failed`
            let info = { fn: TAG, reason, errType: 'Error', errCode: 'ECONNRESET' }

            tt(`${reason}: 給funLog者以(標籤, 摘要, 遮憑證後之錯誤)交出, 主控台除啟動訊息外0行, logDetail不作用`, async function() {
                for (let logDetail of [undefined, true]) {
                    let sink = mkSink()
                    let con = captureConsole()
                    try {
                        await fire(st, { funLog: sink.fn, logDetail }, () => sink.waitFor(1))
                    }
                    finally {
                        con.restore()
                    }
                    assert.deepEqual([sink.msgs, sink.infos, sink.counts], [[label], [info], [3]])
                    assert.equal(sink.errs[0] instanceof Error, true)
                    assert.equal(sink.errs[0].message, MASKED)
                    assert.equal(con.lines.length, 1)
                    assert.equal(con.lines[0].startsWith('Server running at: http://127.0.0.1:'), true)
                }
            })

            tt(`${reason}: funLog非函數者走console.warn(標籤, 摘要), 只有logDetail恰為true時第2引數為遮憑證後之錯誤`, async function() {
                for (let logDetail of [undefined, 'true', 1, true]) {
                    let wn = mockWarn()
                    try {
                        await fire(st, { funLog: 'x', logDetail }, () => wn.waitFor(1))
                    }
                    finally {
                        wn.restore()
                    }
                    assert.deepEqual([wn.msgs, wn.counts], [[label], [2]])
                    if (logDetail === true) {
                        assert.equal(wn.infos[0].message, MASKED)
                    }
                    else {
                        assert.deepEqual(wn.infos, [info])
                    }
                }
            })

            tt(`${reason}: funLog拋錯或回傳被拒絕之Promise時, 不外溢而其後之呼叫正常`, async function() {
                for (let bad of [boom, () => Promise.reject(genE())]) {
                    let sink = mkSink()
                    await fire(st, {
                        funLog: (...args) => {
                            sink.fn(...args)
                            return bad()
                        },
                    }, () => sink.waitFor(1))
                    assert.deepEqual(sink.msgs, [label])
                }
            })
        }

    })


    describe('回覆欄位與訊息之解析', function() {

        tt('回覆只有_id、output與(失敗時)reject, 請求之其他欄位不出現於回覆原文', async function() {
            let l = await lib({
                authenticate: (token) => token !== 'no',
                funcs: { ok: () => 1, und: () => undefined, bad: () => Promise.reject(new Error('x')), big: () => 10n, fn: () => () => 1 },
            })
            let r = await raw(l)
            let calls = [
                ['ok', 1], ['und', null], ['getFuncs', { sys: 'sys', funcs: ['ok', 'und', 'bad', 'big', 'fn'] }],
                ['bad', { err: 'x', name: 'Error' }, true], ['big', { err: SER }, true], ['fn', { err: SER }, true], ['ghost-mark', { err: FIND }, true],
            ]
            for (let [func, output, reject] of calls) {
                r.send({ token: 'TK-mark', _id: func, func, input: 'IN-mark', clientId: 'CID-mark', extra: { a: 'EX-mark' }, reject: 'RJ-mark' })
                let m = await r.waitMsg((v) => v._id === func)
                assert.deepEqual(m, reject ? { _id: func, output, reject } : { _id: func, output })
            }
            assert.equal(/TK-mark|IN-mark|CID-mark|EX-mark|RJ-mark|clientId|token|input/.test(r.raws.join('')), false)
        })

        tt('請求未帶_id者, 回覆亦無_id', async function() {
            let l = await lib({ funcs: { ok: () => 1 } })
            let r = await raw(l)
            r.send({ token: '*', func: 'ok', input: null })
            await r.waitMsg(() => true)
            assert.deepEqual(r.raws, ['{"output":1}'])
        })

        //無法再序列化之值(可解析而JSON.stringify拋錯); 前提於案內斷言
        let DEEP = `{"toJSON":0,"d":${'['.repeat(5000)}${']'.repeat(5000)}}`
        let fields = [
            ['token', 1], ['clientId', 1], ['extra', 1], ['input', 1], ['func', null],
        ]
        for (let [key, output] of fields) {
            tt(`請求之${key}無法再序列化時, ${output === null ? '以找不到函數回覆' : '得函數之正常結果'}, 不影響回覆`, async function() {
                assert.throws(() => JSON.stringify(JSON.parse(DEEP)), RangeError)
                let l = await lib({ funcs: { f: () => 1 } })
                let r = await raw(l)
                let o = { token: '"u"', _id: '"a"', func: '"f"', input: 'null', [key]: DEEP }
                r.send(`{${Object.entries(o).map(([k, v]) => `"${k}":${v}`).join(',')}}`)
                let m = await r.waitMsg(() => true)
                assert.deepEqual(m, output === null ? { _id: 'a', output: { err: FIND }, reject: true } : { _id: 'a', output })
            })
        }

        tt('不是JSON物件之訊息不回覆、不驗證、不記錄, 其後之合法呼叫正常', async function() {
            let n = 0
            let sink = mkSink()
            let l = await lib({
                authenticate: () => {
                    n++
                    return true
                },
                funcs: { f: () => 1 },
                funLog: sink.fn,
            })
            let r = await raw(l)
            for (let v of ['abc', '{"token":"u","func":"f"', '', 5, { func: 'f' }, null]) {
                r.sock.send(v)
            }
            r.sock.send()
            assert.equal((await r.rpc('f', null)).output, 1)
            assert.equal(r.msgs.length, 1)
            assert.equal(n, 1)
            assert.deepEqual(sink.msgs, [])
        })

    })


    describe('opt.funcs須為一般物件', function() {

        class Api {
            constructor() {
                this.f = () => 1
            }
        }
        let none = [['類別實例', new Api()], ['Object.create(父物件)', Object.assign(Object.create({ g: () => 1 }), { f: () => 1 })], ['Map', new Map([['f', () => 1]])]]
        for (let [name, funcs] of none) {
            tt(`${name}視為未給, 其函數以找不到函數回覆`, async function() {
                let l = await lib({ funcs })
                let r = await raw(l)
                assert.deepEqual((await r.rpc('getFuncs', null)).output.funcs, [])
                assertFail(await r.rpc('f', null), FIND)
            })
        }

        tt('模組命名空間、原型為null者、帶Symbol.toStringTag者照用, 非函數之成員不列入', async function() {
            let bare = Object.assign(Object.create(null), { nsAdd: nsFuncs.nsAdd, x: 5 })
            let tagged = { nsAdd: nsFuncs.nsAdd, [Symbol.toStringTag]: 'T' }
            for (let funcs of [nsFuncs, bare, tagged]) {
                let l = await lib({ funcs })
                let r = await raw(l)
                assert.deepEqual((await r.rpc('getFuncs', null)).output.funcs, ['nsAdd'])
                assert.equal((await r.rpc('nsAdd', { p1: 1, p2: 2 })).output, 3)
            }
        })

        tt('讀取成員即拋錯者以固定訊息reject, 不含原生訊息、不建立伺服器', async function() {
            let spy = spyHapiServer(0)
            let err = null
            try {
                err = await rejectOf(() => new WComorSocketioServer({ funcs: genBadGetter('f', MARK) }))
            }
            finally {
                spy.restore()
            }
            assert.equal(err.message, 'invalid opt.funcs: must be a readable object')
            assert.equal(spy.calls.length, 0)
        })

        tt('建立後成員改為讀取即拋錯者, 該次呼叫以該錯誤reject, 其餘函數照常', async function() {
            let funcs = { f: () => 1, g: () => 2 }
            let l = await lib({ funcs })
            let r = await raw(l)
            Object.defineProperty(funcs, 'f', Object.getOwnPropertyDescriptor(genBadGetter('f', 'late getter'), 'f'))
            assert.deepEqual(await r.rpc('f', null), { _id: 'id-1', output: { err: 'late getter', name: 'Error' }, reject: true })
            assert.equal((await r.rpc('g', null)).output, 2)
        })

    })


    describe('onClientChange', function() {

        tt('傳入之clients為複本, 其改動不影響其後看到之連線數', async function() {
            let ns = []
            let l = await lib({
                onClientChange: (clients) => {
                    ns.push(clients.length)
                    clients.length = 0
                },
            })
            for (let i = 0; i < 3; i++) {
                await raw(l)
            }
            await waitUntil(() => ns.length === 3, 'three connections')
            assert.deepEqual(ns, [1, 2, 3])
        })

    })


    describe('單則訊息上限maxMessageBytes', function() {

        tt('有效值照用, 無效值取預設1000000', async function() {
            let vals = [[1, 1], ['4096', 4096], [2147483647, 2147483647], [undefined, 1000000], [null, 1000000], [0, 1000000], [-1, 1000000], [1.5, 1000000], ['x', 1000000], [2147483648, 1000000], [4294967297, 1000000]]
            for (let [v, want] of vals) {
                let l = await lib({ maxMessageBytes: v })
                assert.equal((await handshake(l.url)).data.maxPayload, want, String(v))
            }
        })

        tt('給2147483647與4294967297時, 兩種傳輸之一般訊息照常得到回覆', async function() {
            for (let maxMessageBytes of [2147483647, 4294967297]) {
                let l = await lib({ maxMessageBytes, funcs: { f: (v) => v.length } })
                for (let t of ['websocket', 'polling']) {
                    let r = await raw(l, { transports: [t] })
                    assert.equal((await r.rpc('f', 'a'.repeat(3000))).output, 3000, `${maxMessageBytes} ${t}`)
                }
            }
        })

        for (let t of ['websocket', 'polling']) {
            tt(`${t}: 上限內照常; 超過者不驗證不執行而該連線中斷, 同連線等待中之呼叫一併失敗, 自動重連後恢復, 他連線不受影響`, async function() {
                let n = 0
                let got = []
                let l = await lib({
                    maxMessageBytes: 2000,
                    authenticate: () => {
                        n++
                        return true
                    },
                    funcs: {
                        f: (v) => {
                            got.push(v.length)
                            return v.length
                        },
                        hold: () => new Promise(() => {}),
                    },
                })
                let other = await raw(l)
                let { pm, c } = client(l.url, { ioSettings: { ...RECONN, transports: [t] } })
                let wo = await pm
                assert.equal(await wo.f('a'.repeat(1500)), 1500)
                let held = settle(wo.hold(null))
                await waitUntil(() => n === 3, 'hold received') //取名單、f、hold
                let s = await settle(wo.f('a'.repeat(2500)))
                assertCallErr(s, 'W_COMOR_DISCONNECTED', 'connection is closed before getting the reply')
                assertCallErr(await held, 'W_COMOR_DISCONNECTED', 'connection is closed before getting the reply')
                await waitUntil(() => c.reconn === 1, 'reconnected')
                assert.equal(await wo.f('abc'), 3)
                assert.deepEqual(got, [1500, 3])
                assert.equal((await other.rpc('f', 'ab')).output, 2)
                assert.equal(other.sock.connected, true)
            })
        }

    })


    describe('只收文字訊息, 收到二進位者中斷該連線', function() {

        //列: [案名, 由原生使用者端送出]; 封包類型5與6為帶有二進位附件之事件與其確認, 其文字先於附件送出
        let REQ = JSON.stringify({ token: '*', _id: 'a', func: 'f', input: 1 })
        let forms = [
            ['二進位內容', (sock) => sock.send(Buffer.from(REQ))],
            ['物件內含二進位', (sock) => sock.send({ func: 'f', input: new Uint8Array(3) })],
            ['只有二進位', (sock) => sock.io.engine.write(Buffer.from(REQ))],
            ['宣告帶附件之事件而附件未到', (sock) => sock.io.engine.write('51-["message",{"_placeholder":true,"num":0}]')],
            ['宣告帶附件之確認而附件未到', (sock) => sock.io.engine.write('61-0[{"_placeholder":true,"num":0}]')],
            ['宣告帶附件而附件數為0', (sock) => sock.io.engine.write(`50-["message",${JSON.stringify(REQ)}]`)],
        ]
        let kinds = [['websocket', ['websocket']], ['polling', ['polling']], ['自動升級', ['polling', 'websocket']]]

        for (let [name, transports] of kinds) {
            tt(`${name}: 不驗證、不執行、不回覆, 他連線與其後之連線照常`, async function() {
                let n = 0
                let l = await lib({
                    authenticate: () => {
                        n++
                        return true
                    },
                    funcs: { f: (v) => v },
                })
                let other = await raw(l)
                for (let [form, send] of forms) {

                    //只送該則者, 驗其自身即使連線中斷(其後若再送文字, socket.io亦可能因此中斷); 其後再送文字者, 驗該文字亦不處理
                    for (let more of [false, true]) {
                        let r = await raw(l, { transports })
                        await waitUntil(() => r.sock.io.engine.transport.name === transports.at(-1), 'upgraded')
                        let gone = false
                        r.sock.on('disconnect', () => {
                            gone = true
                        })
                        send(r.sock)
                        if (more) {
                            r.send(REQ)
                        }
                        await waitUntil(() => gone, `disconnected: ${form}`)
                        assert.deepEqual([n, r.msgs], [0, []], form)
                    }

                }
                assert.equal((await other.rpc('f', 2)).output, 2)
                assert.equal(other.sock.connected, true)

                //本套件之使用者端只送文字, 內容不論
                let wo = await client(l.url, { ioSettings: { reconnection: false, transports } }).pm
                for (let v of ['51-["message"]', '6', '中文\u0000"\\', { a: [1, null] }, '']) {
                    assert.deepEqual(await wo.f(v), v)
                }
            })
        }

        for (let [name, transports] of kinds) {
            tt(`${name}: 只建立底層連線而未加入命名空間者, 送出附件之標頭即中斷; 同樣未加入而未送出者不中斷`, async function() {
                let l = await lib({})

                //open, 只開啟底層連線: 不建立命名空間, 故不送socket.io之CONNECT, 伺服器端沒有connect事件
                let open = async function() {
                    let m = new Manager(l.url, { reconnection: false, transports })
                    let r = { m, closed: false }
                    defer(() => m.engine.close())
                    m.on('close', () => {
                        r.closed = true
                    })
                    await new Promise((resolve) => m.once('open', resolve))
                    await waitUntil(() => m.engine.transport.name === transports.at(-1), 'upgraded')
                    return r
                }

                let idle = await open()
                for (let text of ['51-["message",{"_placeholder":true,"num":0}]', '61-0[{"_placeholder":true,"num":0}]']) {
                    let r = await open()
                    r.m.engine.write(text)
                    await waitUntil(() => r.closed, `disconnected: ${text}`)
                }
                assert.equal(idle.closed, false)
            })
        }

        tt('多次累計不增加保留量', async function() {
            setFlagsFromString('--expose_gc')
            let gc = runInNewContext('gc')
            let l = await lib({ maxMessageBytes: 100000 })
            let buf = Buffer.alloc(90000)
            gc()
            let n0 = process.memoryUsage().arrayBuffers
            for (let i = 0; i < 40; i++) {
                let r = await raw(l)
                r.sock.io.engine.write('59-["message",{"_placeholder":true,"num":0}]')
                r.sock.io.engine.write(buf)
                r.sock.io.engine.write(buf)
                await settle(new Promise((resolve) => r.sock.once('disconnect', resolve)), 1000)
            }

            //已中斷之連線須待底層關閉才釋放所收內容, 故等到降至總量之1/10以下; 會累計者不論等多久皆不降
            await waitUntil(() => {
                gc()
                return process.memoryUsage().arrayBuffers - n0 < buf.length * 80 / 10
            }, 'memory released')
        })

    })


    describe('路由對照', function() {

        let list = (server) => server.table().map((v) => `${v.method} ${v.path}`).sort()

        tt('自建伺服器沒有任何路由, 不提供任何檔案', async function() {
            let l = await lib({})
            assert.deepEqual(list(l.server), [])
            for (let url of ['/', '/web.html', '/package.json', '/dist/w-comor-socketio-client.umd.js', '/dist/w-comor-socketio-client.umd.js.map']) {
                assert.equal((await l.server.inject({ method: 'GET', url })).statusCode, 404, url)
            }
        })

        tt('給了serverHapi時不增加任何路由', async function() {
            let s = Hapi.server({ port: 0, host: HOST })
            defer(() => stopHapi(s))
            s.route({ method: 'GET', path: '/other', handler: () => 'other' })
            let before = list(s)
            await new WComorSocketioServer({ serverHapi: s, authenticate: () => true })
            assert.deepEqual(list(s), before)
        })

        tt('不供應socket.io自帶之使用者端檔案: 自建與外部伺服器皆同, 外部者關閉後亦同', async function() {
            let status = (url) => new Promise((resolve, reject) => {
                http.get(url, { agent: false }, (res) => {
                    res.resume()
                    res.on('end', () => resolve(res.statusCode))
                }).on('error', reject)
            })
            let check = async function(url) {
                for (let file of ['socket.io.js', 'socket.io.js.map', 'socket.io.min.js', 'socket.io.esm.min.js', 'socket.io.msgpack.min.js']) {
                    assert.equal(await status(`${url}/socket.io/${file}`), 400, file)
                }
            }
            let l = await lib({})
            await check(l.url)
            assert.equal(await status(`${l.url}/web.html`), 404)
            let s = Hapi.server({ port: 0, host: HOST })
            defer(() => stopHapi(s))
            s.route({ method: 'GET', path: '/other', handler: () => 'other' })
            let srv = await new WComorSocketioServer({ serverHapi: s, authenticate: () => true })
            await check(s.info.uri)
            await srv.close()
            await check(s.info.uri)
            assert.equal(await status(`${s.info.uri}/other`), 200)
        })

    })


    describe('被拒之呼叫一律reject', function() {

        //取得名單後, 其後之呼叫才被拒: [案名, 選項(isOn為true時拒絕), 固定訊息]
        let rows = [
            ['驗證不通過', (isOn) => ({ authenticate: () => !isOn() }), AUTH],
            ['該token不可用', (isOn) => ({ filterFuncs: (token, funcs) => isOn() ? [] : funcs }), FIND],
            ['取得名單失敗', (isOn) => ({ filterFuncs: (token, funcs) => isOn() ? null : funcs }), FILTER],
        ]
        for (let [name, getOpt, msg] of rows) {
            tt(`${name}: 回覆恰帶reject: true, 使用者端之呼叫以固定訊息reject而不通知opt.error, 函數不執行, 其後恢復`, async function() {
                let on = false
                let called = 0
                let l = await lib({ ...getOpt(() => on), funcs: { f: () => ++called } })
                let r = await raw(l)
                let { pm, c } = client(l.url)
                let wo = await pm
                on = true
                for (let reject of [undefined, false, 'x']) {
                    let _id = String(reject)
                    r.send({ token: '*', _id, func: 'f', input: null, reject })
                    assert.deepEqual(await r.waitMsg((m) => m._id === _id), { _id, output: { err: msg }, reject: true })
                }
                assertCallErr(await settle(wo.f(null)), 'W_COMOR_REMOTE_ERROR', msg)
                assert.equal(called, 0)
                assert.equal(c.errors.length, 0)
                on = false
                assert.equal(await wo.f(null), 1)
                assert.equal((await r.rpc('f', null)).output, 2)
            })
        }

        tt('對照: 函數自己回傳{ err }者仍resolve該物件, 回覆沒有reject鍵', async function() {
            let l = await lib({ funcs: { f: () => ({ err: FIND }) } })
            let r = await raw(l)
            assert.deepEqual(await r.rpc('f', null), { _id: 'id-1', output: { err: FIND } })
            let wo = await client(l.url).pm
            assert.deepEqual(await wo.f(null), { err: FIND })
        })

    })


    describe('請求目標不含路徑', function() {

        for (let mode of ['standalone', 'external']) {
            tt(`${mode}: 各方法皆回400與固定本體, 其他路由與呼叫照常`, async function() {
                let r = await askNoPath(mode)
                assert.deepEqual(r.replies.map((v) => v.key), ['GET', 'HEAD', 'POST', 'PUT', 'OPTIONS'].flatMap((m) => [`${m} x://h.test`, `${m} x://h.test?a=1`]))
                for (let v of r.replies) {
                    assert.equal(v.status, 400, v.key)
                    assert.equal(v.isJson, true, v.key)
                    assert.equal(v.body, v.key.startsWith('HEAD') ? '' : '{"output":{"err":"bad request"},"reject":true}', v.key)
                }
                assert.equal(r.other.status, mode === 'external' ? 200 : 404)
                assert.equal(r.output, 1)
                assert.equal(r.exited, false)
            })
        }

    })


    describe('測試之連線守門', function() {

        tt('刻意走到預設網址與監聽全部介面者被擋下, 證明守門有效', async function() {
            let { pm, c } = client(undefined)
            let end = settle(pm)
            await waitUntil(() => c.errors.length === 1, 'blocked')
            assert.equal((await end).e?.code, 'W_COMOR_DISCONNECTED') //夾具不自動重連, 首次連不上即為連線永久終止(R27)
            let err = await rejectOf(() => new WComorSocketioServer({ port: 0, authenticate: () => true }))
            assert.equal(err.code, 'ENETGUARD')
            let got = takeBlocked()
            assert.equal(got.length, 2, got.join(', '))
            assert.equal(got[0].endsWith(':8080') && got[0].startsWith('connect '), true, got[0])
            assert.equal(got[1].startsWith('listen '), true, got[1])
        })

    })

})
