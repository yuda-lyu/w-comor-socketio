//伺服器端(WComorSocketioServer)之遠端訊息、驗證、函數名單、port與opt之測試: 以真實socket.io連線(原生socket.io使用者端)送出遠端訊息, 只連127.0.0.1
//規則帳本: sgud/rule/rulebook.md; 需求代號R1~R8、R14、R15、RA、RN8見該檔; 驗證與過濾之判定、診斷出口、大小上限等見api-server-guard.test.mjs, 關閉與啟動失敗後之卸下見api-close.test.mjs
import assert from 'assert'
import vm from 'vm'
import Hapi from '@hapi/hapi'
import { Socket as ServerSocket } from 'socket.io'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WComorSocketioServer from '../src/WComorSocketioServer.mjs'
import WComorSocketioClient from '../src/WComorSocketioClient.mjs'
import { HOST, TAG, NOAUTH_MSG, muteNoAuth, waitUntil, yieldLoop, spyHapiServer, stopHapi, startLib, openRaw, watchUnhandled, occupyPort, mkSink, mockWarn, fakeHapiServer, fakeExternalHapi, assertFail, rejectOf } from './tools/comorSocketioTools.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


useNetGuard()


let TOKEN_MSG_FIXED = 'can not authenticate token'
let FUNC_MSG_FIXED = 'can not find function' //與w-comor-hapi同詞彙
let FILTER_MSG_FIXED = 'can not filter functions'
let N_FUNCS = Object.keys(makeFuncs()).length - 1 //makeFuncs內之函數個數(notFn非函數, 不列入)


//makeFuncs, 被呼叫之函數集
function makeFuncs() {
    return {
        'add': ({ p1, p2 }) => Promise.resolve(p1 + p2),
        'addHide': ({ p1, p2 }) => Promise.resolve(p1 + p2),
        'minu': ({ p1, p2 }) => Promise.resolve(p1 - p2),
        'group.plus': ({ p1, p2 }) => Promise.resolve(p1 * p2),
        'boom': () => Promise.reject(new Error('boom message')),
        'boomCode': () => {
            let e = new RangeError('code message')
            e.code = 'E_BOOM'
            return Promise.reject(e)
        },
        'boomStr': () => Promise.reject('plain reason'),
        'boomNull': () => Promise.reject(null),
        'boomUndef': () => Promise.reject(undefined),
        'boomSync': () => {
            throw new TypeError('sync boom')
        },
        'boomEmpty': () => Promise.reject(new Error('')),
        'boomNum': () => {
            let e = new Error('num')
            e.code = 404
            return Promise.reject(e)
        },
        'boomObjCode': () => {
            let e = new Error('oc')
            e.code = { a: 1 }
            return Promise.reject(e)
        },
        'boomObj': () => Promise.reject({ a: 1 }),
        'boomCirc': () => {
            let o = {}
            o.self = o
            return Promise.reject(o)
        },
        'boomBig': () => Promise.reject(10n),
        'big': () => Promise.resolve({ n: 10n }),
        'circ': () => {
            let o = {}
            o.self = o
            return Promise.resolve(o)
        },
        'zero': () => Promise.resolve(0),
        'nul': () => Promise.resolve(null),
        'und': () => Promise.resolve(undefined),
        'fls': () => Promise.resolve(false),
        'emp': () => Promise.resolve(''),
        'notFn': 123,
    }
}


