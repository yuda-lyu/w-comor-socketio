//使用者端(WComorSocketioClient)之連線目標、首次建立連線、取得函數名單之失敗通知、送出與遠端錯誤之固定詞彙、斷線後之判定、收到之訊息: 以真實socket.io連線, 只連127.0.0.1
//規則帳本: sgud/rule/rulebook.md
import assert from 'assert/strict'
import { Socket as IoSocket } from 'socket.io-client'
import WComorSocketioClient from '../src/WComorSocketioClient.mjs'
import { waitUntil, settle, spyClientInternals } from './tools/comorSocketioTools.mjs'
import { tt, defer, lib, fixture, client, noNet, captureConsole, assertRefused, assertCallErr, RECONN } from './tools/caseHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


useNetGuard()


let AUTH = 'can not authenticate token'
let REMOTE = 'W_COMOR_REMOTE_ERROR'
let MARK = 'MARK-inner-text' //放於輸入值與原生錯誤, 不得出現於拒絕之訊息


function throwMark() {
    throw new Error(MARK)
}


describe('api-client-guard', function() {


    describe('連線目標給了而無效即拒, 不改連預設網址', function() {

        let URL_ERR = 'invalid opt.url: must be a non-empty string'
        let IO_ERR = 'invalid opt.ioSettings: must be a readable object'
        let NEW_ERR = 'invalid opt.url or opt.ioSettings: can not create a connection'

        let badUrls = [
            ['空字串', () => ''],
            ['0', () => 0],
            ['123', () => 123],
            ['true', () => true],
            ['空物件', () => ({})],
            ['空陣列', () => []],
            ['函數', () => () => 'http://127.0.0.1:1'],
            ['Symbol', () => Symbol('http://127.0.0.1:1')],
            ['包裝字串', () => new String('http://127.0.0.1:1')], // eslint-disable-line no-new-wrappers
            ['存取器拋錯', throwMark],
        ]
        for (let [name, get] of badUrls) {
            tt(`url為${name}: 以固定訊息reject, 不建立連線物件、不讀其餘之鍵、不呼叫回呼`, async function() {
                await assertRefused({ url: get }, 'url', URL_ERR)
            })
        }

        class Settings {
            constructor() {
                this.path = '/x'
            }
        }
        let badSettings = [
            ['字串', () => 'x'],
            ['5', () => 5],
            ['空陣列', () => []],
            ['true', () => true],
            ['Map', () => new Map([['path', '/x']])],
            ['類別實例', () => new Settings()],
            ['存取器拋錯', throwMark],
        ]
        for (let [name, get] of badSettings) {
            tt(`ioSettings為${name}: 以固定訊息reject, 不改用預設之端點`, async function() {
                await assertRefused({ url: () => 'http://127.0.0.1:1', ioSettings: get }, 'ioSettings', IO_ERR)
            })
        }

        tt('多鍵皆無效時依序為token、url、ioSettings之訊息', async function() {
            await assertRefused({ token: () => '', url: () => 5, ioSettings: () => 'x' }, 'token', 'invalid opt.token: must be a non-empty well-formed string')
            await assertRefused({ url: () => 5, ioSettings: () => 'x' }, 'url', URL_ERR)
        })

        tt('url與ioSettings為undefined、null者取預設', async function() {
            for (let v of [undefined, null]) {
                await noNet(async function(spy) {
                    let pm = new WComorSocketioClient({ url: v, ioSettings: v })
                    let socks = Array.from(spy.sockets)
                    assert.deepEqual(socks.map((s) => [s.io.uri, s.io.opts.path]), [['http://localhost:8080', '/socket.io']])
                    await pm.close()
                })
            }
        })

        //建立連線物件時即拋錯者
        let bads = [
            ['過長之url', { url: `http://127.0.0.1/?${MARK}${'a'.repeat(8001)}` }],
            ['查詢參數有不成對之%', { url: `http://127.0.0.1:1/?${MARK}=100%` }],
            ['查詢參數有孤立代理碼元', { url: `http://127.0.0.1:1/?${MARK}=\ud800` }],
            ['path為數字', { ioSettings: { path: 123 } }],
            ['transports為數字', { ioSettings: { transports: 5 } }],
            ['parser為空物件', { ioSettings: { parser: {} } }],
        ]
        for (let [name, o] of bads) {
            tt(`${name}而無法建立連線物件: 以固定訊息reject並停止, 主控台0行、不呼叫回呼`, async function() {
                let con = captureConsole()
                let s = null
                let r = null
                try {
                    r = client('http://127.0.0.1:1', o)
                    s = await settle(r.pm)
                }
                finally {
                    con.restore()
                }
                assert.equal(s.state, 'rejected')
                assert.equal(s.e.message, NEW_ERR)
                assert.deepEqual(con.lines, [])
                assert.deepEqual(r.c, { open: 0, close: 0, reconn: 0, errors: [] })
            })
        }

    })


    describe('取得函數名單失敗: 每條連線恰通知opt.error一次, 建構之Promise不落定', function() {

        //assertNotified, 恰一次通知, code與訊息相符, 連線不中斷, Promise不落定
        async function assertNotified({ pm, c }, message) {
            await waitUntil(() => c.errors.length > 0, 'opt.error called')
            assert.equal((await settle(pm, 50)).state, 'pending')
            assert.deepEqual(c.errors.map((e) => [e instanceof Error, e.code, e.message]), [[true, REMOTE, message]])
            assert.deepEqual([c.open, c.close, c.reconn], [1, 0, 0])
        }

        //joined, 首次(連線時)通過, 其後(取名單)依f之驗證函數
        let joined = (f) => {
            let n = 0
            return () => n++ === 0 || f()
        }

        let rejects = [
            ['驗證結果為false', { authenticate: joined(() => false) }, AUTH],
            ['驗證拋錯', { authenticate: joined(throwMark) }, AUTH],
            ['驗證逾時', { authenticate: joined(() => new Promise(() => {})), checkTimeoutMs: 50 }, AUTH],
            ['取得可用之函數失敗', { filterFuncs: throwMark }, 'can not filter functions'],
        ]
        for (let [name, o, message] of rejects) {
            tt(`${name}`, async function() {
                let l = await lib({ funcs: { f: () => 1 }, ...o })
                await assertNotified(client(l.url), message)
            })
        }

        let shapes = [
            ['{ err }', { err: 'x' }, 'x'],
            ['空物件', {}, 'unknown error'],
            ['funcs為字串', { sys: 'sys', funcs: 'abc' }, 'unknown error'],
            ['缺sys', { funcs: ['f'] }, 'unknown error'],
            ['null', null, 'unknown error'],
        ]
        for (let [name, output, message] of shapes) {
            tt(`回覆不帶reject而內容不是清單(${name})`, async function() {
                let fx = await fixture((socket, req, f) => f.reply(socket, req, output))
                await assertNotified(client(fx.url), message)
            })
        }

        tt('自動重連後再不通過者累計恰兩次, 其後某次重連而通過者Promise resolve', async function() {
            let spy = spyClientInternals()
            defer(spy.restore)
            let pass = false
            let n = 0
            let l = await lib({ authenticate: () => ++n % 2 === 1 || pass, funcs: { f: () => 1 } }) //每條連線依序為連線時與取名單, 只有後者依pass
            let { pm, c } = client(l.url, { ioSettings: RECONN })
            let sock = Array.from(spy.sockets)[0]
            await waitUntil(() => c.errors.length === 1, 'first failure')
            sock.io.engine.close()
            await waitUntil(() => c.errors.length === 2, 'second failure')
            pass = true
            sock.io.engine.close()
            let wo = await pm
            assert.equal(await wo.f(null), 1)
            assert.deepEqual(c.errors.map((e) => e.message), [AUTH, AUTH])
            assert.deepEqual([c.open, c.close, c.reconn], [3, 2, 2])
        })

        tt('等待名單時連線中斷者只通知close而不通知error; 自動重連後取得名單而Promise resolve', async function() {
            let n = 0
            let fx = await fixture((socket, req, f) => {
                n++
                if (n === 1) {
                    socket.conn.close(true)
                    return
                }
                f.reply(socket, req, { sys: 'sys', funcs: ['f'] })
            })
            let { pm, c } = client(fx.url, { ioSettings: RECONN })
            let wo = await pm
            assert.deepEqual(Object.keys(wo), ['f'])
            assert.deepEqual([n, c], [2, { open: 2, close: 1, reconn: 1, errors: [] }])
        })

        tt('等待名單時自己關閉者不通知', async function() {
            let fx = await fixture(() => {})
            let { pm, c } = client(fx.url)
            await waitUntil(() => fx.received.length === 1, 'list requested')
            await pm.close()
            assert.equal((await settle(pm, 50)).state, 'pending')
            assert.deepEqual(c, { open: 1, close: 0, reconn: 0, errors: [] })
        })

        for (let [name, reply] of [['名單', { output: { sys: 'sys', funcs: ['f'] } }], ['失敗', { output: { err: AUTH }, reject: true }]]) {
            tt(`收到${name}之同時關閉者, Promise不落定亦不通知`, async function() {
                let spy = spyClientInternals()
                defer(spy.restore)
                let fx = await fixture((socket, req) => socket.send(JSON.stringify({ _id: req._id, ...reply })))
                let { pm, c } = client(fx.url)
                let n = 0
                Array.from(spy.sockets)[0].on('message', () => { //於使用者端處理回覆之後、其後續步驟之前
                    n++
                    pm.close()
                })
                await waitUntil(() => n === 1, 'reply received')
                assert.equal((await settle(pm, 50)).state, 'pending')
                assert.deepEqual(c.errors, [])
            })
        }

        tt('對照: 遠端函數回傳與名單同形之資料者原樣resolve, 已取得之函數物件不變', async function() {
            let l = await lib({ funcs: { f: () => ({ sys: 'sys', funcs: ['x'] }), g: () => 2 } })
            let { pm, c } = client(l.url)
            let wo = await pm
            assert.deepEqual(await wo.f(null), { sys: 'sys', funcs: ['x'] })
            assert.deepEqual(Object.keys(wo), ['f', 'g'])
            assert.equal(await pm, wo)
            assert.equal(await wo.g(null), 2)
            assert.equal(c.errors.length, 0)
        })

        tt('名單含互相衝突之名稱者略過該名稱, 其餘(含上層名稱與其下層)照綁而不通知', async function() {
            let l = await lib({ funcs: { 'user.name': () => 'n', 'user.group': () => 'g', 'user': () => 'u', 'ok': () => 'k' } })
            let { pm, c } = client(l.url)
            let wo = await pm
            assert.deepEqual([await wo.user(null), await wo.user.group(null), await wo.ok(null)], ['u', 'g', 'k'])
            assert.equal(typeof wo.user.name, 'string')
            assert.equal(c.errors.length, 0)
        })


    })


    describe('送出失敗之訊息為固定詞彙, 不殘留登記與監聽', function() {

        tt('輸入無法序列化與送出時拋錯者, 訊息不含輸入之鍵名與原生錯誤文字, 其後之呼叫正常', async function() {
            let spy = spyClientInternals()
            defer(spy.restore)
            let l = await lib({ funcs: { f: (v) => v } })
            let wo = await client(l.url).pm
            let loop = {}
            loop[MARK] = loop
            for (let input of [{ [MARK]: 10n }, loop, { toJSON: throwMark }]) {
                assertCallErr(await settle(wo.f(input)), 'W_COMOR_INVALID_INPUT', 'can not serialize input')
            }
            let orig = IoSocket.prototype.send
            IoSocket.prototype.send = throwMark
            let s = null
            try {
                s = await settle(wo.f(1))
            }
            finally {
                IoSocket.prototype.send = orig
            }
            assertCallErr(s, 'W_COMOR_INVALID_INPUT', 'can not send: f')
            assert.deepEqual(spy.left(), { names: [], pendings: 0 })
            assert.equal(await wo.f(1), 1)
        })

    })


    describe('斷線後之處置以建立時之設定與實際之連線狀態判定', function() {

        //只於建立時讀取一次: 建立後改寫呼叫端之ioSettings者, 不影響已建立之使用者端
        for (let [from, to] of [[true, false], [false, true]]) {
            tt(`建立後把ioSettings.reconnection由${from}改為${to}者, 斷線後仍依建立時之${from}`, async function() {
                let fx = await fixture((socket, req, f) => f.reply(socket, req, req.func === 'getFuncs' ? { sys: 'sys', funcs: ['f'] } : req.input))
                let ioSettings = { ...RECONN, reconnection: from }
                let { pm, c } = client(fx.url, { ioSettings })
                let wo = await pm
                ioSettings.reconnection = to
                fx.sockets[0].conn.close()
                await waitUntil(() => c.close === 1, 'disconnected')
                if (from) {
                    await waitUntil(() => c.open === 2, 'reconnected')
                    assert.equal(await wo.f(1), 1)
                }
                else {
                    assertCallErr(await settle(wo.f(1)), 'W_COMOR_DISCONNECTED', 'client is disconnected, can not call: f')
                    assert.equal(fx.sockets.length, 1)
                }
            })
        }

        //心跳已逾期而尚未觸發disconnect者(如電腦休眠後喚醒): 該則由socket.io-client緩衝而未送出, 重連後才送出
        for (let reconnection of [true, false]) {
            tt(`心跳逾期後之首個呼叫, ${reconnection ? '重連後恰執行一次並正常回覆' : '不自動重連者以永久終止失敗而不執行'}`, async function() {
                let ran = []
                let l = await lib({ funcs: { f: (v) => ran.push(v) } })
                let { pm, c } = client(l.url, { ioSettings: { ...RECONN, reconnection, transports: ['websocket'] } })
                let wo = await pm
                let now = Date.now
                let p = null
                Date.now = () => now() + 120000 //逾心跳之時限(預設共45秒)
                try {
                    p = wo.f('v')
                }
                finally {
                    Date.now = now
                }
                let s = await settle(p)
                if (reconnection) {
                    assert.deepEqual(s, { state: 'resolved', v: 1 })
                    assert.deepEqual([c.open, c.close, c.reconn], [2, 1, 1])
                    assert.equal(await wo.f('w'), 2)
                    assert.deepEqual(ran, ['v', 'w'])
                }
                else {
                    assertCallErr(s, 'W_COMOR_DISCONNECTED', 'connection is closed and will not reconnect')
                    assert.deepEqual(ran, [])
                }
            })
        }

        tt('重連時被伺服器端拒絕而再連次數用盡者視為永久終止: 中斷期間緩衝者與其後發出者皆失敗, opt.error每次拒絕恰一次, 不再重連', async function() {
            let spy = spyClientInternals()
            defer(spy.restore)
            let n = 0
            let fx = await fixture((socket, req, f) => f.reply(socket, req, { sys: 'sys', funcs: ['f'] }))
            fx.io.use((socket, next) => next(++n > 1 ? new Error('refused') : undefined))
            let buffered = null
            let r = client(fx.url, {
                ioSettings: { ...RECONN, reconnectionAttempts: 1 },
                close: () => {
                    buffered = buffered || settle(wo.f(1))
                },
            })
            let wo = await r.pm
            fx.sockets[0].conn.close()
            await waitUntil(() => r.c.errors.length === 2, 'refused twice')
            assertCallErr(await buffered, 'W_COMOR_DISCONNECTED', 'connection is refused and will not reconnect')
            assertCallErr(await settle(wo.f(1)), 'W_COMOR_DISCONNECTED', 'client is disconnected, can not call: f')
            assert.deepEqual(spy.left(), { names: [], pendings: 0 })
            await settle(new Promise(() => {}), 200) //已逾數次重連間隔(30毫秒)
            assert.equal(n, 3)
            assert.deepEqual(r.c.errors.map((e) => e.message), ['refused', 'refused'])
        })

    })


    describe('收到之訊息只以字串之_id落定', function() {

        let ids = [
            ['無法轉為字串之物件', () => ({ toString: 1, valueOf: 1 })],
            ['空物件', () => ({})],
            ['只含該_id之陣列', (_id) => [_id]],
            ['空字串', () => ''],
            ['數字', () => 1],
            ['true', () => true],
            ['null', () => null],
        ]
        for (let [name, get] of ids) {
            tt(`_id為${name}者不處理亦不拋錯, 其後之回覆照常落定`, async function() {
                let fx = await fixture((socket, req, f) => {
                    for (let o of [{ output: 'bad' }, { reject: true }]) {
                        socket.send(JSON.stringify({ _id: get(req._id), ...o }))
                    }
                    f.reply(socket, req, req.func === 'getFuncs' ? { sys: 'sys', funcs: ['f'] } : 'good')
                })
                let { pm, c } = client(fx.url)
                let wo = await pm
                assert.equal(await wo.f(1), 'good')
                assert.deepEqual(c.errors, [])
            })
        }

    })


    describe('對端以reject回覆者必定落定, 訊息恆為非空文字', function() {

        let NO = Symbol('no output')
        let extras = [
            [{}, {}],
            [{ name: 'TypeError', code: 'E_X' }, { remoteName: 'TypeError', remoteCode: 'E_X' }],
            [{ name: null, code: null }, { remoteName: null, remoteCode: null }],
            [{ code: 0 }, { remoteCode: 0 }],
        ]

        //列: [案名, output, 訊息]
        let rows = [
            ['err為文字', { err: 'x' }, 'x'],
            ['err為數字', { err: 5 }, '5'],
            ['err為布林', { err: false }, 'false'],
            ['err為空字串', { err: '' }, 'unknown error'],
            ['err缺少', {}, 'unknown error'],
            ['err為null', { err: null }, 'unknown error'],
            ['err為物件', { err: { a: 1 } }, '{"a":1}'],
            ['err為陣列', { err: ['a', 'b'] }, '["a","b"]'],
            ['err為空物件', { err: {} }, '{}'],
            ['err為空陣列', { err: [] }, '[]'],
            ['err為{ message }', { err: { message: 'm' } }, 'm'],
            ['err為{ message: 空字串 }', { err: { message: '' } }, 'unknown error'],
            ['err之toString非函數', { err: { toString: 5 } }, '{"toString":5}'],
            ['err之toString與valueOf非函數', { err: { toString: 1, valueOf: 1 } }, '{"toString":1,"valueOf":1}'],
            ['output為數字', 5, 'unknown error'],
            ['output為文字', 'str', 'unknown error'],
            ['output為null', null, 'unknown error'],
            ['沒有output', NO, 'unknown error'],
        ]
        for (let [name, output, message] of rows) {
            tt(`${name}: 訊息為${message}, name與code有給者才有remoteName與remoteCode`, async function() {
                let isObj = typeof output === 'object' && output !== null
                let cases = isObj ? extras : [extras[0]]
                let fx = await fixture((socket, req, f) => {
                    if (req.func === 'getFuncs') {
                        f.reply(socket, req, { sys: 'sys', funcs: ['f'] })
                        return
                    }
                    let out = isObj ? { ...output, ...cases[req.input][0] } : output
                    socket.send(JSON.stringify({ _id: req._id, reject: true, ...(output === NO ? {} : { output: out }) }))
                })
                let { pm, c } = client(fx.url)
                let wo = await pm
                for (let i = 0; i < cases.length; i++) {
                    let s = await settle(wo.f(i))
                    assert.equal(s.state, 'rejected', `state=${s.state}`)
                    assert.equal(s.e instanceof Error, true)
                    let { code, remoteName, remoteCode } = s.e
                    assert.deepEqual({ code, message: s.e.message }, { code: REMOTE, message })
                    let got = {}
                    if (Object.hasOwn(s.e, 'remoteName')) {
                        got.remoteName = remoteName
                    }
                    if (Object.hasOwn(s.e, 'remoteCode')) {
                        got.remoteCode = remoteCode
                    }
                    assert.deepEqual(got, cases[i][1])
                }
                assert.equal(c.errors.length, 0)
            })
        }

        tt('對照: 帶有請求欄位之回覆(舊版伺服器端之形狀)照常取得名單與結果', async function() {
            let fx = await fixture((socket, req) => {
                let output = req.func === 'getFuncs' ? { sys: 'sys', funcs: ['f'] } : req.input + 1
                socket.send(JSON.stringify({ token: req.token, _id: req._id, func: req.func, output }))
            })
            let wo = await client(fx.url).pm
            assert.equal(await wo.f(1), 2)
        })

    })

})