describe('api-server', function() {

    let libs = [] //本案啟動之內建hapi伺服器, afterEach關閉
    let raws = [] //本案開啟之原生使用者端, afterEach關閉
    let extServers = [] //本案建立之外部hapi伺服器, afterEach關閉
    let w = null //未處理rejection收集器
    let unmute = null //還原console.warn(濾掉未設驗證之提示)

    before(function() {
        unmute = muteNoAuth()
    })

    after(function() {
        unmute()
    })

    async function lib(opt) {
        let l = await startLib(WComorSocketioServer, opt)
        libs.push(l)
        return l
    }

    async function raw(l, ioOpt) {
        let r = await openRaw(l.url, ioOpt)
        raws.push(r)
        return r
    }

    //assertNoUnhandled, 讓出事件迴圈後斷言本案內未產生未處理之rejection
    async function assertNoUnhandled() {
        let got = await w.stop()
        w = null
        assert.deepStrictEqual(got, [], 'unhandled rejection: ' + got.join(' | '))
    }

    beforeEach(function() {
        w = watchUnhandled()
    })

    afterEach(async function() {
        if (w) {
            await w.stop()
            w = null
        }
        raws.forEach(function(r) {
            r.close()
        })
        raws = []
        for (let l of libs) {
            await l.stop()
        }
        libs = []
        for (let s of extServers) {
            await stopHapi(s)
        }
        extServers = []
    })


    describe('R1 遠端訊息須為JSON物件(高1, CS11)', function() {

        //R1: 非物件之JSON文字不處理(不回覆、不產生未處理之rejection), 其後合法呼叫仍正常
        let cases = [
            ['null', 'null'],
            ['5', '5'],
            ['"abc"', '"abc"'],
            ['true', 'true'],
            ['false', 'false'],
            ['0', '0'],
            ['[1,2]', '[1,2]'],
            ['[]', '[]'],
        ]
        cases.forEach(function([name, text]) {
            it(`R1: 遠端送出 ${name} 不回覆、不產生未處理rejection、其後合法呼叫正常`, async function() {
                let l = await lib({ funcs: makeFuncs() })
                let r = await raw(l)

                //先送非物件訊息, 再以一次合法呼叫同步(同一連線之訊息依序處理)
                r.send(text)
                let ok = await r.rpc('add', { p1: 2, p2: 3 })

                assert.strictEqual(ok.output, 5)
                assert.strictEqual(r.msgs.length, 1, '非物件訊息不應有回覆')
                await assertNoUnhandled()
            })
        })

        it('R1: 回覆只含_id與output(失敗者另有reject), 不送回請求之token、func、input', async function() {
            let l = await lib({ funcs: makeFuncs() })
            let r = await raw(l)
            let m = await r.rpc('add', { p1: 1, p2: 2 }, 'tk')
            assert.deepStrictEqual(m, { _id: 'id-1', output: 3 })
            let m2 = await r.rpc('zzz', { p1: 1, p2: 2 }, 'tk')
            assert.deepStrictEqual(m2, { _id: 'id-2', output: { err: FUNC_MSG_FIXED }, reject: true })
        })

        it('R1: getFuncs回覆為{ sys, funcs }, 函數名稱依opt.funcs順序', async function() {
            let l = await lib({ funcs: { b: () => Promise.resolve(1), a: () => Promise.resolve(2) } })
            let r = await raw(l)
            let m = await r.rpc('getFuncs', null)
            assert.deepStrictEqual(m.output, { sys: 'sys', funcs: ['b', 'a'] })
        })

    })


    describe('R2 函數名稱與函數執行之錯誤(高2, CS10)', function() {

        //R2: func非字串者不得被當集合比對; 一律回固定訊息且不產生未處理rejection
        let badFuncs = [
            ['陣列含存在與不存在之函數名', ['add', 'zzz']],
            ['單元素陣列', ['add']],
            ['數字', 5],
            ['物件', { a: 1 }],
            ['null', null],
            ['true', true],
            ['空字串', ''],
        ]
        badFuncs.forEach(function([name, func]) {
            it(`R2: func為${name}時回${FUNC_MSG_FIXED}, 不執行函數、不產生未處理rejection`, async function() {
                let called = 0
                let fs = makeFuncs()
                fs['add'] = function() {
                    called++
                    return Promise.resolve(1)
                }
                let l = await lib({ funcs: fs })
                let r = await raw(l)
                let m = await r.rpc('x', null) //先確認連線正常
                assertFail(m, FUNC_MSG_FIXED)

                let _id = 'bad-func'
                r.send({ token: '*', _id, func, input: { p1: 1, p2: 2 } })
                let m2 = await r.waitMsg((v) => v._id === _id)
                assertFail(m2, FUNC_MSG_FIXED)
                assert.strictEqual(called, 0)
                await assertNoUnhandled()
            })
        })

        it('R2: func為Object原型上之名稱(constructor, __proto__, toString)不是可用函數', async function() {
            let l = await lib({ funcs: makeFuncs() })
            let r = await raw(l)
            for (let f of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
                let m = await r.rpc(f, null)
                assertFail(m, FUNC_MSG_FIXED, f)
            }
            await assertNoUnhandled()
        })

        it('R2: 函數reject(Error)時以{ err, name }與reject旗標回覆, 不含stack', async function() {
            let l = await lib({ funcs: makeFuncs() })
            let r = await raw(l)
            let m = await r.rpc('boom', null)
            assert.deepStrictEqual(m.output, { err: 'boom message', name: 'Error' })
            assert.strictEqual(m.reject, true)
            assert.strictEqual(JSON.stringify(m).includes('stack'), false)
            await assertNoUnhandled()
        })

        it('R2: 函數reject之Error帶code時回覆含code', async function() {
            let l = await lib({ funcs: makeFuncs() })
            let r = await raw(l)
            let m = await r.rpc('boomCode', null)
            assert.deepStrictEqual(m.output, { err: 'code message', name: 'RangeError', code: 'E_BOOM' })
            assert.strictEqual(m.reject, true)
            await assertNoUnhandled()
        })

        it('R2: 函數reject字串、null、undefined時, err為其字串化', async function() {
            let l = await lib({ funcs: makeFuncs() })
            let r = await raw(l)
            let m1 = await r.rpc('boomStr', null)
            assert.deepStrictEqual(m1.output, { err: 'plain reason' })
            assert.strictEqual(m1.reject, true)
            let m2 = await r.rpc('boomNull', null)
            assert.deepStrictEqual(m2.output, { err: 'null' })
            assert.strictEqual(m2.reject, true)
            let m3 = await r.rpc('boomUndef', null)
            assert.deepStrictEqual(m3.output, { err: 'undefined' })
            assert.strictEqual(m3.reject, true)
            await assertNoUnhandled()
        })

        it('R2: 函數reject之錯誤無訊息時err取錯誤名稱; code為數字時帶code, 非字串數字者不帶', async function() {
            let l = await lib({ funcs: makeFuncs() })
            let r = await raw(l)
            let m1 = await r.rpc('boomEmpty', null)
            assert.deepStrictEqual(m1.output, { err: 'Error', name: 'Error' })
            let m2 = await r.rpc('boomNum', null)
            assert.deepStrictEqual(m2.output, { err: 'num', name: 'Error', code: 404 })
            let m3 = await r.rpc('boomObjCode', null)
            assert.deepStrictEqual(m3.output, { err: 'oc', name: 'Error' })
            assert.strictEqual(m1.reject && m2.reject && m3.reject, true)
            await assertNoUnhandled()
        })

        it('R2: 函數reject非Error之物件、循環物件、BigInt時, err為其字串化', async function() {
            let l = await lib({ funcs: makeFuncs() })
            let r = await raw(l)
            let m1 = await r.rpc('boomObj', null)
            assert.deepStrictEqual(m1.output, { err: '{"a":1}' })
            let m2 = await r.rpc('boomCirc', null)
            assert.deepStrictEqual(m2.output, { err: '{"self":"[Circular]"}' }) //cvErr(改前: '[object Object]')
            let m3 = await r.rpc('boomBig', null)
            assert.deepStrictEqual(m3.output, { err: '10' })
            assert.strictEqual(m1.reject && m2.reject && m3.reject, true)
            await assertNoUnhandled()
        })

        it('R2: 函數同步拋錯(非async)時同樣以reject旗標回覆', async function() {
            let l = await lib({ funcs: makeFuncs() })
            let r = await raw(l)
            let m = await r.rpc('boomSync', null)
            assert.deepStrictEqual(m.output, { err: 'sync boom', name: 'TypeError' })
            assert.strictEqual(m.reject, true)
            await assertNoUnhandled()
        })

        it('R2: 函數拋錯後同一連線之其後呼叫仍正常', async function() {
            let l = await lib({ funcs: makeFuncs() })
            let r = await raw(l)
            await r.rpc('boom', null)
            let m = await r.rpc('add', { p1: 4, p2: 5 })
            assert.strictEqual(m.output, 9)
            assert.strictEqual(m.reject, undefined)
        })

        it('R2: 建立後於opt.funcs被改為非函數之函數, 照常執行建立時所給者', async function() {
            let fs = makeFuncs()
            let l = await lib({ funcs: fs })
            let r = await raw(l)
            fs['add'] = 123
            let m = await r.rpc('add', { p1: 1, p2: 2 })
            assert.strictEqual(m.output, 3)
            await assertNoUnhandled()
        })

        it('R2: 輸入為null或缺少input時, 解構之函數拋錯以reject旗標回覆, 不產生未處理rejection', async function() {
            let l = await lib({ funcs: makeFuncs() })
            let r = await raw(l)
            let m = await r.rpc('add', null)
            assert.strictEqual(m.reject, true)
            assert.strictEqual(m.output.name, 'TypeError')
            await assertNoUnhandled()
        })

        //cvErr之結果: 無法取得文字者為unknown error; message存取器以'[Getter/Setter]'呈現; 已撤銷之Proxy為'***'; 皆不拋錯(改前三者皆'unknown error')
        it('R2: 被拒絕之值無法讀取(toString與toJSON拋錯、message存取器拋錯、已撤銷之Proxy)時, 仍回cvErr之固定結果, 不產生未處理rejection, 其後呼叫正常', async function() {
            let revoked = Proxy.revocable({}, {})
            revoked.revoke()
            let l = await lib({
                funcs: {
                    hostileObj: () => Promise.reject({
                        toJSON: function() {
                            throw new Error('a')
                        },
                        toString: function() {
                            throw new Error('b')
                        },
                    }),
                    hostileErr: () => {
                        let e = new Error('x')
                        Object.defineProperty(e, 'message', {
                            get: function() {
                                throw new Error('m')
                            },
                        })
                        return Promise.reject(e)
                    },
                    hostileProxy: () => Promise.reject(revoked.proxy),
                    add: ({ p1, p2 }) => Promise.resolve(p1 + p2),
                },
            })
            let r = await raw(l)
            let expects = [
                ['hostileObj', { err: 'unknown error' }],
                ['hostileErr', { err: '[Getter/Setter]', name: 'Error' }],
                ['hostileProxy', { err: '***', name: 'Error' }],
            ]
            for (let [f, out] of expects) {
                let m = await r.rpc(f, null)
                assert.deepStrictEqual(m.output, out, f)
                assert.strictEqual(m.reject, true, f)
            }
            let ok = await r.rpc('add', { p1: 1, p2: 2 })
            assert.strictEqual(ok.output, 3)
            await assertNoUnhandled()
        })

        it('R2: 函數reject Symbol時, err為其字串化(JSON.stringify回undefined之值改用String)', async function() {
            let l = await lib({ funcs: { sym: () => Promise.reject(Symbol('s')) } })
            let r = await raw(l)
            let m = await r.rpc('sym', null)
            assert.deepStrictEqual(m.output, { err: 'Symbol(s)' })
            assert.strictEqual(m.reject, true)
            await assertNoUnhandled()
        })

        it('R2: 請求帶reject旗標時, 回覆不沿用該旗標: 成功者沒有reject鍵, 找不到函數與驗證不通過者恰為true', async function() {
            let l = await lib({
                funcs: makeFuncs(),
                authenticate: (token) => Promise.resolve(token !== 'deny'),
            })
            let r = await raw(l)
            r.send({ token: '*', _id: 'rj1', func: 'add', input: { p1: 1, p2: 2 }, reject: true })
            let ok = await r.waitMsg((v) => v._id === 'rj1')
            assert.strictEqual(Object.hasOwn(ok, 'reject'), false)
            assert.strictEqual(ok.output, 3)
            let cases = [
                ['rj2', 'zzz', '*', FUNC_MSG_FIXED],
                ['rj3', 'add', 'deny', TOKEN_MSG_FIXED],
            ]
            for (let [_id, func, token, err] of cases) {
                for (let reject of [false, 'x']) {
                    let id = `${_id}-${reject}`
                    r.send({ token, _id: id, func, input: { p1: 1, p2: 2 }, reject })
                    let m = await r.waitMsg((v) => v._id === id)
                    assertFail(m, err, id)
                }
            }
            await assertNoUnhandled()
        })

        it('R2: 缺少func欄位時回固定訊息(不以預設值當函數名稱)', async function() {
            let l = await lib({ funcs: { x: () => Promise.resolve(1) } })
            let r = await raw(l)
            r.send({ token: '*', _id: 'nf', input: null })
            let m = await r.waitMsg((v) => v._id === 'nf')
            assertFail(m, FUNC_MSG_FIXED)
            await assertNoUnhandled()
        })

    })


    describe('R3 驗證函數之reject與拋錯(高3, CS9)', function() {

        it('R3: authenticate reject時回固定驗證失敗訊息, 不永懸、不產生未處理rejection', async function() {
            let l = await lib({
                funcs: makeFuncs(),
                authenticate: () => Promise.reject(new Error('backend down')),
            })
            let r = await raw(l)
            let m = await r.rpc('add', { p1: 1, p2: 2 })
            assertFail(m, TOKEN_MSG_FIXED)
            await assertNoUnhandled()
        })

        it('R3: authenticate同步拋錯時視為驗證失敗', async function() {
            let l = await lib({
                funcs: makeFuncs(),
                authenticate: () => {
                    throw new Error('sync down')
                },
            })
            let r = await raw(l)
            let m = await r.rpc('add', { p1: 1, p2: 2 })
            assertFail(m, TOKEN_MSG_FIXED)
            await assertNoUnhandled()
        })

        it('R3: authenticate回傳非Promise之false視為驗證失敗, true視為通過', async function() {
            let l = await lib({
                funcs: makeFuncs(),
                authenticate: (token) => token === 'good',
            })
            let r = await raw(l)
            let m1 = await r.rpc('add', { p1: 1, p2: 2 }, 'bad')
            assertFail(m1, TOKEN_MSG_FIXED)
            let m2 = await r.rpc('add', { p1: 1, p2: 2 }, 'good')
            assert.strictEqual(m2.output, 3)
            await assertNoUnhandled()
        })

        let denied = [['false', false], ['undefined', undefined], ['null', null], ['0', 0], ['空字串', ''], ['物件', { user: 'u' }], ['1', 1]]
        denied.forEach(function([name, v]) {
            it(`R3: authenticate resolve ${name}視為驗證不通過`, async function() {
                let l = await lib({ funcs: makeFuncs(), authenticate: () => Promise.resolve(v), funLog: () => {} })
                let r = await raw(l)
                let m = await r.rpc('add', { p1: 1, p2: 2 })
                assertFail(m, TOKEN_MSG_FIXED)
            })
        })

        it('R3: authenticate resolve true視為驗證通過', async function() {
            let l = await lib({ funcs: makeFuncs(), authenticate: () => Promise.resolve(true) })
            let r = await raw(l)
            let m = await r.rpc('add', { p1: 1, p2: 2 })
            assert.strictEqual(m.output, 3)
        })

        it('R3: 未給authenticate時不驗證(全部通過), 給了時收到使用者端之token', async function() {
            let l = await lib({ funcs: makeFuncs() })
            let r = await raw(l)
            let m = await r.rpc('add', { p1: 1, p2: 2 }, 'any')
            assert.strictEqual(m.output, 3)

            let got = []
            let l2 = await lib({
                funcs: makeFuncs(),
                authenticate: (token) => {
                    got.push(token)
                    return Promise.resolve(true)
                },
            })
            let r2 = await raw(l2)
            await r2.rpc('add', { p1: 1, p2: 2 }, 'tk-123')
            assert.deepStrictEqual(got, ['tk-123'])
        })

        it('R3: 驗證失敗時不得執行函數', async function() {
            let called = 0
            let l = await lib({
                funcs: {
                    add: () => {
                        called++
                        return Promise.resolve(1)
                    },
                },
                authenticate: () => Promise.reject(new Error('x')),
            })
            let r = await raw(l)
            await r.rpc('add', null)
            await r.rpc('getFuncs', null)
            assert.strictEqual(called, 0)
        })

        it('R3: 驗證失敗時getFuncs亦不回函數名稱', async function() {
            let l = await lib({ funcs: makeFuncs(), authenticate: () => Promise.resolve(false) })
            let r = await raw(l)
            let m = await r.rpc('getFuncs', null)
            assertFail(m, TOKEN_MSG_FIXED)
        })

    })


    describe('R4 函數名單依token計算並於呼叫時驗證(高4, CS13)', function() {

        //filterFuncs: token a只可用add, token b可用add與minu, 其餘全部可用
        function filterByToken(token, funcs) {
            if (token === 'a') {
                return Promise.resolve(funcs.filter((v) => v === 'add'))
            }
            if (token === 'b') {
                return Promise.resolve(funcs.filter((v) => v === 'add' || v === 'minu'))
            }
            return Promise.resolve(funcs)
        }

        it('R4: 某token之getFuncs不改變他token之函數名單', async function() {
            let l = await lib({ funcs: makeFuncs(), filterFuncs: filterByToken })
            let r = await raw(l)
            let a = await r.rpc('getFuncs', null, 'a')
            assert.deepStrictEqual(a.output.funcs, ['add'])
            let b = await r.rpc('getFuncs', null, 'b')
            assert.deepStrictEqual(b.output.funcs, ['add', 'minu'])
            let c = await r.rpc('getFuncs', null, 'c')
            assert.strictEqual(c.output.funcs.length, N_FUNCS)
            let a2 = await r.rpc('getFuncs', null, 'a')
            assert.deepStrictEqual(a2.output.funcs, ['add'])
        })

        it('R4: 未呼叫getFuncs之token呼叫其名單外之函數, 被拒絕', async function() {
            let called = 0
            let fs = makeFuncs()
            fs['minu'] = function() {
                called++
                return Promise.resolve(1)
            }
            let l = await lib({ funcs: fs, filterFuncs: filterByToken })
            let r = await raw(l)
            let m = await r.rpc('minu', { p1: 5, p2: 1 }, 'a')
            assertFail(m, FUNC_MSG_FIXED)
            assert.strictEqual(called, 0)
        })

        it('R4: token a呼叫名單內之函數成功, 名單外者失敗; token b之可用函數不受token a影響', async function() {
            let l = await lib({ funcs: makeFuncs(), filterFuncs: filterByToken })
            let r = await raw(l)
            await r.rpc('getFuncs', null, 'a')
            let a1 = await r.rpc('add', { p1: 1, p2: 2 }, 'a')
            assert.strictEqual(a1.output, 3)
            let a2 = await r.rpc('minu', { p1: 5, p2: 1 }, 'a')
            assertFail(a2, FUNC_MSG_FIXED)
            let b1 = await r.rpc('minu', { p1: 5, p2: 1 }, 'b')
            assert.strictEqual(b1.output, 4)
            let b2 = await r.rpc('addHide', { p1: 5, p2: 1 }, 'b')
            assertFail(b2, FUNC_MSG_FIXED)
        })

        it('R4: 傳入filterFuncs者為函數名稱複本, 其就地修改不影響共用名單', async function() {
            let l = await lib({
                funcs: makeFuncs(),
                filterFuncs: (token, funcs) => {
                    if (token === 'wipe') {
                        funcs.splice(0, funcs.length)
                        return Promise.resolve(funcs)
                    }
                    return Promise.resolve(funcs)
                },
            })
            let r = await raw(l)
            let w1 = await r.rpc('getFuncs', null, 'wipe')
            assert.deepStrictEqual(w1.output.funcs, [])
            let o = await r.rpc('getFuncs', null, 'other')
            assert.strictEqual(o.output.funcs.length, N_FUNCS)
            let m = await r.rpc('add', { p1: 1, p2: 2 }, 'other')
            assert.strictEqual(m.output, 3)
        })

        it('R4: filterFuncs每次收到呼叫之token與全部函數名稱', async function() {
            let seen = []
            let l = await lib({
                funcs: { a: () => Promise.resolve(1), b: () => Promise.resolve(2) },
                filterFuncs: (token, funcs) => {
                    seen.push([token, funcs.slice()])
                    return Promise.resolve(funcs)
                },
            })
            let r = await raw(l)
            await r.rpc('getFuncs', null, 't1')
            await r.rpc('a', null, 't2')
            assert.deepStrictEqual(seen, [['t1', ['a', 'b']], ['t2', ['a', 'b']]])
        })

        it('R4: filterFuncs回傳不在opt.funcs內之名稱時不列入名單、亦不可呼叫', async function() {
            let l = await lib({
                funcs: { add: ({ p1, p2 }) => Promise.resolve(p1 + p2) },
                filterFuncs: () => Promise.resolve(['add', 'ghost', 5, null]),
            })
            let r = await raw(l)
            let g = await r.rpc('getFuncs', null)
            assert.deepStrictEqual(g.output.funcs, ['add'])
            let m = await r.rpc('ghost', null)
            assertFail(m, FUNC_MSG_FIXED)
            await assertNoUnhandled()
        })

        it('R4: filterFuncs reject時該次呼叫以固定訊息與reject旗標回覆, 不永懸、不產生未處理rejection', async function() {
            let l = await lib({
                funcs: makeFuncs(),
                filterFuncs: (token) => token === 'bad' ? Promise.reject(new Error('filter down')) : Promise.resolve(['add']),
                funLog: () => {},
            })
            let r = await raw(l)
            let g = await r.rpc('getFuncs', null, 'bad')
            assertFail(g, FILTER_MSG_FIXED)
            let c = await r.rpc('add', { p1: 1, p2: 2 }, 'bad')
            assertFail(c, FILTER_MSG_FIXED)
            let ok = await r.rpc('add', { p1: 1, p2: 2 }, 'good')
            assert.strictEqual(ok.output, 3)
            await assertNoUnhandled()
        })

        let notArr = [['undefined', undefined], ['字串', 'add'], ['物件', { add: true }], ['null', null]]
        notArr.forEach(function([name, v]) {
            it(`R4: filterFuncs回傳${name}(非陣列)時以固定訊息與reject旗標回覆, 不改變共用名單`, async function() {
                let l = await lib({
                    funcs: makeFuncs(),
                    filterFuncs: (token, funcs) => token === 'bad' ? Promise.resolve(v) : Promise.resolve(funcs),
                    funLog: () => {},
                })
                let r = await raw(l)
                let g = await r.rpc('getFuncs', null, 'bad')
                assertFail(g, FILTER_MSG_FIXED)
                let ok = await r.rpc('add', { p1: 1, p2: 2 }, 'good')
                assert.strictEqual(ok.output, 3)
                await assertNoUnhandled()
            })
        })

    })


    describe('R6 伺服器端回覆無法序列化或為undefined(中6, CS12)', function() {

        it('R6: 函數回傳含BigInt者, 以{ err }與reject旗標回覆並保留_id, 不使使用者端永懸', async function() {
            let l = await lib({ funcs: makeFuncs() })
            let r = await raw(l)
            let m = await r.rpc('big', null)
            assert.strictEqual(m.reject, true)
            assert.deepStrictEqual(m.output, { err: 'can not serialize output' }) //固定詞彙, 不回顯原生錯誤訊息(含BigInt字樣)
            assert.deepStrictEqual(Object.keys(m).sort(), ['_id', 'output', 'reject'])
            await assertNoUnhandled()
        })

        it('R6: 函數回傳循環參照者, 以{ err }與reject旗標回覆', async function() {
            let l = await lib({ funcs: makeFuncs() })
            let r = await raw(l)
            let m = await r.rpc('circ', null)
            assert.strictEqual(m.reject, true)
            assert.deepStrictEqual(m.output, { err: 'can not serialize output' }) //原生訊息含構造器與屬性名, 不得外洩
            assert.deepStrictEqual(Object.keys(m).sort(), ['_id', 'output', 'reject'])
            let ok = await r.rpc('add', { p1: 1, p2: 2 })
            assert.strictEqual(ok.output, 3)
            await assertNoUnhandled()
        })

        //_id無法再序列化(可解析而JSON.stringify拋錯)者, 備援回覆亦不可再帶_id; 前提於案內斷言
        let deepIds = [
            ['一般函數', 'add', 'u'],
            ['失敗之函數', 'boom', 'u'],
            ['找不到之函數', 'nonexistent', 'u'],
            ['getFuncs', 'getFuncs', 'u'],
            ['驗證失敗之token', 'add', 'bad'],
        ]
        deepIds.forEach(function([name, func, token]) {
            it(`R6: 請求之_id無法再序列化(${name})時, 回覆不帶_id之固定錯誤恰一則, 不產生未處理rejection, 其後呼叫正常`, async function() {
                let l = await lib({ funcs: makeFuncs(), authenticate: (tk) => tk === 'u' })
                let r = await raw(l)
                let idText = `{"toJSON":0,"d":${'['.repeat(5000)}${']'.repeat(5000)}}`
                assert.throws(() => JSON.stringify(JSON.parse(idText)), RangeError, '前提: 本引擎無法再序列化此_id')
                r.send(`{"token":"${token}","func":"${func}","_id":${idText},"input":{"p1":1,"p2":2}}`)
                let ok = await r.rpc('add', { p1: 2, p2: 3 }, 'u')
                assert.strictEqual(ok.output, 5)
                await waitUntil(() => r.msgs.length >= 2, 'the fallback reply')
                let fb = r.msgs.filter(function(m) {
                    return m._id === undefined
                })
                assert.deepStrictEqual(fb, [{ output: { err: 'can not serialize output' }, reject: true }])
                await assertNoUnhandled()
            })
        })

        it('R6: 回覆送出時socket.io拋錯, 以reason send回報(不含token、輸入與錯誤訊息), 不產生未處理rejection, 其後呼叫正常', async function() {
            let sink = mkSink()
            let l = await lib({ funcs: makeFuncs(), authenticate: () => true, funLog: sink.fn })
            let r = await raw(l)
            let origSend = ServerSocket.prototype.send
            ServerSocket.prototype.send = function() {
                throw new Error('send boom')
            }
            try {
                r.send({ token: 'tk-secret', _id: 'sb', func: 'add', input: { p1: 1, p2: 2 } })
                await sink.waitFor(1)
            }
            finally {
                ServerSocket.prototype.send = origSend
            }
            assert.deepStrictEqual(sink.msgs, [`[${TAG}] send output failed`])
            assert.deepStrictEqual(sink.infos, [{ fn: TAG, reason: 'send', errType: 'Error' }])
            assert.strictEqual(sink.errs[0].message, 'send boom')
            assert.strictEqual(JSON.stringify([sink.msgs, sink.infos]).includes('tk-secret'), false)
            let ok = await r.rpc('add', { p1: 2, p2: 2 })
            assert.strictEqual(ok.output, 4)
            await assertNoUnhandled()
        })

        it('R10: 伺服器端回覆時send只帶一個字串引數(不帶ack回呼), socket.acks不殘留登記', async function() {
            let l = await lib({ funcs: makeFuncs() })
            let r = await raw(l)
            let origSend = ServerSocket.prototype.send
            let calls = []
            let socks = new Set()
            ServerSocket.prototype.send = function(...args) {
                calls.push(args)
                socks.add(this)
                return origSend.apply(this, args)
            }
            try {
                let a = await r.rpc('add', { p1: 1, p2: 2 })
                assert.strictEqual(a.output, 3)
                let b = await r.rpc('notExist', null)
                assertFail(b, FUNC_MSG_FIXED)
            }
            finally {
                ServerSocket.prototype.send = origSend
            }
            assert.strictEqual(calls.length, 2)
            calls.forEach(function(args) {
                assert.strictEqual(args.length, 1)
                assert.strictEqual(typeof args[0], 'string')
            })
            assert.strictEqual(socks.size, 1)
            socks.forEach(function(s) {
                assert.strictEqual(s.acks.size, 0)
            })
            await assertNoUnhandled()
        })

        it('R6: 函數resolve undefined時, 回覆之output為null(JSON會丟掉undefined)', async function() {
            let l = await lib({ funcs: makeFuncs() })
            let r = await raw(l)
            let m = await r.rpc('und', null)
            assert.strictEqual(Object.hasOwn(m, 'output'), true)
            assert.strictEqual(m.output, null)
        })

        let falsy = [['zero', 0], ['nul', null], ['fls', false], ['emp', '']]
        falsy.forEach(function([func, v]) {
            it(`R6: 函數resolve ${JSON.stringify(v)}時, 回覆之output原樣為${JSON.stringify(v)}`, async function() {
                let l = await lib({ funcs: makeFuncs() })
                let r = await raw(l)
                let m = await r.rpc(func, null)
                assert.strictEqual(m.output, v)
                assert.strictEqual(m.reject, undefined)
            })
        })

    })


    describe('R7 port(高7, CS7)', function() {

        it('R7: 省略port時傳給Hapi之port為8080', async function() {
            let l = await lib({ funcs: makeFuncs() })
            assert.strictEqual(l.spy.calls.length, 1)
            assert.strictEqual(l.spy.calls[0].port, 8080)
            assert.strictEqual(l.spy.calls[0].routes.cors, true)
        })

        let okPorts = [['null', null, 8080], ['0(由系統配發)', 0, 0], ['字串"0"', '0', 0], ['數字8081', 8081, 8081], ['字串"8082"', '8082', 8082], ['最小之固定埠1', 1, 1], ['最大值65535', 65535, 65535]]
        okPorts.forEach(function([name, v, expected]) {
            it(`R7: port為${name}時傳給Hapi之port為數字${expected}`, async function() {
                let l = await lib({ funcs: makeFuncs(), port: v })
                assert.strictEqual(l.spy.calls[0].port, expected)
            })
        })

        let badPorts = [
            ['-1', -1], ['65536', 65536], ['70000', 70000], ['Infinity', Infinity], ['NaN', NaN],
            ['字串"0x10"', '0x10'], ['1.5', 1.5], ['字串"abc"', 'abc'], ['空字串', ''], ['true', true], ['false', false],
            ['陣列', []], ['物件', {}], ['BigInt', 8080n],
        ]
        badPorts.forEach(function([name, v]) {
            it(`R7: port為${name}(給了而無效)時reject, 不取預設、不建立伺服器、不同步拋錯`, async function() {
                let spy = spyHapiServer(0)
                let err = null
                try {
                    err = await rejectOf(() => new WComorSocketioServer({ funcs: makeFuncs(), port: v }))
                }
                finally {
                    spy.restore()
                }
                assert.strictEqual(err.message, 'invalid opt.port: must be an integer from 0 to 65535')
                assert.strictEqual(spy.calls.length, 0)
            })
        })

        it('R7: 給了serverHapi時port與host仍檢查, 無效即reject且不掛入該伺服器', async function() {
            let s = Hapi.server({ port: 0, host: HOST })
            extServers.push(s)
            await s.start()
            let rows = [
                [{ port: 'abc' }, 'invalid opt.port: must be an integer from 0 to 65535'],
                [{ host: '' }, 'invalid opt.host: must be a non-empty string'],
            ]
            for (let [o, msg] of rows) {
                let err = await rejectOf(() => new WComorSocketioServer({ serverHapi: s, funcs: makeFuncs(), ...o }))
                assert.strictEqual(err.message, msg)
                assert.strictEqual(s.listener.listeners('upgrade').length, 0)
            }
        })

    })


    describe('R8 錯誤訊息不回顯憑證與輸入(中8, CS15)', function() {

        it('R8: 驗證失敗之訊息為固定詞彙, 不含使用者端傳入之token', async function() {
            let l = await lib({ funcs: makeFuncs(), authenticate: () => Promise.resolve(false) })
            let r = await raw(l)
            let m = await r.rpc('add', null, 'S3CR3T-TOKEN-VALUE')
            assertFail(m, TOKEN_MSG_FIXED)
            assert.strictEqual(JSON.stringify(m.output).includes('S3CR3T'), false)
        })

        it('R8: 找不到函數之訊息為固定詞彙, 不含使用者端傳入之函數名稱', async function() {
            let l = await lib({ funcs: makeFuncs() })
            let r = await raw(l)
            let m = await r.rpc('ghost-fn-XYZ', null)
            assertFail(m, FUNC_MSG_FIXED)
            assert.strictEqual(JSON.stringify(m.output).includes('ghost-fn-XYZ'), false)
        })

    })


    describe('RA opt之讀取(A類: CS8)', function() {

        it('RA: opt.funcs內非函數者不列入函數名單、亦不可呼叫', async function() {
            let l = await lib({ funcs: { add: ({ p1, p2 }) => Promise.resolve(p1 + p2), bad: 123, alsoBad: 'x', nul: null } })
            let r = await raw(l)
            let g = await r.rpc('getFuncs', null)
            assert.deepStrictEqual(g.output.funcs, ['add'])
            let m = await r.rpc('bad', null)
            assertFail(m, FUNC_MSG_FIXED)
            await assertNoUnhandled()
        })

        let badFuncs = [['陣列', ['a', 'b']], ['字串', 'abc'], ['數字', 5], ['函數', () => 1]]
        badFuncs.forEach(function([name, v]) {
            it(`RA: opt.funcs為${name}(非物件)時視為未給, 函數名單為空`, async function() {
                let l = await lib({ funcs: v })
                let r = await raw(l)
                let g = await r.rpc('getFuncs', null)
                assert.deepStrictEqual(g.output.funcs, [])
            })
        })

        it('RA: 未給opt.funcs時函數名單為空, 伺服器仍可連線', async function() {
            let l = await lib({})
            let r = await raw(l)
            let g = await r.rpc('getFuncs', null)
            assert.deepStrictEqual(g.output.funcs, [])
        })

        it('RA: opt.pathPolling為非空字串時socket.io掛於該路徑', async function() {
            let l = await lib({ funcs: makeFuncs(), pathPolling: '/ws-test' })
            let r = await raw(l, { path: '/ws-test' })
            let m = await r.rpc('add', { p1: 1, p2: 2 })
            assert.strictEqual(m.output, 3)
        })

        let badPaths = [
            ['數字', 123], ['物件', {}], ['不以/起首之字串', 'ws-test'], ['不以/起首而以/結尾之字串', 'ws-test/'], ['空白', ' '],

            //解析後即不同於所寫者: 使用者端所請求者不會是此路徑
            ['含?之字串', '/a?b=1'], ['含#之字串', '/a#b'], ['含空白之字串', '/a b'], ['含非ASCII字元之字串', '/中文'], ['含.段之字串', '/a/./b'], ['含..段之字串', '/a/../b'], ['含反斜線之字串', '/a\\b'],
        ]
        badPaths.forEach(function([name, v]) {
            it(`RA: opt.pathPolling為${name}時拒絕, 不改用預設路徑`, async function() {
                await assert.rejects(lib({ funcs: makeFuncs(), pathPolling: v }), { message: 'invalid opt.pathPolling: must be a percent-encoded URL path starting with /' })
            })
        })

        for (let transports of [['polling'], ['websocket']]) {
            it(`RA: opt.pathPolling與使用者端之path皆以百分比編碼書寫者, 連得上並可呼叫: ${transports[0]}`, async function() {
                let path = '/%E4%B8%AD%20%23'
                let l = await lib({ funcs: makeFuncs(), pathPolling: path })
                let pm = new WComorSocketioClient({ url: l.url, ioSettings: { reconnection: false, transports, path } })
                let wo = await pm
                assert.strictEqual(await wo.add({ p1: 1, p2: 2 }), 3)
                await pm.close()
            })
        }

        let noPaths = [['undefined', undefined], ['null', null], ['空字串', '']]
        noPaths.forEach(function([name, v]) {
            it(`RA: opt.pathPolling為${name}時取預設路徑/socket.io`, async function() {
                let l = await lib({ funcs: makeFuncs(), pathPolling: v })
                let r = await raw(l)
                let m = await r.rpc('add', { p1: 1, p2: 2 })
                assert.strictEqual(m.output, 3)
            })
        })

        it('RA: onClientChange於連線與斷線時被呼叫, 傳入(clients, opt), opt為呼叫端之物件', async function() {
            let calls = []
            let opt = {
                funcs: makeFuncs(),
                onClientChange: function(clients, o) {
                    calls.push([clients.length, o])
                },
            }
            let l = await lib(opt)
            let r = await raw(l)
            await waitUntil(() => calls.length >= 1, 'connect callback')
            assert.strictEqual(calls[0][0], 1)
            assert.strictEqual(calls[0][1], opt)
            r.close()
            await waitUntil(() => calls.length >= 2, 'disconnect callback')
            assert.strictEqual(calls[1][0], 0)
            assert.strictEqual(calls[1][1], opt)
        })

        it('RA: onClientChange為非函數時視為未給, 不影響連線', async function() {
            let l = await lib({ funcs: makeFuncs(), onClientChange: 'x' })
            let r = await raw(l)
            let m = await r.rpc('add', { p1: 1, p2: 2 })
            assert.strictEqual(m.output, 3)
        })

        let optBad = [['陣列', []], ['字串', 'x'], ['函數', function() {}], ['數字', 5], ['true', true], ['Map', new Map()], ['類別實例', new (class Foo {})()]]
        optBad.forEach(function([name, v]) {
            it(`RA: opt為${name}(非一般物件)時reject, 不同步拋錯`, async function() {
                let err = await rejectOf(() => new WComorSocketioServer(v))
                assert.strictEqual(err.message, 'invalid opt: must be a readable object')
            })
        })

        //dspec V4: undefined、null視為未給, 各鍵取預設(改前: 拋invalid opt)
        let optAbsent = [['未給(無引數)', []], ['undefined', [undefined]], ['null', [null]]]
        optAbsent.forEach(function([name, args]) {
            it(`RA: opt為${name}時視為未給, 各鍵取預設(port 8080、函數名單為空、不驗證), 可連線`, async function() {
                let spy = spyHapiServer(0)
                let pm = null
                try {
                    pm = new WComorSocketioServer(...args)
                }
                finally {
                    spy.restore()
                }
                let srv = await pm
                libs.push({ stop: srv.close })
                assert.strictEqual(spy.calls.length, 1)
                assert.strictEqual(spy.calls[0].port, 8080)
                assert.strictEqual(Object.hasOwn(spy.calls[0], 'host'), false, '未給host者不傳給hapi')
                let r = await raw({ url: `http://${HOST}:${srv.port}` })
                let g = await r.rpc('getFuncs', null)
                assert.deepStrictEqual(g.output, { sys: 'sys', funcs: [] })
                await assertNoUnhandled()
            })
        })

        it('RA: opt為原型為null之物件時視為一般物件, 可建立並呼叫', async function() {
            let o = Object.create(null)
            o.funcs = makeFuncs()
            let l = await lib(o)
            let r = await raw(l)
            let m = await r.rpc('add', { p1: 1, p2: 2 })
            assert.strictEqual(m.output, 3)
        })

        let revoked = Proxy.revocable({}, {})
        revoked.revoke()
        it('RA: opt為已撤銷之Proxy時reject(不因讀取而崩潰)', async function() {
            let err = await rejectOf(() => new WComorSocketioServer(revoked.proxy))
            assert.strictEqual(err.message, 'invalid opt: must be a readable object')
        })

        //RP4(與w-comor-hapi對齊): authenticate與filterFuncs給了而非函數者拒絕, 訊息固定、不含傳入之值(K3例外: 取預設會變成不驗證或不過濾)
        let strictKeys = [['authenticate', 'a function'], ['filterFuncs', 'a function']]
        strictKeys.forEach(function([key, desc]) {
            let vals = [['字串', 'x'], ['物件', {}], ['true', true], ['數字', 5], ['false', false], ['0', 0], ['空字串', ''], ['陣列', []], ['類別實例', new (class Foo {})()]]
            vals.forEach(function([name, v]) {
                it(`RA: opt.${key}為${name}(給了而非函數)時reject, 不靜默放行`, async function() {
                    let err = await rejectOf(() => new WComorSocketioServer({ funcs: makeFuncs(), [key]: v }))
                    assert.strictEqual(err.message, `invalid opt.${key}: must be ${desc}`)
                })
            })
            it(`RA: opt.${key}之拒絕訊息固定, 不含傳入之值; 拒絕時不建立hapi伺服器、不綁埠`, async function() {
                let spy = spyHapiServer(0)
                let err = null
                try {
                    err = await rejectOf(() => new WComorSocketioServer({ funcs: makeFuncs(), [key]: 'SECRET-VALUE-9876' }))
                }
                finally {
                    spy.restore()
                }
                assert.strictEqual(err instanceof Error, true)
                assert.strictEqual(err.message, `invalid opt.${key}: must be ${desc}`)
                assert.strictEqual(spy.calls.length, 0)
            })
            it(`RA: opt.${key}為null時視為未給`, async function() {
                let l = await lib({ funcs: makeFuncs(), [key]: null })
                let r = await raw(l)
                let m = await r.rpc('add', { p1: 1, p2: 2 })
                assert.strictEqual(m.output, 3)
            })
            it(`RA: opt.${key}為undefined(明給)時視為未給`, async function() {
                let l = await lib({ funcs: makeFuncs(), [key]: undefined })
                let r = await raw(l)
                let m = await r.rpc('add', { p1: 1, p2: 2 })
                assert.strictEqual(m.output, 3)
            })
        })

        //listener須有listen(socket.io據以判定是否為http伺服器, 沒有者不會掛上)與listeners, 且須有start與ext
        let start = () => {}
        let ext = () => {}
        let fn = () => []
        let good = { listen: fn, listeners: fn }
        let badServers = [
            ['空物件', {}], ['缺listener', { start, ext }], ['缺start', { ext, listener: good }], ['缺ext', { start, listener: good }],
            ['listener為空物件', { start, ext, listener: {} }], ['listener為true', { start, ext, listener: true }], ['listener為null', { start, ext, listener: null }],
            ['listener為字串', { start, ext, listener: 'x' }], ['listener為函數', { start, ext, listener: () => {} }],
            ['listener只有listen', { start, ext, listener: { listen: fn } }], ['listener只有listeners', { start, ext, listener: { listeners: fn } }],
            ['字串', 'x'], ['true', true], ['函數', Object.assign(() => {}, { start, ext, listener: good })],
        ]
        badServers.forEach(function([name, v]) {
            it(`RA: opt.serverHapi為${name}(給了而非hapi伺服器)時reject, 不改為自建伺服器`, async function() {
                let spy = spyHapiServer(0)
                let err = null
                try {
                    err = await rejectOf(() => new WComorSocketioServer({ funcs: makeFuncs(), serverHapi: v }))
                }
                finally {
                    spy.restore()
                }
                assert.strictEqual(err.message, 'invalid opt.serverHapi: must be a hapi server')
                assert.strictEqual(spy.calls.length, 0)
            })
        })

        it('RA: opt.serverHapi之存取器讀取即拋錯者, 以同一固定訊息reject(不含其所拋之文字), 不改為自建伺服器, 不輸出診斷', async function() {
            let spy = spyHapiServer(0)
            let sink = mkSink()
            let err = null
            try {
                err = await rejectOf(() => new WComorSocketioServer({
                    funcs: makeFuncs(),
                    get serverHapi() {
                        throw new Error('SECRET-VALUE-9876')
                    },
                    funLog: sink.fn,
                }))
            }
            finally {
                spy.restore()
            }
            assert.strictEqual(err instanceof Error, true)
            assert.strictEqual(err.message, 'invalid opt.serverHapi: must be a hapi server')
            assert.strictEqual(spy.calls.length, 0)
            assert.deepStrictEqual(sink.msgs, [])
        })

        let falsyServers = [['false', false], ['0', 0], ['空字串', ''], ['null', null]]
        falsyServers.forEach(function([name, v]) {
            it(`RA: opt.serverHapi為${name}(假值)時視為未給, 自建伺服器`, async function() {
                let l = await lib({ funcs: makeFuncs(), serverHapi: v })
                assert.strictEqual(l.spy.calls.length, 1)
            })
        })

    })


    describe('RD opt無效值之debug警告(輸入參數之檢測機制)', function() {

        beforeEach(function() {
            getOptReader.resetWarned() //警告每行程每鍵只一次, 測試前重設
        })

        after(function() {
            getOptReader.resetWarned()
        })

        let cases = [
            ['onClientChange', 'SECRET-VALUE', 'a function', 'none'],
            ['funcs', 'SECRET-VALUE', 'a plain object', 'none'],
            ['checkTimeoutMs', 'SECRET-VALUE', 'an integer from 1 to 2147483647', '10000'],
            ['maxMessageBytes', 'SECRET-VALUE', 'an integer from 1 to 2147483647', '1000000'],
        ]
        cases.forEach(function([key, v, desc, defDesc]) {
            it(`RD: debug為true時${key}無效之警告為固定詞彙(含預設值描述), 不含傳入之值`, async function() {
                let sink = mkSink()
                await lib({
                    funcs: makeFuncs(),
                    authenticate: () => true,
                    debug: true,
                    funLog: sink.fn,
                    [key]: v,
                })
                assert.deepStrictEqual(sink.msgs, [`[${TAG}] invalid opt.${key}: must be ${desc}, using default ${defDesc}`])
                assert.deepStrictEqual(sink.infos, [{ fn: TAG, reason: 'invalid', key }])
            })
        })

        it('RD: debug為true時未宣告之鍵(如拼錯之authentication、filterFunc)以固定詞彙提示, 本套件宣告之各鍵皆不提示', async function() {
            let sink = mkSink()
            await lib({
                port: 0,
                host: HOST,
                serverHapi: null,
                pathPolling: '/x',
                authenticate: () => true,
                filterFuncs: (token, funcs) => funcs,
                checkTimeoutMs: 1000,
                funcs: makeFuncs(),
                maxMessageBytes: 1000,
                onClientChange: () => {},
                debug: true,
                funLog: sink.fn,
                logDetail: false,
                authentication: () => true,
                filterFunc: () => [],
            })
            assert.deepStrictEqual(sink.msgs.slice().sort(), [`[${TAG}] invalid opt.authentication: unknown option, ignored`, `[${TAG}] invalid opt.filterFunc: unknown option, ignored`])
            assert.deepStrictEqual(sink.infos.map((v) => v.reason), ['unknown', 'unknown'])
        })

        it('RD: debug未給或非true時不警告', async function() {
            let sink = mkSink()
            let o = { authenticate: () => true, checkTimeoutMs: 'x', onClientChange: 'x', authentication: 1, funLog: sink.fn }
            await lib(o)
            await lib({ ...o, debug: 'true' })
            assert.deepStrictEqual(sink.msgs, [])
        })

    })


    describe('RN8 外部hapi伺服器(N8)', function() {

        it('RN8: 外部hapi伺服器已啟動時, 本服務掛上socket.io且不影響其運作', async function() {
            let s = Hapi.server({ port: 0, host: HOST })
            extServers.push(s)
            await s.start()
            let t0 = s.info.started
            let srv = await new WComorSocketioServer({ serverHapi: s, funcs: makeFuncs() })
            assert.strictEqual(srv.port, s.info.port)
            let r = await openRaw(`http://${HOST}:${srv.port}`)
            raws.push(r)
            let m = await r.rpc('add', { p1: 1, p2: 2 })
            assert.strictEqual(m.output, 3)
            assert.strictEqual(s.info.started, t0)
            await assertNoUnhandled() //已啟動者再start為無作用, 不得產生未處理rejection
        })

        it('RN8: 外部hapi伺服器尚未啟動時, 本服務代為啟動(既有行為)', async function() {
            let s = Hapi.server({ port: 0, host: HOST })
            extServers.push(s)
            assert.strictEqual(s.listener.listening, false)
            let srv = await new WComorSocketioServer({ serverHapi: s, funcs: makeFuncs() })
            assert.strictEqual(s.listener.listening, true)
            assert.strictEqual(srv.port, s.info.port)
            let r = await openRaw(`http://${HOST}:${srv.port}`)
            raws.push(r)
            let m = await r.rpc('add', { p1: 1, p2: 2 })
            assert.strictEqual(m.output, 3)
            await assertNoUnhandled()
        })

        it('RN8: 外部hapi伺服器不加入任何route', async function() {
            let s = Hapi.server({ port: 0, host: HOST })
            extServers.push(s)
            await s.start()
            await new WComorSocketioServer({ serverHapi: s, funcs: makeFuncs() })
            assert.strictEqual(s.table().length, 0)
            await assertNoUnhandled()
        })

    })


    describe('RP 啟動失敗之reject與onClientChange失敗之回報出口(規則帳本R12)', function() {

        let secret = 'SECRET-runtime-text'
        let infoOf = (errType, errCode) => ({ fn: TAG, reason: 'onClientChange', errType, ...(errCode === undefined ? {} : { errCode }) })

        //newErr, 帶code之錯誤(訊息含祕密字串, 回報不得帶出)
        function newErr(Cls, code) {
            let e = new Cls(secret)
            if (code !== undefined) {
                e.code = code
            }
            return e
        }

        //throwIt, 拋出任意值(含非Error)
        function throwIt(v) {
            throw v
        }

        describe('啟動失敗', function() {

            it('RP: 內建伺服器之埠被占用(真實hapi): 以原錯誤reject(保留code), 不另回報, 其他伺服器照常服務', async function() {
                let busy = await occupyPort()
                let sink = mkSink()
                let wn = mockWarn()
                let err = null
                try {
                    err = await rejectOf(() => new WComorSocketioServer({ port: busy.port, host: HOST, funLog: sink.fn, funcs: makeFuncs() }))
                }
                finally {
                    wn.restore()
                    await busy.close()
                }
                assert.strictEqual(err.code, 'EADDRINUSE')
                assert.deepStrictEqual(sink.msgs, [NOAUTH_MSG], '選項有效而監聽失敗者仍有一次未設驗證之提示, 此外不回報')
                assert.deepStrictEqual(wn.msgs, [])
                await assertNoUnhandled()

                //另一個伺服器照常啟動與服務
                let l = await lib({ funcs: makeFuncs() })
                let r = await raw(l)
                let m = await r.rpc('add', { p1: 2, p2: 3 })
                assert.strictEqual(m.output, 5)
            })

            //各失敗階段與拒絕值之形狀: 拒絕值即原值(同一參考)
            let causes = [
                ['start拒絕為TypeError', { startError: newErr(TypeError) }],
                ['start拒絕為帶code之Error', { startError: newErr(Error, 'EACCES') }],
                ['start拒絕為字串', { startError: secret }],
                ['start拒絕為一般物件', { startError: { message: secret } }],
                ['start拒絕為null', { startError: null }],
                ['start拒絕為undefined', { startError: undefined }],
            ]
            causes.forEach(function([title, cfg]) {
                it(`RP: ${title}: 以原值reject, 不另回報, 並先卸下已掛上之服務`, async function() {
                    let fk = fakeHapiServer(cfg)
                    let sink = mkSink()
                    let err = null
                    try {
                        err = await rejectOf(() => new WComorSocketioServer({ authenticate: () => true, funLog: sink.fn }))
                    }
                    finally {
                        fk.restore()
                    }
                    assert.strictEqual(err, Object.values(cfg)[0])
                    assert.deepStrictEqual(sink.msgs, [])
                    assert.strictEqual(fk.servers[0].listener.listeners('upgrade').length, 0)
                    await assertNoUnhandled()
                })
            })

            it('RP: 外部hapi伺服器(opt.serverHapi)之start拒絕亦以原錯誤reject, 不另回報', async function() {
                let startError = newErr(Error, 'EADDRINUSE')
                let ext = fakeExternalHapi({ startError })
                let sink = mkSink()
                let err = await rejectOf(() => new WComorSocketioServer({ serverHapi: ext, authenticate: () => true, funLog: sink.fn }))
                assert.strictEqual(err, startError)
                assert.deepStrictEqual(sink.msgs, [])
                await assertNoUnhandled()
            })

            it('RP: 啟動成功不回報(無論funLog或console.warn), resolve為{ port, close }; 已啟動之外部hapi伺服器亦然', async function() {
                let sink = mkSink()
                let wn = mockWarn()
                try {
                    let fk = fakeHapiServer()
                    let srv = null
                    try {
                        srv = await new WComorSocketioServer({ authenticate: () => true, funLog: sink.fn })
                    }
                    finally {
                        fk.restore()
                    }
                    assert.strictEqual(fk.servers[0].started, true)
                    assert.deepStrictEqual(Object.keys(srv).sort(), ['close', 'port'])
                    assert.strictEqual(srv.port, 12345)
                    let s = Hapi.server({ port: 0, host: HOST })
                    extServers.push(s)
                    await s.start()
                    let srv2 = await new WComorSocketioServer({ serverHapi: s, authenticate: () => true, funLog: sink.fn })
                    assert.strictEqual(srv2.port, s.info.port)
                }
                finally {
                    wn.restore()
                }
                assert.deepStrictEqual(sink.msgs, [])
                assert.deepStrictEqual(wn.msgs, [])
                await assertNoUnhandled()
            })

        })

        describe('onClientChange失敗(reason: onClientChange)', function() {

            it('RP: onClientChange於連線與斷線時拋錯: 呼叫照常成功、各次失敗各回報一次、不影響連線數之記錄、不成為未處理rejection', async function() {
                let sink = mkSink()
                let lens = []
                let l = await lib({
                    funcs: makeFuncs(),
                    authenticate: () => true,
                    funLog: sink.fn,
                    onClientChange: function(clients) {
                        lens.push(clients.length)
                        throw newErr(TypeError)
                    },
                })
                let ra = await raw(l)
                let m = await ra.rpc('add', { p1: 1, p2: 2 })
                assert.strictEqual(m.output, 3, '拋錯之監聽函數不得使請求無回覆')
                let rb = await raw(l)
                let mb = await rb.rpc('add', { p1: 3, p2: 4 })
                assert.strictEqual(mb.output, 7)
                await sink.waitFor(2)
                ra.close()
                await sink.waitFor(3)
                rb.close()
                await sink.waitFor(4)
                assert.deepStrictEqual(lens, [1, 2, 1, 0], '失敗不得影響連線數之記錄')
                assert.deepStrictEqual(sink.msgs, Array(4).fill(`[${TAG}] onClientChange failed`))
                assert.deepStrictEqual(sink.infos, Array(4).fill(infoOf('TypeError')))
                assert.deepStrictEqual(sink.errs.map((v) => v.message), Array(4).fill(secret))
                await assertNoUnhandled()
            })

            it('RP: onClientChange拋出或回傳之各形狀失敗: 第1、2引數只有固定詞彙、錯誤類別與允許之代碼, 不含錯誤訊息, 不成為未處理rejection', async function() {
                let sink = mkSink()
                let plain = { message: secret }
                let fails = [
                    [() => throwIt(newErr(TypeError)), infoOf('TypeError')],
                    [() => Promise.reject(newErr(RangeError)), infoOf('RangeError')],
                    [async () => throwIt(newErr(Error, 'ECONNRESET')), infoOf('Error', 'ECONNRESET')],
                    [() => Promise.reject(secret), infoOf('string')],
                    [() => Promise.reject(null), infoOf('null')],
                    [() => throwIt(plain), infoOf('object')],
                ]
                let n = 0
                let l = await lib({
                    funcs: makeFuncs(),
                    authenticate: () => true,
                    funLog: sink.fn,
                    onClientChange: function() {
                        return fails[n++][0]()
                    },
                })
                let rs = []
                for (let i = 0; i < 3; i++) {
                    rs.push(await raw(l))
                    await sink.waitFor(i + 1)
                }
                for (let i = 0; i < 3; i++) {
                    rs[i].close()
                    await sink.waitFor(4 + i)
                }
                assert.deepStrictEqual(sink.msgs, Array(6).fill(`[${TAG}] onClientChange failed`))
                assert.deepStrictEqual(sink.infos, fails.map((f) => f[1]))
                assert.deepStrictEqual(sink.counts, Array(6).fill(3))
                assert.strictEqual(JSON.stringify([sink.msgs, sink.infos]).includes(secret), false, '第1、2引數不得帶出錯誤訊息')
                await assertNoUnhandled()
            })

            it('RP: onClientChange未失敗(無論回傳何值)不回報', async function() {
                let sink = mkSink()
                let wn = mockWarn()
                let rets = [undefined, 5, 'x', {}, Promise.resolve(1), { then: (res) => res(1) }]
                let n = 0
                try {
                    let l = await lib({
                        funcs: makeFuncs(),
                        authenticate: () => true,
                        funLog: sink.fn,
                        onClientChange: function() {
                            return rets[n++]
                        },
                    })
                    let rs = []
                    for (let i = 0; i < 3; i++) {
                        rs.push(await raw(l))
                        await waitUntil(() => n === i + 1, 'connect callback')
                    }
                    for (let i = 0; i < 3; i++) {
                        rs[i].close()
                        await waitUntil(() => n === 4 + i, 'disconnect callback')
                    }
                    await yieldLoop()
                }
                finally {
                    wn.restore()
                }
                assert.strictEqual(n, 6)
                assert.deepStrictEqual(sink.msgs, [])
                assert.deepStrictEqual(wn.msgs, [])
                await assertNoUnhandled()
            })

            it('RP: 未給可用之funLog時回報走console.warn(非函數之funLog不採用)', async function() {
                for (let funLog of [undefined, 5, null, 'x']) {
                    let wn = mockWarn()
                    try {
                        let l = await lib({
                            funcs: makeFuncs(),
                            authenticate: () => true,
                            funLog,
                            onClientChange: () => throwIt(newErr(TypeError)),
                        })
                        let r = await raw(l)
                        await wn.waitFor(1)
                        r.close()
                        await wn.waitFor(2)
                    }
                    finally {
                        wn.restore()
                    }
                    assert.deepStrictEqual(wn.msgs, Array(2).fill(`[${TAG}] onClientChange failed`), `funLog ${String(funLog)}`)
                    assert.deepStrictEqual(wn.infos, Array(2).fill(infoOf('TypeError')))
                    assert.deepStrictEqual(wn.counts, [2, 2])
                }
                await assertNoUnhandled()
            })

            it('RP: funLog拋錯或回傳被拒絕之Promise時, 呼叫仍成功且不成為未處理rejection', async function() {
                let wraps = [
                    (f) => function(m, i) {
                        f(m, i)
                        throw newErr(Error)
                    },
                    (f) => async function(m, i) {
                        f(m, i)
                        throw newErr(Error)
                    },
                ]
                for (let wrap of wraps) {
                    let sink = mkSink()
                    let l = await lib({
                        funcs: makeFuncs(),
                        authenticate: () => true,
                        funLog: wrap(sink.fn),
                        onClientChange: () => throwIt(newErr(TypeError)),
                    })
                    let r = await raw(l)
                    await sink.waitFor(1)
                    let m = await r.rpc('add', { p1: 1, p2: 2 })
                    assert.strictEqual(m.output, 3)
                }
                await assertNoUnhandled()
            })

        })

    })


    //callBoth, 同一函數以原生使用者端(取回覆之原始字串, 即連線上實際送出者)與本套件使用者端(取呼叫之Promise結果)各呼叫一次
    async function callBoth(l, func) {
        let r = await raw(l)
        let m = await r.rpc(func, null)
        let wire = r.raws.join('')
        let pm = new WComorSocketioClient({ url: l.url, ioSettings: { reconnection: false } })
        let wo = await pm
        let s = await Promise.race([
            wo[func](null).then(
                (v) => ({ state: 'resolved', v }),
                (e) => ({ state: 'rejected', e }),
            ),
            new Promise((resolve) => setTimeout(() => resolve({ state: 'pending' }), 15000).unref()), //上限僅防懸置
        ])
        await pm.close()
        return { m, wire, s }
    }


    //assertNoLeak, 回覆之原始字串不含憑證原文、函數原始碼、stack
    function assertNoLeak(wire) {
        for (let t of ['pa55word', 'SRC-MARK', 'STACK-MARK', '"stack"', '\\n    at ']) {
            assert.strictEqual(wire.includes(t), false, `wire含${t}: ${wire}`)
        }
    }


    describe('R14 函數拋錯或拒絕時之回覆以cvErr產生(不含憑證、函數原始碼、stack)', function() {

        //thrownSource, 原始碼含SRC-MARK, 供驗證不送出函數原始碼
        function thrownSource() {
            /* SRC-MARK */
            return 1
        }

        let withStack = (e) => {
            e.stack = 'STACK-MARK\n    at secret (file:1:1)'
            return e
        }
        let withProps = (msg, props) => withStack(Object.assign(new Error(msg), props))
        let CRED = 'connect mongodb://user:pa55word@db.local/x'
        let MASKED = 'connect mongodb://***@db.local/x'

        //列: [案名, 函數丟出之值, 回覆之output]; 預期值為規格(任務表列)與wsemi cvErr之JSDoc規則
        let rows = [
            //表列: 函數
            ['函數', thrownSource, { err: '[Function]' }],
            ['類別', class K {
                m() {
                    return 'SRC-MARK'
                }
            }, { err: '[Function]' }],
            ['message為函數之物件', { message: thrownSource }, { err: '[Function]' }],
            //表列: 含憑證之訊息
            ['含憑證之Error', withStack(new Error(CRED)), { err: MASKED, name: 'Error' }],
            ['含憑證之字串', CRED, { err: MASKED }],
            ['含憑證之message物件', { message: CRED }, { err: MASKED }],
            ['含憑證之code', withProps('c', { code: CRED }), { err: 'c', name: 'Error', code: MASKED }],
            ['鍵名為password之物件', { password: 'pa55word' }, { err: '{"password":"***"}' }],
            //表列: 帶字串message之非錯誤物件
            ['帶字串message之非錯誤物件', { message: 'm', code: 'E1' }, { err: 'm' }],
            //表列: 無效之code
            ['code為空字串', withProps('x', { code: '' }), { err: 'x', name: 'Error' }],
            ['code為NaN', withProps('x', { code: NaN }), { err: 'x', name: 'Error' }],
            ['code為Infinity', withProps('x', { code: Infinity }), { err: 'x', name: 'Error' }],
            //表列: 他realm之錯誤
            ['他realm之RangeError', vm.runInNewContext('new RangeError("rv")'), { err: 'rv', name: 'RangeError' }],
            //表列: 其餘不變(Error、字串、一般物件、undefined、null、BigInt、Symbol另見R2)
            ['帶code 0之Error', withProps('z', { code: 0 }), { err: 'z', name: 'Error', code: 0 }],
            ['帶code字串之子類別錯誤', withStack(Object.assign(new (class MyErr extends Error {})('s'), { code: 'E_SUB' })), { err: 's', name: 'Error', code: 'E_SUB' }],
            ['數字5', 5, { err: '5' }],
            ['數字0', 0, { err: '0' }],
            ['true', true, { err: 'true' }],
            ['false', false, { err: 'false' }],
            ['陣列', [1, 2], { err: '[1,2]' }],
            ['類別實例', new (class Foo {
                constructor() {
                    this.a = 1
                }
            })(), { err: '{"a":1}' }],
            //cvErr之其餘行為(任務表未列而與改前不同者, 見README行為變更)
            ['name為空字串之Error', Object.assign(new Error('nm'), { name: '' }), { err: 'nm' }],
            ['name非字串之Error', Object.assign(new Error('nn'), { name: 5 }), { err: 'nn' }],
            ['message非字串之Error', Object.assign(new Error('a'), { message: 5 }), { err: 'Error', name: 'Error' }],
            ['message與name皆空之Error', Object.assign(new Error(''), { name: '' }), { err: 'unknown error' }],
            ['空字串', '', { err: 'unknown error' }],
            ['NaN', NaN, { err: 'NaN' }],
            ['Infinity', Infinity, { err: 'Infinity' }],
            ['message為空字串之物件', { message: '', code: 'E1' }, { err: 'unknown error' }],
            ['message為數字之物件', { message: 7 }, { err: '7' }],
            ['message為null之物件', { message: null }, { err: 'null' }],
            ['只有cause之物件', { cause: new Error('why') }, { err: '{}' }],
            ['巢狀BigInt之物件', { v: 10n }, { err: '{"v":"10"}' }],
            ['深層物件', { a: { b: { c: { d: { e: { f: { g: 1 } } } } } } }, { err: '{"a":{"b":{"c":{"d":{"e":{"f":"[Deep]"}}}}}}' }],
            ['Date', new Date(Date.UTC(2020, 0, 2, 3, 4, 5)), { err: '2020-01-02T03:04:05.000Z' }],
            ['RegExp', /ab/g, { err: '/ab/g' }],
            ['Map', new Map([['k', 1]]), { err: '[object Map]' }],
            ['Set', new Set([1]), { err: '[object Set]' }],
            ['Buffer', Buffer.from('hi'), { err: '[Binary 2 bytes]' }],
            ['toJSON回傳undefined之物件', { toJSON: () => undefined }, { err: 'unknown error' }],
            ['toJSON回傳字串之物件', { toJSON: () => 'J' }, { err: 'J' }],
        ]

        rows.forEach(function([name, thrown, out]) {
            it(`R14: 函數拒絕${name}時回覆之output為${JSON.stringify(out)}, 使用者端以該err reject, 不含憑證、原始碼、stack`, async function() {
                let l = await lib({ funcs: { boom: () => Promise.reject(thrown) } })
                let { m, wire, s } = await callBoth(l, 'boom')
                assert.deepStrictEqual(m.output, out)
                assert.strictEqual(m.reject, true)
                assert.strictEqual(s.state, 'rejected')
                assert.strictEqual(s.e.code, 'W_COMOR_REMOTE_ERROR')
                assert.strictEqual(s.e.message, out.err)
                assert.strictEqual(s.e.remoteName, out.name)
                assert.strictEqual(s.e.remoteCode, out.code)
                assertNoLeak(wire)
                await assertNoUnhandled()
            })
        })

        it('R14: 函數同步拋出函數時, 回覆為{ err: \'[Function]\' }', async function() {
            let l = await lib({
                funcs: {
                    boom: () => {
                        throw thrownSource
                    },
                },
            })
            let { m, wire } = await callBoth(l, 'boom')
            assert.deepStrictEqual(m.output, { err: '[Function]' })
            assertNoLeak(wire)
            await assertNoUnhandled()
        })

        it('R14: filterFuncs拒絕含憑證之錯誤時, getFuncs與呼叫之回覆原文只有固定訊息, 不含錯誤文字', async function() {
            let l = await lib({
                funcs: makeFuncs(),
                filterFuncs: () => Promise.reject(withProps(`FILTER-MARK ${CRED}`, { code: 'E_MARK' })),
                funLog: () => {},
            })
            let r = await raw(l)
            assertFail(await r.rpc('getFuncs', null), FILTER_MSG_FIXED)
            assertFail(await r.rpc('add', { p1: 1, p2: 2 }), FILTER_MSG_FIXED)
            assertNoLeak(r.raws.join(''))
            assert.strictEqual(/MARK|mongodb|name|code/.test(r.raws.join('')), false)
            await assertNoUnhandled()
        })

    })


    describe('R15 函數輸出無法傳輸時回可辨識之拒絕, 使用者端不懸置', function() {

        let OUT = { err: 'can not serialize output' }

        //列: [案名, 函數回傳之值]; 改前: 函數、Symbol、toJSON回傳undefined者回覆缺output鍵而使用者端永遠等待
        let rows = [
            ['函數', () => 'SRC-MARK'],
            ['類別', class K {
                m() {
                    return 'SRC-MARK'
                }
            }],
            ['Symbol', Symbol('s')],
            ['toJSON回傳undefined之物件', { toJSON: () => undefined }],
            ['toJSON回傳函數之物件', { toJSON: () => () => 'SRC-MARK' }],
            ['BigInt', 10n],
            ['含BigInt之物件', { n: 10n }],
            ['循環參照', (() => {
                let o = {}
                o.self = o
                return o
            })()],
            ['toJSON拋錯之物件', {
                toJSON: () => {
                    throw new Error('toJSON boom')
                },
            }],
        ]

        rows.forEach(function([name, v]) {
            it(`R15: 函數回傳${name}時回覆{ err: 'can not serialize output' }與reject旗標, 使用者端reject而不懸置`, async function() {
                let l = await lib({ funcs: { out: () => Promise.resolve(v) } })
                let { m, wire, s } = await callBoth(l, 'out')
                assert.deepStrictEqual(m.output, OUT)
                assert.strictEqual(m.reject, true)
                assert.strictEqual(s.state, 'rejected', `state=${s.state}`)
                assert.strictEqual(s.e.code, 'W_COMOR_REMOTE_ERROR')
                assert.strictEqual(s.e.message, 'can not serialize output')
                assert.strictEqual(s.e.remoteName, undefined)
                assert.strictEqual(s.e.remoteCode, undefined)
                assertNoLeak(wire)
                await assertNoUnhandled()
            })
        })

        //列: [案名, 函數回傳之值, 回覆之output]; 可傳輸者原樣(undefined轉null, 改前亦同)
        let kept = [
            ['undefined', undefined, null],
            ['null', null, null],
            ['含函數屬性之物件', { a: 1, f: () => 1 }, { a: 1 }],
            ['陣列內含函數', [1, () => 1], [1, null]],
            ['toJSON回傳值之物件', { toJSON: () => 'J' }, 'J'],
            ['toJSON回傳null之物件', { toJSON: () => null }, null],
            ['toJSON回傳false之物件', { toJSON: () => false }, false],
            ['Date', new Date(Date.UTC(2020, 0, 2, 3, 4, 5)), '2020-01-02T03:04:05.000Z'],
            ['NaN', NaN, null],
            ['0', 0, 0],
            ['空字串', '', ''],
        ]
        kept.forEach(function([name, v, out]) {
            it(`R15: 函數回傳${name}時回覆之output為${JSON.stringify(out)}且不帶reject, 使用者端resolve`, async function() {
                let l = await lib({ funcs: { out: () => Promise.resolve(v) } })
                let { m, s } = await callBoth(l, 'out')
                assert.strictEqual(Object.hasOwn(m, 'output'), true)
                assert.deepStrictEqual(m.output, out)
                assert.strictEqual(Object.hasOwn(m, 'reject'), false)
                assert.strictEqual(s.state, 'resolved')
                assert.deepStrictEqual(s.v, out)
                await assertNoUnhandled()
            })
        })

        it('R15: 一般物件(無toJSON)之回傳值原樣交傳輸層, 本套件不另行序列化', async function() {
            //任務表列「其餘不變」: 只有函數、Symbol、toJSON者需預先判定, 其餘回傳值僅由傳輸層序列化
            let marker = { a: 1 }
            let n = 0
            let orig = JSON.stringify
            let l = await lib({ funcs: { out: () => Promise.resolve(marker) } })
            JSON.stringify = function(v, ...args) {
                if (v === marker) {
                    n++
                }
                return orig.call(this, v, ...args)
            }
            try {
                let { m, s } = await callBoth(l, 'out')
                assert.deepStrictEqual(m.output, { a: 1 })
                assert.strictEqual(s.state, 'resolved')
            }
            finally {
                JSON.stringify = orig
            }
            assert.strictEqual(n, 0)
            await assertNoUnhandled()
        })

        it('R15: 無法傳輸之回覆後, 同一連線之其後呼叫仍正常', async function() {
            let l = await lib({ funcs: { out: () => Promise.resolve(() => 1), add: ({ p1, p2 }) => Promise.resolve(p1 + p2) } })
            let r = await raw(l)
            let m1 = await r.rpc('out', null)
            let m2 = await r.rpc('add', { p1: 1, p2: 2 })
            assert.deepStrictEqual(m1.output, OUT)
            assert.strictEqual(m2.output, 3)
            assert.strictEqual(m2.reject, undefined)
            await assertNoUnhandled()
        })

    })


    describe('REG 合法呼叫之行為不變', function() {

        it('REG: 巢狀函數名稱、多連線、filterFuncs隱藏與呼叫', async function() {
            let l = await lib({
                funcs: makeFuncs(),
                filterFuncs: (token, funcs) => Promise.resolve(funcs.filter((v) => v.indexOf('Hide') < 0)),
            })
            let r1 = await raw(l)
            let r2 = await raw(l)
            let g = await r1.rpc('getFuncs', null)
            assert.strictEqual(g.output.funcs.includes('group.plus'), true)
            assert.strictEqual(g.output.funcs.includes('addHide'), false)
            let m1 = await r1.rpc('group.plus', { p1: 3, p2: 4 })
            assert.strictEqual(m1.output, 12)
            let m2 = await r2.rpc('add', { p1: 3, p2: 4 })
            assert.strictEqual(m2.output, 7)
            let m3 = await r2.rpc('addHide', { p1: 3, p2: 4 })
            assertFail(m3, FUNC_MSG_FIXED)
        })

        it('REG: 同一連線並行多個呼叫, 各依_id回覆', async function() {
            let l = await lib({
                funcs: {
                    slow: ({ v }) => new Promise((resolve) => setTimeout(() => resolve('slow' + v), 60)),
                    fast: ({ v }) => Promise.resolve('fast' + v),
                },
            })
            let r = await raw(l)
            r.send({ token: '*', _id: 'i1', func: 'slow', input: { v: 1 } })
            r.send({ token: '*', _id: 'i2', func: 'fast', input: { v: 2 } })
            let m2 = await r.waitMsg((m) => m._id === 'i2')
            let m1 = await r.waitMsg((m) => m._id === 'i1')
            assert.strictEqual(m1.output, 'slow1')
            assert.strictEqual(m2.output, 'fast2')
        })

    })

})
