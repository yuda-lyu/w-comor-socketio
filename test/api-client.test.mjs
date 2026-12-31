//使用者端(WComorSocketioClient)之opt讀取、呼叫失敗、斷線與重連、函數名稱綁定之測試: 以真實socket.io連線(夾具伺服器或本套件伺服器), 只連127.0.0.1
//規則帳本: sgud/rule/rulebook.md; 需求代號C1~C10、RN1見該檔; 連線目標之拒絕、取得名單失敗之通知、遠端錯誤之訊息見api-client-guard.test.mjs, 關閉見api-close.test.mjs
import assert from 'assert'
import { io as ioClient, Manager, Socket as IoSocket } from 'socket.io-client'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WComorSocketioClient from '../src/WComorSocketioClient.mjs'
import WComorSocketioServer from '../src/WComorSocketioServer.mjs'
import { wait, waitUntil, yieldLoop, findFreePort, startLib, startFixture, watchUnhandled, spyClientInternals, muteNoAuth, settle } from './tools/comorSocketioTools.mjs'
import { noNet } from './tools/caseHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


useNetGuard()


let BASE = 8751 //本檔測試埠之基準(8000以上, 與他檔錯開)


//RECONN, 快速重連之ioSettings(有限次數, 使測試結束後不再有計時器)
let RECONN = { reconnectionDelay: 30, reconnectionDelayMax: 30, randomizationFactor: 0, reconnectionAttempts: 5 }


//defaultHandler, 夾具伺服器之預設行為
function defaultHandler(socket, req, fx) {
    if (req.func === 'getFuncs') {
        fx.reply(socket, req, { sys: 'sys', funcs: ['add', 'drop'] })
    }
    else if (req.func === 'add') {
        fx.reply(socket, req, req.input.p1 + req.input.p2)
    }
    else if (req.func === 'drop') {
        socket.conn.close() //中斷傳輸層, 使用者端不會收到回覆
    }
}


describe('api-client', function() {

    let fxs = [] //夾具伺服器, afterEach關閉
    let libs = [] //本套件伺服器, afterEach關閉
    let w = null //未處理rejection收集器
    let unmute = null //還原console.warn(濾掉未設驗證之提示)

    before(function() {
        unmute = muteNoAuth()
    })

    after(function() {
        unmute()
    })

    async function fixture(handler = defaultHandler) {
        let fx = await startFixture(BASE, handler)
        fxs.push(fx)
        return fx
    }

    async function lib(opt) {
        let l = await startLib(WComorSocketioServer, opt)
        libs.push(l)
        return l
    }

    //counters, 使用者端opt之事件計數
    function counters() {
        let c = { open: 0, close: 0, reconn: 0, errors: [] }
        c.opt = {
            open: function() {
                c.open++
            },
            close: function() {
                c.close++
            },
            reconn: function() {
                c.reconn++
            },
            error: function(err) {
                c.errors.push(err)
            },
        }
        return c
    }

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
        for (let fx of fxs) {
            await fx.close()
        }
        fxs = []
        for (let l of libs) {
            await l.stop()
        }
        libs = []
    })


    describe('C1 opt之讀取且不寫回(CS1)', function() {

        it('C1: opt被凍結且未給token與ioSettings時仍可連線(不寫回opt)', async function() {
            let fx = await fixture()
            let opt = Object.freeze({ url: fx.url })
            let pm = new WComorSocketioClient(opt)
            try {
                let wo = await pm
                let r = await wo.add({ p1: 1, p2: 2 })
                assert.strictEqual(r, 3)
            }
            finally {
                await pm.close() //未給ioSettings者重連不限次數, 不關閉則夾具伺服器關閉後仍持續重連, 行程不會結束
            }
        })

        it('C1: 連線後呼叫端之opt鍵值不變(未被補入預設值)', async function() {
            let fx = await fixture()
            let opt = { url: fx.url, ioSettings: { reconnection: false } }
            await new WComorSocketioClient(opt)
            assert.deepStrictEqual(Object.keys(opt).sort(), ['ioSettings', 'url'])
            assert.strictEqual(opt.url, fx.url)
        })

        it('C1: 呼叫端之ioSettings不被socket.io改寫', async function() {
            let fx = await fixture()
            let ioSettings = { reconnection: false }
            await new WComorSocketioClient({ url: fx.url, ioSettings })
            assert.deepStrictEqual(ioSettings, { reconnection: false })
        })

        it('C1: ioSettings之設定有被採用(path)', async function() {
            let fx = await fixture()
            let p = settle(new WComorSocketioClient({ url: fx.url, ioSettings: { reconnection: false, path: '/wrong-path' } }), 600)
            let s = await p
            assert.strictEqual(s.state, 'pending', '路徑錯誤時不應連線成功')
        })

        //K3例外(規則帳本R13): opt.token識別使用者, 給了而無效即拒, 不改用預設'*'(改前: 靜默以'*'連線)
        let badTokens = [['數字', 123], ['物件', { a: 1 }], ['空字串', ''], ['true', true]]
        badTokens.forEach(function([name, v]) {
            it(`C1: token為${name}(給了而非非空字串)時以固定訊息reject, 不連線`, async function() {
                let fx = await fixture()
                let s = await settle(new WComorSocketioClient({ url: fx.url, token: v, ioSettings: { reconnection: false } }))
                assert.strictEqual(s.state, 'rejected')
                assert.strictEqual(s.e.message, 'invalid opt.token: must be a non-empty well-formed string')
                assert.strictEqual(fx.sockets.length, 0)
                await assertNoUnhandled()
            })
        })

        it('C1: token為字串時原樣送出', async function() {
            let fx = await fixture()
            await new WComorSocketioClient({ url: fx.url, token: 'tk-1', ioSettings: { reconnection: false } })
            assert.strictEqual(fx.received[0].token, 'tk-1')
        })

        it('C1: 建立後改變呼叫端之opt.token與opt.url不影響其後之呼叫(opt只於建立時讀取一次)', async function() {
            let fx = await fixture()
            let opt = { url: fx.url, token: 'tk-1', ioSettings: { reconnection: false } }
            let wo = await new WComorSocketioClient(opt)
            opt.token = 'tk-2'
            opt.url = 'http://127.0.0.1:1'
            assert.strictEqual(await wo.add({ p1: 1, p2: 2 }), 3)
            let last = fx.received[fx.received.length - 1]
            assert.strictEqual(last.func, 'add')
            assert.strictEqual(last.token, 'tk-1')
        })

        let badIo = [['字串', 'x'], ['陣列', []], ['數字', 5]]
        badIo.forEach(function([name, v]) {
            it(`C1: ioSettings為${name}(給了而非一般物件)時以固定訊息reject, 不連線`, async function() {
                let fx = await fixture()
                let s = await settle(new WComorSocketioClient({ url: fx.url, ioSettings: v }))
                assert.strictEqual(s.state, 'rejected')
                assert.strictEqual(s.e.message, 'invalid opt.ioSettings: must be a plain object')
                assert.strictEqual(fx.sockets.length, 0)
            })
        })

        let badCb = [['字串', 'x'], ['數字', 5], ['物件', {}]]
        badCb.forEach(function([name, v]) {
            it(`C1: open, close, reconn, error為${name}(非函數)時視為未給, 不拋錯`, async function() {
                let fx = await fixture()
                let wo = await new WComorSocketioClient({ url: fx.url, ioSettings: { reconnection: false }, open: v, close: v, reconn: v, error: v })
                assert.strictEqual(await wo.add({ p1: 1, p2: 2 }), 3)
                await assertNoUnhandled()
            })
        })

        it('C1: 請求之傳輸格式不變, 欄位為token,_id,func,input', async function() {
            let fx = await fixture()
            let wo = await new WComorSocketioClient({ url: fx.url, token: 'tk', ioSettings: { reconnection: false } })
            await wo.add({ p1: 1, p2: 2 })
            let g = fx.received[0]
            assert.deepStrictEqual(Object.keys(g).sort(), ['_id', 'func', 'input', 'token'])
            assert.strictEqual(g.func, 'getFuncs')
            assert.strictEqual(g.input, null)
            let a = fx.received[1]
            assert.deepStrictEqual(Object.keys(a).sort(), ['_id', 'func', 'input', 'token'])
            assert.strictEqual(a.func, 'add')
            assert.deepStrictEqual(a.input, { p1: 1, p2: 2 })
            assert.strictEqual(typeof a._id, 'string')
            assert.notStrictEqual(a._id, g._id)
        })

    })


    describe('C2 輸入無法序列化(中6, CS2)', function() {

        it('C2: 輸入含BigInt時以W_COMOR_INVALID_INPUT reject, 不送出', async function() {
            let fx = await fixture()
            let wo = await new WComorSocketioClient({ url: fx.url, ioSettings: { reconnection: false } })
            let n0 = fx.received.length
            let s = await settle(wo.add({ p1: 1n, p2: 2 }))
            assert.strictEqual(s.state, 'rejected')
            assert.strictEqual(s.e.code, 'W_COMOR_INVALID_INPUT')
            assert.strictEqual(s.e instanceof Error, true)
            assert.strictEqual(s.e.message, 'can not serialize input') //固定詞彙, 不含原生錯誤訊息
            await wait(100)
            assert.strictEqual(fx.received.length, n0, '無法序列化之輸入不得送出')
        })

        it('C2: 輸入為循環參照時以W_COMOR_INVALID_INPUT reject, 其後之呼叫仍正常', async function() {
            let fx = await fixture()
            let wo = await new WComorSocketioClient({ url: fx.url, ioSettings: { reconnection: false } })
            let o = {}
            o.self = o
            let s = await settle(wo.add(o))
            assert.strictEqual(s.state, 'rejected')
            assert.strictEqual(s.e.code, 'W_COMOR_INVALID_INPUT')
            assert.strictEqual(await wo.add({ p1: 3, p2: 4 }), 7)
        })

        it('C2: 輸入之toJSON拋錯(Error、字串、物件)時以W_COMOR_INVALID_INPUT reject, 訊息為固定詞彙', async function() {
            let fx = await fixture()
            let wo = await new WComorSocketioClient({ url: fx.url, ioSettings: { reconnection: false } })
            let thrown = [new Error('bad toJSON'), 'boom-str', { code: 1 }]
            for (let v of thrown) {
                let s = await settle(wo.add({
                    toJSON: function() {
                        throw v
                    },
                }))
                assert.strictEqual(s.state, 'rejected')
                assert.strictEqual(s.e.code, 'W_COMOR_INVALID_INPUT')
                assert.strictEqual(s.e.message, 'can not serialize input')
            }
            assert.strictEqual(await wo.add({ p1: 1, p2: 2 }), 3)
        })

        it('C2: 序列化失敗不呼叫opt.error(以reject通知呼叫端)', async function() {
            let fx = await fixture()
            let c = counters()
            let wo = await new WComorSocketioClient(Object.assign({ url: fx.url, ioSettings: { reconnection: false } }, c.opt))
            await settle(wo.add({ p1: 1n }))
            assert.strictEqual(c.errors.length, 0)
        })

    })


    describe('C3 伺服器端回覆之output為0, false, 空字串, null(中6, CS3)', function() {

        let outs = [['0', 0], ['false', false], ['空字串', ''], ['null', null], ['字串', 'abc'], ['物件', { a: 1 }]]
        outs.forEach(function([name, v]) {
            it(`C3: 回覆output為${name}時呼叫以該值resolve`, async function() {
                let fx = await fixture(function(socket, req, fx) {
                    if (req.func === 'getFuncs') {
                        fx.reply(socket, req, { sys: 'sys', funcs: ['f'] })
                    }
                    else {
                        fx.reply(socket, req, v)
                    }
                })
                let wo = await new WComorSocketioClient({ url: fx.url, ioSettings: { reconnection: false } })
                let s = await settle(wo.f(null))
                assert.strictEqual(s.state, 'resolved')
                assert.deepStrictEqual(s.v, v)
            })
        })

        it('C3: 以本套件伺服器, 函數resolve 0, false, 空字串, null, undefined時使用者端得0, false, 空字串, null, null', async function() {
            let l = await lib({
                funcs: {
                    zero: () => Promise.resolve(0),
                    fls: () => Promise.resolve(false),
                    emp: () => Promise.resolve(''),
                    nul: () => Promise.resolve(null),
                    und: () => Promise.resolve(undefined),
                },
            })
            let wo = await new WComorSocketioClient({ url: l.url, ioSettings: { reconnection: false } })
            assert.strictEqual(await wo.zero(null), 0)
            assert.strictEqual(await wo.fls(null), false)
            assert.strictEqual(await wo.emp(null), '')
            assert.strictEqual(await wo.nul(null), null)
            assert.strictEqual(await wo.und(null), null)
        })

        it('C3: 回覆缺少_id者不處理, 其後帶_id之回覆照常落定', async function() {
            let fx = await fixture(function(socket, req, fx) {
                if (req.func === 'getFuncs') {
                    fx.reply(socket, req, { sys: 'sys', funcs: ['f'] })
                }
                else {
                    socket.send(JSON.stringify({ output: 5 })) //缺_id
                    fx.reply(socket, req, 6)
                }
            })
            let wo = await new WComorSocketioClient({ url: fx.url, ioSettings: { reconnection: false } })
            assert.strictEqual(await wo.f(null), 6)
        })

        it('C3: 回覆帶_id而缺少output者不是有效之回覆, 該次呼叫失敗而不永遠等待', async function() {
            let fx = await fixture(function(socket, req, fx) {
                if (req.func === 'getFuncs') {
                    fx.reply(socket, req, { sys: 'sys', funcs: ['f'] })
                }
                else {
                    socket.send(JSON.stringify({ token: req.token, _id: req._id, func: req.func })) //缺output
                }
            })
            let wo = await new WComorSocketioClient({ url: fx.url, ioSettings: { reconnection: false } })
            let s = await settle(wo.f(null))
            assert.strictEqual(s.state, 'rejected')
            assert.strictEqual(s.e.code, 'W_COMOR_REMOTE_ERROR')
            assert.strictEqual(s.e.message, 'invalid reply')
        })

        it('C3: 非物件之訊息(null, 5, 字串)與無法解析之訊息不影響使用者端', async function() {
            let fx = await fixture(function(socket, req, fx) {
                if (req.func === 'getFuncs') {
                    for (let t of ['null', '5', '"abc"', 'true', '[1]', '{bad']) {
                        socket.send(t)
                    }
                    fx.reply(socket, req, { sys: 'sys', funcs: ['add'] })
                }
                else {
                    fx.reply(socket, req, req.input.p1 + req.input.p2)
                }
            })
            let wo = await new WComorSocketioClient({ url: fx.url, ioSettings: { reconnection: false } })
            assert.strictEqual(await wo.add({ p1: 1, p2: 2 }), 3)
            await assertNoUnhandled()
        })

    })


    describe('C4 伺服器端函數reject與回覆序列化失敗(高2, 中6)', function() {

        it('C4: 伺服器端函數reject時以W_COMOR_REMOTE_ERROR reject, 帶remoteName與remoteCode', async function() {
            let l = await lib({
                funcs: {
                    boom: () => Promise.reject(new Error('boom message')),
                    boomCode: () => {
                        let e = new RangeError('code message')
                        e.code = 'E_BOOM'
                        return Promise.reject(e)
                    },
                    boomZero: () => {
                        let e = new Error('zero code')
                        e.code = 0
                        return Promise.reject(e)
                    },
                    boomStr: () => Promise.reject('plain reason'),
                },
            })
            let wo = await new WComorSocketioClient({ url: l.url, ioSettings: { reconnection: false } })

            let s1 = await settle(wo.boom(null))
            assert.strictEqual(s1.state, 'rejected')
            assert.strictEqual(s1.e.code, 'W_COMOR_REMOTE_ERROR')
            assert.strictEqual(s1.e.message, 'boom message')
            assert.strictEqual(s1.e.remoteName, 'Error')
            assert.strictEqual(s1.e.remoteCode, undefined)

            let s2 = await settle(wo.boomCode(null))
            assert.strictEqual(s2.e.message, 'code message')
            assert.strictEqual(s2.e.remoteName, 'RangeError')
            assert.strictEqual(s2.e.remoteCode, 'E_BOOM')

            let s3 = await settle(wo.boomZero(null))
            assert.strictEqual(s3.e.remoteCode, 0)

            let s4 = await settle(wo.boomStr(null))
            assert.strictEqual(s4.e.code, 'W_COMOR_REMOTE_ERROR')
            assert.strictEqual(s4.e.message, 'plain reason')
            assert.strictEqual(s4.e.remoteName, undefined)
            await assertNoUnhandled()
        })

        it('C4: 伺服器端回覆無法序列化時, 使用者端以W_COMOR_REMOTE_ERROR reject而非永懸', async function() {
            let l = await lib({
                funcs: {
                    big: () => Promise.resolve({ n: 10n }),
                },
            })
            let wo = await new WComorSocketioClient({ url: l.url, ioSettings: { reconnection: false } })
            let s = await settle(wo.big(null))
            assert.strictEqual(s.state, 'rejected')
            assert.strictEqual(s.e.code, 'W_COMOR_REMOTE_ERROR')
            assert.strictEqual(s.e.message.startsWith('can not serialize output'), true)
        })

        it('C4: 函數自己回傳{ err }時以該物件resolve(不以output.err推定失敗)', async function() {
            let l = await lib({ funcs: { f: () => Promise.resolve({ err: 'x' }) } })
            let wo = await new WComorSocketioClient({ url: l.url, ioSettings: { reconnection: false } })
            assert.deepStrictEqual(await wo.f(null), { err: 'x' })
        })

        it('C4: filterFuncs過濾後無可用函數時, 使用者端之函數物件為空', async function() {
            let l = await lib({
                funcs: { add: ({ p1, p2 }) => Promise.resolve(p1 + p2) },
                filterFuncs: (token, funcs) => Promise.resolve(token === 'low' ? [] : funcs),
            })
            let wo = await new WComorSocketioClient({ url: l.url, ioSettings: { reconnection: false } })
            let wl = await new WComorSocketioClient({ url: l.url, token: 'low', ioSettings: { reconnection: false } })
            assert.strictEqual(await wo.add({ p1: 1, p2: 2 }), 3)
            assert.deepStrictEqual(Object.keys(wl), [])
        })

        it('C4: 回覆帶reject旗標而output無err時, 以訊息unknown error之W_COMOR_REMOTE_ERROR reject', async function() {
            let fx = await fixture(function(socket, req, fx) {
                if (req.func === 'getFuncs') {
                    fx.reply(socket, req, { sys: 'sys', funcs: ['f'] })
                }
                else {
                    fx.reply(socket, req, 5, { reject: true })
                }
            })
            let wo = await new WComorSocketioClient({ url: fx.url, ioSettings: { reconnection: false } })
            let s = await settle(wo.f(null))
            assert.strictEqual(s.state, 'rejected')
            assert.strictEqual(s.e.code, 'W_COMOR_REMOTE_ERROR')
            assert.strictEqual(s.e.message, 'unknown error')
        })

        it('C4: reject旗標須為true才視為拒絕("true"字串、1不算)', async function() {
            let fx = await fixture(function(socket, req, fx) {
                if (req.func === 'getFuncs') {
                    fx.reply(socket, req, { sys: 'sys', funcs: ['f'] })
                }
                else {
                    fx.reply(socket, req, { v: req.input.v }, { reject: req.input.flag })
                }
            })
            let wo = await new WComorSocketioClient({ url: fx.url, ioSettings: { reconnection: false } })
            let s1 = await settle(wo.f({ v: 1, flag: 'true' }))
            assert.strictEqual(s1.state, 'resolved')
            let s2 = await settle(wo.f({ v: 2, flag: 1 }))
            assert.strictEqual(s2.state, 'resolved')
            let s3 = await settle(wo.f({ v: 3, flag: false }))
            assert.strictEqual(s3.state, 'resolved')
        })

        it('C4: 取得函數名稱失敗(伺服器端filterFuncs reject)時呼叫opt.error, 不成為未處理rejection', async function() {
            let l = await lib({
                funcs: { add: () => Promise.resolve(1) },
                filterFuncs: (token, funcs) => token === 'bad' ? Promise.reject(new Error('filter down')) : Promise.resolve(funcs),
                funLog: () => {},
            })
            let c = counters()
            let pm = new WComorSocketioClient(Object.assign({ url: l.url, token: 'bad', ioSettings: { reconnection: false } }, c.opt))
            await waitUntil(() => c.errors.length === 1, 'opt.error called')
            assert.strictEqual(c.errors[0].code, 'W_COMOR_REMOTE_ERROR')
            assert.strictEqual(c.errors[0].message, 'can not filter functions')
            let s = await settle(pm, 200)
            assert.strictEqual(s.state, 'pending', '取不到函數名稱時不resolve')
            await assertNoUnhandled()
        })

    })


    describe('C5 斷線時等待回覆之呼叫(中6, CS5)與重連事件(N1, CS6)', function() {

        it('C5: 已送出而等待回覆時連線中斷, 該呼叫以W_COMOR_DISCONNECTED reject; 重連後呼叫恢復, open/close/reconn次數正確', async function() {
            let fx = await fixture()
            let c = counters()
            let wo = await new WComorSocketioClient(Object.assign({ url: fx.url, ioSettings: RECONN }, c.opt))
            assert.deepStrictEqual([c.open, c.close, c.reconn], [1, 0, 0])

            let s = await settle(wo.drop(null))
            assert.strictEqual(s.state, 'rejected')
            assert.strictEqual(s.e.code, 'W_COMOR_DISCONNECTED')
            assert.strictEqual(s.e.message, 'connection is closed before getting the reply')

            //N1: 重連成功時呼叫opt.reconn(socket.io-client v3起reconnect為Manager事件)
            await waitUntil(() => c.reconn === 1 && c.open === 2, 'reconnected')
            assert.strictEqual(c.close, 1)
            assert.strictEqual(await wo.add({ p1: 1, p2: 2 }), 3)
            assert.strictEqual(c.errors.length, 0)
            await assertNoUnhandled()
        })

        it('C5: 重連後於opt.open內呼叫先前取得之函數即成功, 不待重新取得名單', async function() {
            let fx = await fixture()
            let wo = null
            let opens = 0
            let st = null
            let open = function() {
                opens++
                if (opens === 2) {
                    st = settle(wo.add({ p1: 1, p2: 2 }))
                }
            }
            wo = await new WComorSocketioClient({ url: fx.url, ioSettings: RECONN, open })
            assert.strictEqual((await settle(wo.drop(null))).state, 'rejected')
            await waitUntil(() => st !== null, 'open again')
            assert.strictEqual((await st).v, 3)
            await assertNoUnhandled()
        })

        it('C5: 連線中斷期間才發出之呼叫由socket.io緩衝, 重連後送出並resolve; 同時中斷時已送出者reject', async function() {
            let fx = await fixture()
            let buffered = null
            let c = counters()
            let wo = null
            c.opt.close = function() {
                c.close++
                if (buffered === null) {
                    buffered = wo.add({ p1: 10, p2: 5 }) //中斷後才發出
                }
            }
            wo = await new WComorSocketioClient(Object.assign({ url: fx.url, ioSettings: RECONN }, c.opt))
            let inflight = settle(wo.drop(null))
            let s = await inflight
            assert.strictEqual(s.state, 'rejected')
            assert.strictEqual(s.e.code, 'W_COMOR_DISCONNECTED')
            let b = await settle(buffered)
            assert.strictEqual(b.state, 'resolved')
            assert.strictEqual(b.v, 15)
            await assertNoUnhandled()
        })

        it('C5: 中斷期間發出而於重連後送出之呼叫, 再遇中斷時同樣reject(重連後視為已送出)', async function() {
            let fx = await fixture()
            let second = null
            let c = counters()
            let wo = null
            c.opt.close = function() {
                c.close++
                if (second === null) {
                    second = wo.drop(null) //中斷後才發出, 重連後送出, 伺服器端再度中斷傳輸層
                }
            }
            wo = await new WComorSocketioClient(Object.assign({ url: fx.url, ioSettings: RECONN }, c.opt))
            let s1 = await settle(wo.drop(null))
            assert.strictEqual(s1.state, 'rejected')
            let s2 = await settle(second)
            assert.strictEqual(s2.state, 'rejected')
            assert.strictEqual(s2.e.code, 'W_COMOR_DISCONNECTED')
            await assertNoUnhandled()
        })

        it('C5: 重連已放棄(reconnectionAttempts用盡)時, 中斷期間緩衝而未送出之呼叫以W_COMOR_DISCONNECTED reject', async function() {
            let fx = await fixture()
            let buffered = null
            let c = counters()
            let wo = null
            c.opt.close = function() {
                c.close++
                if (buffered === null) {
                    buffered = wo.add({ p1: 1, p2: 2 })
                }
            }
            wo = await new WComorSocketioClient(Object.assign({ url: fx.url, ioSettings: { reconnectionDelay: 30, reconnectionDelayMax: 30, randomizationFactor: 0, reconnectionAttempts: 1 } }, c.opt))
            await fx.close() //伺服器關閉, 重連必失敗
            await waitUntil(() => buffered !== null, 'close callback')
            let b = await settle(buffered)
            assert.strictEqual(b.state, 'rejected')
            assert.strictEqual(b.e.code, 'W_COMOR_DISCONNECTED')
            assert.strictEqual(b.e.message, 'reconnection failed before getting the reply')
            assert.strictEqual(c.reconn, 0)
            await assertNoUnhandled()
        })

        it('C5: 取得函數名稱時連線中斷, 不呼叫opt.error(斷線已由close通知), 重連後取得函數名稱', async function() {
            let n = 0
            let fx = await fixture(function(socket, req, fx) {
                if (req.func === 'getFuncs') {
                    n++
                    if (n === 1) {
                        socket.conn.close() //第1次取得函數名稱時中斷
                        return
                    }
                    fx.reply(socket, req, { sys: 'sys', funcs: ['add'] })
                }
            })
            let c = counters()
            let wo = await new WComorSocketioClient(Object.assign({ url: fx.url, ioSettings: RECONN }, c.opt))
            assert.deepStrictEqual(Object.keys(wo), ['add'])
            assert.deepStrictEqual([c.open, c.close, c.reconn], [2, 1, 1])
            assert.strictEqual(c.errors.length, 0)
            await assertNoUnhandled()
        })

        it('C5: 重連未發生前(首次連線)opt.reconn不被呼叫', async function() {
            let fx = await fixture()
            let c = counters()
            let wo = await new WComorSocketioClient(Object.assign({ url: fx.url, ioSettings: { reconnection: false } }, c.opt))
            await wo.add({ p1: 1, p2: 2 })
            assert.strictEqual(c.reconn, 0)
            assert.strictEqual(c.open, 1)
        })

    })


    describe('C8 永久斷線後之呼叫與資源清理(中6, CS5; 外審補強)', function() {

        //kickHandler, 夾具: drop使傳輸層中斷(使用者端會自動重連), kick使伺服器端主動中斷此連線(socket.io-client不再自動重連)
        function kickHandler(socket, req, fx) {
            if (req.func === 'getFuncs') {
                fx.reply(socket, req, { sys: 'sys', funcs: ['add', 'drop', 'kick'] })
            }
            else if (req.func === 'add') {
                fx.reply(socket, req, req.input.p1 + req.input.p2)
            }
            else if (req.func === 'drop') {
                socket.conn.close()
            }
            else if (req.func === 'kick') {
                socket.disconnect(true)
            }
        }

        let ABANDON = { reconnectionDelay: 30, reconnectionDelayMax: 30, randomizationFactor: 0, reconnectionAttempts: 1 } //只重連1次, 伺服器關閉後即放棄

        it('C8: 重連已放棄後才發出之呼叫立即以W_COMOR_DISCONNECTED reject(socket.io會緩衝而永不送出, 不得永懸)', async function() {
            let fx = await fixture(kickHandler)
            let buffered = null
            let c = counters()
            let wo = null
            c.opt.close = function() {
                c.close++
                if (buffered === null) {
                    buffered = wo.add({ p1: 1, p2: 2 }) //中斷後才發出, 重連放棄時reject
                }
            }
            wo = await new WComorSocketioClient(Object.assign({ url: fx.url, ioSettings: ABANDON }, c.opt))
            await fx.close()
            await waitUntil(() => buffered !== null, 'close callback')
            let b = await settle(buffered)
            assert.strictEqual(b.state, 'rejected') //至此reconnect_failed已處理
            let late = await settle(wo.add({ p1: 3, p2: 4 }))
            assert.strictEqual(late.state, 'rejected')
            assert.strictEqual(late.e.code, 'W_COMOR_DISCONNECTED')
            assert.strictEqual(late.e.message, 'client is disconnected, can not call: add')
            await assertNoUnhandled()
        })

        it('C8: ioSettings.reconnection為false時, 連線中斷後發出之呼叫(含close回呼內發出者)以W_COMOR_DISCONNECTED reject', async function() {
            let fx = await fixture(kickHandler)
            let inClose = null
            let c = counters()
            let wo = null
            c.opt.close = function() {
                c.close++
                inClose = wo.add({ p1: 1, p2: 1 })
            }
            wo = await new WComorSocketioClient(Object.assign({ url: fx.url, ioSettings: { reconnection: false } }, c.opt))
            let s = await settle(wo.drop(null))
            assert.strictEqual(s.state, 'rejected')
            assert.strictEqual(s.e.code, 'W_COMOR_DISCONNECTED')
            assert.strictEqual(s.e.message, 'connection is closed before getting the reply')
            let a = await settle(inClose)
            assert.strictEqual(a.state, 'rejected')
            assert.strictEqual(a.e.code, 'W_COMOR_DISCONNECTED')
            assert.strictEqual(a.e.message, 'client is disconnected, can not call: add')
            let late = await settle(wo.add({ p1: 3, p2: 4 }))
            assert.strictEqual(late.state, 'rejected')
            assert.strictEqual(late.e.code, 'W_COMOR_DISCONNECTED')
            await assertNoUnhandled()
        })

        it('C8: 伺服器端主動中斷連線(socket.io-client不再自動重連)時, 已送出者與其後發出者皆以W_COMOR_DISCONNECTED reject, 且不再重連', async function() {
            let fx = await fixture(kickHandler)
            let c = counters()
            let wo = await new WComorSocketioClient(Object.assign({ url: fx.url, ioSettings: RECONN }, c.opt))
            let s = await settle(wo.kick(null))
            assert.strictEqual(s.state, 'rejected')
            assert.strictEqual(s.e.code, 'W_COMOR_DISCONNECTED')
            let late = await settle(wo.add({ p1: 3, p2: 4 }))
            assert.strictEqual(late.state, 'rejected')
            assert.strictEqual(late.e.code, 'W_COMOR_DISCONNECTED')
            await wait(200)
            assert.deepStrictEqual([c.open, c.close, c.reconn], [1, 1, 0])
            await assertNoUnhandled()
        })

        it('C8: socket.io送出時拋錯, 以W_COMOR_INVALID_INPUT reject並清除登記, 其後之呼叫正常', async function() {
            let fx = await fixture(kickHandler)
            let spy = spyClientInternals()
            let origSend = IoSocket.prototype.send
            try {
                let wo = await new WComorSocketioClient({ url: fx.url, ioSettings: { reconnection: false } })
                IoSocket.prototype.send = function() {
                    throw new Error('send boom')
                }
                let s = await settle(wo.add({ p1: 1, p2: 2 }))
                IoSocket.prototype.send = origSend
                assert.strictEqual(s.state, 'rejected')
                assert.strictEqual(s.e.code, 'W_COMOR_INVALID_INPUT')
                assert.strictEqual(s.e.message, 'can not send: add') //固定詞彙, 不含原生錯誤訊息
                assert.deepStrictEqual(spy.left(), { names: [], pendings: 0 })
                assert.strictEqual(await wo.add({ p1: 1, p2: 2 }), 3)
            }
            finally {
                IoSocket.prototype.send = origSend
                spy.closeAll()
                spy.restore()
            }
            await assertNoUnhandled()
        })

        //holdHandler, 夾具: hold者暫不回覆(收到之請求存入held, 由測試決定何時回覆), add回覆3
        function holdHandler(held) {
            return function(socket, req, fx) {
                if (req.func === 'getFuncs') {
                    fx.reply(socket, req, { sys: 'sys', funcs: ['add', 'hold'] })
                }
                else if (req.func === 'hold') {
                    held.push({ socket, req })
                }
                else if (req.func === 'add') {
                    fx.reply(socket, req, 3)
                }
            }
        }

        it('C8: socket.io送出時拋出非Error之值, 訊息同為固定詞彙, 且不影響其他等待回覆之呼叫與其監聽器', async function() {
            let held = []
            let fx = await fixture(holdHandler(held))
            let spy = spyClientInternals()
            let origSend = IoSocket.prototype.send
            try {
                let wo = await new WComorSocketioClient({ url: fx.url, ioSettings: { reconnection: false } })
                let a = wo.hold(null) //已送出而等待回覆, 伺服器端暫不回覆
                a.catch(function() {}) //若其後之斷言失敗而於收尾時被reject, 不成為未處理rejection
                await waitUntil(() => held.length === 1, 'hold received')
                let weird = { code: 'X' } //非Error, 無message
                IoSocket.prototype.send = function() {
                    throw weird
                }
                let s = await settle(wo.add({ p1: 1, p2: 2 }))
                IoSocket.prototype.send = origSend
                assert.strictEqual(s.state, 'rejected')
                assert.strictEqual(s.e.code, 'W_COMOR_INVALID_INPUT')
                assert.strictEqual(s.e.message, 'can not send: add')
                let left = spy.left()
                assert.strictEqual(left.pendings, 1, '只清除送出失敗者之登記, 等待回覆者之登記保留')
                assert.strictEqual(left.names.length, 1, '只清除送出失敗者之監聽器, 等待回覆者之監聽器保留')
                fx.reply(held[0].socket, held[0].req, 'held-ok')
                let r = await settle(a)
                assert.strictEqual(r.state, 'resolved')
                assert.strictEqual(r.v, 'held-ok')
                assert.deepStrictEqual(spy.left(), { names: [], pendings: 0 })
            }
            finally {
                IoSocket.prototype.send = origSend
                spy.closeAll()
                spy.restore()
            }
            await assertNoUnhandled()
        })

        //以下兩案以白箱模擬「連線中斷後才發出而被socket.io緩衝(尚未送出)之呼叫」於disconnect事件時之處置: 將Socket之connected暫設為false使其後之呼叫登記為未送出, 再由Socket直接觸發disconnect事件(連線本身仍在, 結束時還原)
        it('C8: 白箱模擬: 連線中斷時只使已送出者reject, 未送出而被緩衝者(仍會自動重連)之登記與監聽器保留', async function() {
            let held = []
            let fx = await fixture(holdHandler(held))
            let spy = spyClientInternals()
            let sock = null
            try {
                let c = counters()
                let wo = await new WComorSocketioClient(Object.assign({ url: fx.url, ioSettings: RECONN }, c.opt))
                sock = Array.from(spy.sockets)[0]
                let sent = wo.hold(null) //已送出而等待回覆
                await waitUntil(() => held.length === 1, 'hold received')
                sock.connected = false
                let buffered = wo.add({ p1: 1, p2: 2 }) //登記為未送出
                sock.emitReserved('disconnect', 'transport close')
                let s = await settle(sent)
                assert.strictEqual(s.state, 'rejected')
                assert.strictEqual(s.e.code, 'W_COMOR_DISCONNECTED')
                assert.strictEqual(s.e.message, 'connection is closed before getting the reply')
                let b = await settle(buffered, 300)
                assert.strictEqual(b.state, 'pending', '未送出者待重連後送出, 不得被reject')
                let left = spy.left()
                assert.strictEqual(left.pendings, 1)
                assert.strictEqual(left.names.length, 1)
                assert.strictEqual(c.close, 1)
                let late = settle(wo.add({ p1: 3, p2: 4 }), 300) //尚未永久終止, 其後之呼叫亦照常緩衝
                assert.strictEqual((await late).state, 'pending')
            }
            finally {
                if (sock !== null) {
                    sock.connected = true
                }
                spy.closeAll()
                spy.restore()
            }
            await assertNoUnhandled()
        })

        it('C8: 白箱模擬: 連線中斷且永久終止(reconnection為false)時, 未送出而被緩衝者以固定訊息reject, 其後之呼叫立即reject', async function() {
            let fx = await fixture(holdHandler([]))
            let spy = spyClientInternals()
            let sock = null
            try {
                let wo = await new WComorSocketioClient({ url: fx.url, ioSettings: { reconnection: false } })
                sock = Array.from(spy.sockets)[0]
                sock.connected = false
                let buffered = wo.add({ p1: 1, p2: 2 }) //登記為未送出
                sock.emitReserved('disconnect', 'transport close')
                let b = await settle(buffered)
                assert.strictEqual(b.state, 'rejected')
                assert.strictEqual(b.e.code, 'W_COMOR_DISCONNECTED')
                assert.strictEqual(b.e.message, 'connection is closed and will not reconnect')
                let late = await settle(wo.add({ p1: 3, p2: 4 }))
                assert.strictEqual(late.state, 'rejected')
                assert.strictEqual(late.e.message, 'client is disconnected, can not call: add')
                assert.deepStrictEqual(spy.left(), { names: [], pendings: 0 })
            }
            finally {
                if (sock !== null) {
                    sock.connected = true
                }
                spy.closeAll()
                spy.restore()
            }
            await assertNoUnhandled()
        })

        it('C8: 成功, 伺服器端reject, 連線中斷, 重連放棄各結局後, 不殘留事件監聽器與等待回覆之登記', async function() {
            let fx = await fixture(function(socket, req, fx) {
                if (req.func === 'getFuncs') {
                    fx.reply(socket, req, { sys: 'sys', funcs: ['add', 'bad', 'drop'] })
                }
                else if (req.func === 'add') {
                    fx.reply(socket, req, 3)
                }
                else if (req.func === 'bad') {
                    fx.reply(socket, req, { err: 'x' }, { reject: true })
                }
                else if (req.func === 'drop') {
                    socket.conn.close()
                }
            })
            let spy = spyClientInternals()
            try {
                let c = counters()
                let wo = await new WComorSocketioClient(Object.assign({ url: fx.url, ioSettings: ABANDON }, c.opt))
                assert.strictEqual(spy.emitters.size >= 1, true, '攔截須取得使用者端之事件發射器')
                assert.strictEqual(spy.pendingMaps.size, 1, '攔截須取得等待回覆之登記表')
                assert.deepStrictEqual(spy.left(), { names: [], pendings: 0 }, '取得函數名稱後')
                assert.strictEqual(await wo.add(null), 3)
                assert.deepStrictEqual(spy.left(), { names: [], pendings: 0 }, '成功後')
                let r = await settle(wo.bad(null))
                assert.strictEqual(r.state, 'rejected')
                assert.deepStrictEqual(spy.left(), { names: [], pendings: 0 }, '伺服器端reject後')
                let d = await settle(wo.drop(null))
                assert.strictEqual(d.state, 'rejected')
                assert.deepStrictEqual(spy.left(), { names: [], pendings: 0 }, '連線中斷後')
                await waitUntil(() => c.open === 2, 'reconnected')
                assert.strictEqual(await wo.add(null), 3) //其前之取得函數名稱已先完成
                await fx.close()
                await waitUntil(() => c.close === 2, 'closed again')
                let late = await settle(wo.add(null)) //重連中(緩衝)或已放棄(立即失敗), 皆須reject
                assert.strictEqual(late.state, 'rejected')
                assert.deepStrictEqual(spy.left(), { names: [], pendings: 0 }, '重連放棄後')
            }
            finally {
                spy.closeAll()
                spy.restore()
            }
            await assertNoUnhandled()
        })

        it('C8: Socket之connect_error事件通知opt.error(白箱觸發; 真實連線失敗見R9), 未給opt.error時不拋錯', async function() {
            let fx = await fixture()
            let spy = spyClientInternals()
            try {
                let c = counters()
                await new WComorSocketioClient(Object.assign({ url: fx.url, ioSettings: { reconnection: false } }, c.opt))
                await new WComorSocketioClient({ url: fx.url, ioSettings: { reconnection: false } })
                let socks = Array.from(spy.sockets)
                assert.strictEqual(socks.length, 2)
                socks[0].emitReserved('connect_error', new Error('sock err'))
                assert.strictEqual(c.errors.length, 1)
                assert.strictEqual(c.errors[0].message, 'sock err')
                socks[1].emitReserved('connect_error', new Error('no handler')) //未給opt.error, 不得拋錯
            }
            finally {
                spy.closeAll()
                spy.restore()
            }
        })

    })


    describe('R10 send不帶回呼函數(規則帳本R10)', function() {

        it('R10: 使用者端送出請求時send只帶一個字串引數(不帶ack回呼), socket.acks不殘留登記', async function() {
            let fx = await fixture()
            let spy = spyClientInternals()
            let origSend = IoSocket.prototype.send
            let calls = []
            IoSocket.prototype.send = function(...args) {
                calls.push(args)
                return origSend.apply(this, args)
            }
            try {
                let wo = await new WComorSocketioClient({ url: fx.url, ioSettings: { reconnection: false } })
                assert.strictEqual(await wo.add({ p1: 1, p2: 2 }), 3)
                assert.strictEqual(await wo.add({ p1: 3, p2: 4 }), 7)
                assert.strictEqual(calls.length, 3) //getFuncs與兩次add
                calls.forEach(function(args) {
                    assert.strictEqual(args.length, 1)
                    assert.strictEqual(typeof args[0], 'string')
                })
                let socks = Array.from(spy.sockets)
                assert.strictEqual(socks.length, 1)
                assert.deepStrictEqual(Object.keys(socks[0].acks), [])
            }
            finally {
                IoSocket.prototype.send = origSend
                spy.closeAll()
                spy.restore()
            }
            await assertNoUnhandled()
        })

    })


    describe('R9 opt.error接connect_error(連線失敗時呼叫, 規則帳本R9)', function() {

        //socketOf, 取得本案建立之第n個socket.io-client之Socket(經spyClientInternals)
        function socketOf(spy, n = 0) {
            return Array.from(spy.sockets)[n]
        }

        it('R9: 連線失敗(無伺服器監聽之埠, 真實連線)時呼叫opt.error並傳入Error, 不呼叫open與close, 不成為未處理rejection', async function() {
            let port = await findFreePort(BASE)
            let spy = spyClientInternals()
            try {
                let c = counters()
                let s = await settle(new WComorSocketioClient(Object.assign({ url: `http://127.0.0.1:${port}`, ioSettings: { reconnection: false } }, c.opt)))
                assert.deepStrictEqual([s.state, s.e.code], ['rejected', 'W_COMOR_DISCONNECTED'], '不自動重連者連線已永久終止(R27)')
                await yieldLoop()
                assert.strictEqual(c.errors.length, 1, 'reconnection為false時只有一次連線嘗試')
                assert.ok(c.errors[0] instanceof Error, 'opt.error須收到socket.io傳來之Error')
                assert.strictEqual(typeof c.errors[0].message, 'string')
                assert.strictEqual(c.open, 0)
                assert.strictEqual(c.close, 0)
            }
            finally {
                spy.closeAll()
                spy.restore()
            }
            await assertNoUnhandled()
        })

        it('R9: 連線中斷後每次自動重連之失敗各呼叫一次opt.error(共reconnectionAttempts次), 重連放棄後不再呼叫', async function() {
            let fx = await fixture()
            let spy = spyClientInternals()
            try {
                let c = counters()
                let wo = await new WComorSocketioClient(Object.assign({ url: fx.url, ioSettings: RECONN }, c.opt))
                assert.strictEqual(typeof wo.add, 'function')
                assert.strictEqual(c.errors.length, 0, '連線成功不呼叫opt.error')
                let failed = new Promise(function(resolve) {
                    socketOf(spy).io.once('reconnect_failed', resolve)
                })
                await fx.close()
                await failed
                await yieldLoop()
                assert.strictEqual(c.errors.length, RECONN.reconnectionAttempts)
                assert.strictEqual(c.close, 1)
                let r = await settle(wo.add({ p1: 1, p2: 2 }))
                assert.strictEqual(r.state, 'rejected')
                assert.strictEqual(c.errors.length, RECONN.reconnectionAttempts, '呼叫失敗(已永久終止)不另呼叫opt.error')
            }
            finally {
                spy.closeAll()
                spy.restore()
            }
            await assertNoUnhandled()
        })

        it('R9: 伺服器端拒絕連線(socket.io連線中介層回錯誤)時opt.error收到該錯誤(含data)', async function() {
            let fx = await fixture()
            fx.io.use(function(socket, next) {
                let err = new Error('denied by fixture')
                err.data = { why: 'test' }
                next(err)
            })
            let spy = spyClientInternals()
            try {
                let c = counters()
                let s = await settle(new WComorSocketioClient(Object.assign({ url: fx.url, ioSettings: { reconnection: false } }, c.opt)))
                assert.deepStrictEqual([s.state, s.e.code], ['rejected', 'W_COMOR_DISCONNECTED'], '不自動重連者連線已永久終止(R27)')
                await yieldLoop()
                assert.strictEqual(c.errors.length, 1)
                assert.strictEqual(c.errors[0].message, 'denied by fixture')
                assert.deepStrictEqual(c.errors[0].data, { why: 'test' })
                assert.strictEqual(c.open, 0)
            }
            finally {
                spy.closeAll()
                spy.restore()
            }
            await assertNoUnhandled()
        })

        it('R9: 未給或非函數之opt.error時連線失敗不拋錯, 建構之Promise仍以同一code失敗, 接住後沒有其他未處理rejection', async function() {
            let port = await findFreePort(BASE)
            let spy = spyClientInternals()
            try {
                let given = [undefined, null, 5, 'x']
                let rs = await Promise.all(given.map((v) => settle(new WComorSocketioClient({ url: `http://127.0.0.1:${port}`, ioSettings: { reconnection: false }, error: v }))))
                assert.strictEqual(spy.sockets.size, given.length)
                assert.deepStrictEqual(rs.map((s) => [s.state, s.e?.code]), given.map(() => ['rejected', 'W_COMOR_DISCONNECTED']))
                await yieldLoop()
            }
            finally {
                spy.closeAll()
                spy.restore()
            }
            await assertNoUnhandled()
        })

    })


    describe('RN1 socket.io-client之事件歸屬(N1, CS6之依據)', function() {

        //本組直接以socket.io-client驗證其事件歸屬, 為opt.reconn改接Manager事件、opt.error改接Socket之connect_error(而非不會觸發之error)之依據; 若socket.io-client改變歸屬, 本組轉紅提醒重新評估
        it('RN1: 重連成功時由Manager觸發reconnect, Socket不觸發reconnect與error', async function() {
            let fx = await fixture()
            let s = ioClient(fx.url, RECONN)
            let ev = []
            s.on('reconnect', () => ev.push('socket:reconnect'))
            s.on('error', () => ev.push('socket:error'))
            s.io.on('reconnect', () => ev.push('manager:reconnect'))
            await new Promise((resolve) => s.once('connect', resolve))
            fx.sockets[0].conn.close()
            await waitUntil(() => ev.includes('manager:reconnect'), 'manager reconnect')
            await wait(100)
            assert.deepStrictEqual(ev, ['manager:reconnect'])
            s.close()
        })

        it('RN1: 連線失敗時Socket觸發connect_error而非error', async function() {
            let fx = await fixture()
            let url = fx.url
            await fx.close()
            let s = ioClient(url, { reconnection: false })
            let ev = []
            s.on('error', () => ev.push('socket:error'))
            s.on('connect_error', () => ev.push('socket:connect_error'))
            await waitUntil(() => ev.length >= 1, 'connect_error')
            await wait(100)
            assert.deepStrictEqual(ev, ['socket:connect_error'])
            s.close()
        })

    })


    describe('C6 伺服器端函數名稱之綁定(A類: CS4)', function() {

        it('C6: 名單之funcs非陣列者不綁定(不以字串之各字元當函數名稱), 通知opt.error一次, 建構之Promise不落定', async function() {
            for (let funcs of ['abc', { 0: 'x' }]) {
                let fx = await fixture(function(socket, req, fx) {
                    fx.reply(socket, req, { sys: 'sys', funcs })
                })
                let c = counters()
                let pm = new WComorSocketioClient(Object.assign({ url: fx.url, ioSettings: { reconnection: false } }, c.opt))
                await waitUntil(() => c.errors.length >= 1, 'opt.error called')
                assert.strictEqual((await settle(pm, 100)).state, 'pending')
                assert.strictEqual(c.errors.length, 1)
                assert.strictEqual(c.errors[0].code, 'W_COMOR_REMOTE_ERROR')
                assert.strictEqual(c.errors[0].message, 'unknown error')
            }
            await assertNoUnhandled()
        })

        it('C6: funcs內非字串或空字串之元素略過, 巢狀名稱依點號展開', async function() {
            let fx = await fixture(function(socket, req, fx) {
                if (req.func === 'getFuncs') {
                    fx.reply(socket, req, { sys: 'sys', funcs: ['add', 5, null, {}, '', ['z'], 'g.h'] })
                }
            })
            let wo = await new WComorSocketioClient({ url: fx.url, ioSettings: { reconnection: false } })
            assert.deepStrictEqual(Object.keys(wo).sort(), ['add', 'g'])
            assert.strictEqual(typeof wo.add, 'function')
            assert.strictEqual(typeof wo.g.h, 'function')
        })

        it('C6: 各綁定函數以其自己之名稱呼叫(閉包不共用)', async function() {
            let l = await lib({
                funcs: {
                    'a.one': () => Promise.resolve(1),
                    'a.two': () => Promise.resolve(2),
                    'three': () => Promise.resolve(3),
                },
            })
            let wo = await new WComorSocketioClient({ url: l.url, ioSettings: { reconnection: false } })
            assert.strictEqual(await wo.a.one(null), 1)
            assert.strictEqual(await wo.a.two(null), 2)
            assert.strictEqual(await wo.three(null), 3)
        })

    })


    describe('C7 合法呼叫之行為不變(本套件伺服器與使用者端)', function() {

        it('C7: 驗證通過後取得函數(含filterFuncs過濾)並呼叫, 多個使用者端並行', async function() {
            let l = await lib({
                authenticate: (token) => Promise.resolve(token !== 'deny'),
                filterFuncs: (token, funcs) => Promise.resolve(funcs.filter((v) => v.indexOf('Hide') < 0)),
                funcs: {
                    'group.plus': ({ p1, p2 }) => Promise.resolve(p1 * p2),
                    'add': ({ p1, p2 }) => Promise.resolve(p1 + p2),
                    'addHide': ({ p1, p2 }) => Promise.resolve(p1 + p2),
                },
            })
            let c = counters()
            let w1 = await new WComorSocketioClient(Object.assign({ url: l.url, token: 'ok', ioSettings: { reconnection: false } }, c.opt))
            let w2 = await new WComorSocketioClient({ url: l.url, token: 'ok2', ioSettings: { reconnection: false } })
            assert.deepStrictEqual(Object.keys(w1).sort(), ['add', 'group'])
            assert.strictEqual(w1.addHide, undefined)
            let rs = await Promise.all([w1.group.plus({ p1: 3, p2: 4 }), w2.add({ p1: 3, p2: 4 }), w1.add({ p1: 1, p2: 1 })])
            assert.deepStrictEqual(rs, [12, 7, 2])
            assert.strictEqual(c.open, 1)
            await assertNoUnhandled()
        })

    })


    describe('C9 opt之預設值與無效值之debug警告(輸入參數之檢測機制)', function() {

        let TAG = 'w-comor-socketio WComorSocketioClient'
        let open0 = Manager.prototype.open

        beforeEach(function() {
            getOptReader.resetWarned() //警告每行程每鍵只一次, 測試前重設
            Manager.prototype.open = function() { //不連線(只驗opt之讀取)
                return this
            }
        })

        afterEach(function() {
            Manager.prototype.open = open0
        })

        after(function() {
            getOptReader.resetWarned()
        })

        it('C9: 未給url與token時預設為http://localhost:8080與*(不連線, 取自socket.io-client之Manager)', function() {
            let spy = spyClientInternals()
            try {
                new WComorSocketioClient({})
                let socks = Array.from(spy.sockets)
                assert.strictEqual(socks.length, 1)
                assert.strictEqual(socks[0].io.uri, 'http://localhost:8080')
            }
            finally {
                spy.closeAll()
                spy.restore()
            }
        })

        let cases = [
            ['open', 'a function', 'none'],
            ['close', 'a function', 'none'],
            ['error', 'a function', 'none'],
            ['reconn', 'a function', 'none'],
        ]
        cases.forEach(function([key, desc, defDesc]) {
            it(`C9: debug為true時${key}無效之警告為固定詞彙(含預設值描述), 不含傳入之值`, async function() {
                let fx = await fixture()
                let spy = spyClientInternals()
                try {
                    let logs = []
                    let opt = {
                        url: fx.url,
                        debug: true,
                        funLog: function(msg, info) {
                            logs.push({ msg, info })
                        },
                    }
                    opt[key] = 'SECRET-VALUE'
                    new WComorSocketioClient(opt)
                    assert.deepStrictEqual(logs, [{
                        msg: `[${TAG}] invalid opt.${key}: must be ${desc}, using default ${defDesc}`,
                        info: { fn: TAG, reason: 'invalid', key },
                    }])
                    assert.strictEqual(JSON.stringify(logs).includes('SECRET'), false)
                }
                finally {
                    spy.closeAll()
                    spy.restore()
                }
            })
        })

        it('C9: token給了而無效時以拋錯型reject回應, debug為true亦不另警告、不建立連線物件', async function() {
            let logs = []
            let spy = spyClientInternals()
            try {
                let s = await settle(new WComorSocketioClient({
                    token: 987654321,
                    debug: true,
                    funLog: (msg) => logs.push(msg),
                }))
                assert.strictEqual(s.state, 'rejected')
                assert.strictEqual(s.e.message, 'invalid opt.token: must be a non-empty well-formed string')
                assert.deepStrictEqual(logs, [])
                assert.strictEqual(spy.sockets.size, 0)
            }
            finally {
                spy.closeAll()
                spy.restore()
            }
        })

        it('C9: debug為true時未宣告之鍵以固定詞彙提示, 本套件宣告之各鍵皆不提示', function() {
            let logs = []
            let spy = spyClientInternals()
            try {
                let f = () => {}
                new WComorSocketioClient({
                    url: 'http://127.0.0.1:1',
                    token: 'tk',
                    ioSettings: {},
                    open: f,
                    close: f,
                    error: f,
                    reconn: f,
                    debug: true,
                    funLog: (msg, info) => logs.push({ msg, info }),
                    ioSetting: {},
                })
                assert.deepStrictEqual(logs, [{
                    msg: `[${TAG}] invalid opt.ioSetting: unknown option, ignored`,
                    info: { fn: TAG, reason: 'unknown', key: 'ioSetting' },
                }])
            }
            finally {
                spy.closeAll()
                spy.restore()
            }
        })

        it('C9: debug未給或非true時不警告', function() {
            let logs = []
            let funLog = function(msg) {
                logs.push(msg)
            }
            let spy = spyClientInternals()
            try {
                new WComorSocketioClient({ close: 'x', open: 5, funLog })
                new WComorSocketioClient({ close: 'x', open: 5, funLog, debug: 'true' })
                new WComorSocketioClient({ close: 'x', open: 5, funLog, debug: false })
                assert.deepStrictEqual(logs, [])
            }
            finally {
                spy.closeAll()
                spy.restore()
            }
        })

    })


    describe('C10 opt.token與opt之拒絕(規則帳本R13, K3例外: 身分鍵給了而無效即拒)', function() {

        let TOKEN_ERR = 'invalid opt.token: must be a non-empty well-formed string'
        let OPT_ERR = 'invalid opt: must be a readable object'
        let LONE = 'a' + String.fromCharCode(0xD800) //含孤立之代理碼元

        //withCountingGetters, 在opt上為token以外之鍵掛計數之存取器, 供驗證token無效時不再讀其餘之鍵
        function withCountingGetters(base) {
            let reads = []
            for (let k of ['url', 'ioSettings', 'open', 'close', 'error', 'reconn']) {
                Object.defineProperty(base, k, {
                    enumerable: true,
                    get: function() {
                        reads.push(k)
                        return undefined
                    },
                })
            }
            return { opt: base, reads }
        }

        let badTokens = [
            ['空字串', ''],
            ['數字0', 0],
            ['數字', 123],
            ['NaN', NaN],
            ['true', true],
            ['false', false],
            ['BigInt', 10n],
            ['Symbol', Symbol('t')],
            ['物件', { a: 1 }],
            ['陣列', ['tk']],
            ['函數', () => 'tk'],
            ['String物件', new String('tk')], // eslint-disable-line no-new-wrappers
            ['含孤立代理碼元之字串', LONE],
        ]
        badTokens.forEach(function([name, v]) {
            it(`C10: token為${name}時以固定訊息reject, 不讀其餘之鍵、不建立連線物件`, async function() {
                await noNet(async function(spy) {
                    let { opt, reads } = withCountingGetters({ token: v })
                    let s = await settle(new WComorSocketioClient(opt), 500)
                    assert.strictEqual(s.state, 'rejected', `state=${s.state}`)
                    assert.strictEqual(s.e.message, TOKEN_ERR)
                    assert.deepStrictEqual(reads, [])
                    assert.strictEqual(spy.sockets.size, 0)
                    await assertNoUnhandled()
                })
            })
        })

        it('C10: token之存取器讀取拋錯時以固定訊息reject, 不讀其餘之鍵、不建立連線物件', async function() {
            await noNet(async function(spy) {
                let { opt, reads } = withCountingGetters({})
                Object.defineProperty(opt, 'token', {
                    enumerable: true,
                    get: function() {
                        throw new Error('SECRET-GETTER')
                    },
                })
                let s = await settle(new WComorSocketioClient(opt), 500)
                assert.strictEqual(s.state, 'rejected', `state=${s.state}`)
                assert.strictEqual(s.e.message, TOKEN_ERR)
                assert.deepStrictEqual(reads, [])
                assert.strictEqual(spy.sockets.size, 0)
                await assertNoUnhandled()
            })
        })

        let revoked = Proxy.revocable({}, {})
        revoked.revoke()
        let badOpts = [
            ['陣列', []],
            ['數字', 5],
            ['字串', 'x'],
            ['true', true],
            ['函數', () => 1],
            ['Map', new Map([['token', 'tk']])],
            ['類別實例', new (class Opt {
                constructor() {
                    this.token = 'tk'
                }
            })()],
            ['已撤銷之Proxy', revoked.proxy],
        ]
        badOpts.forEach(function([name, v]) {
            it(`C10: opt為${name}(非一般物件)時以固定訊息reject, 不建立連線物件`, async function() {
                await noNet(async function(spy) {
                    let s = await settle(new WComorSocketioClient(v), 500)
                    assert.strictEqual(s.state, 'rejected', `state=${s.state}`)
                    assert.strictEqual(s.e.message, OPT_ERR)
                    assert.strictEqual(spy.sockets.size, 0)
                    await assertNoUnhandled()
                })
            })
        })

        //未給者取預設: 不發起連線, 以觸發socket之connect事件使其送出getFuncs請求, 由送出內容取得token
        let absents = [['未帶opt', []], ['opt為undefined', [undefined]], ['opt為null', [null]], ['opt為{}', [{}]], ['token為undefined', [{ token: undefined }]], ['token為null', [{ token: null }]]]
        absents.forEach(function([name, args]) {
            it(`C10: ${name}時各鍵取預設(url為http://localhost:8080、token為*)`, async function() {
                await noNet(async function(spy) {
                    let origSend = IoSocket.prototype.send
                    let sent = []
                    IoSocket.prototype.send = function(m) {
                        sent.push(m)
                        return this
                    }
                    try {
                        let pm = new WComorSocketioClient(...args)
                        let socks = Array.from(spy.sockets)
                        assert.strictEqual(socks.length, 1)
                        assert.strictEqual(socks[0].io.uri, 'http://localhost:8080')
                        socks[0].emitReserved('connect')
                        assert.strictEqual(sent.length, 1)
                        assert.strictEqual(JSON.parse(sent[0]).token, '*')
                        assert.strictEqual(JSON.parse(sent[0]).func, 'getFuncs')
                        assert.strictEqual((await settle(pm, 20)).state, 'pending')
                    }
                    finally {
                        IoSocket.prototype.send = origSend
                    }
                    await assertNoUnhandled()
                })
            })
        })

        let goodTokens = [['中文', '使用者-甲'], ['只含空白', '  '], ['含空白', 'a b'], ['含NUL', 'a\u{0}b'], ['表情符號(成對代理碼元)', 'tk-' + String.fromCodePoint(0x1F511)], ['補充平面漢字', String.fromCodePoint(0x20BB7)]]
        goodTokens.forEach(function([name, v]) {
            it(`C10: token為${name}時原樣送出`, async function() {
                let fx = await fixture()
                await new WComorSocketioClient({ url: fx.url, token: v, ioSettings: { reconnection: false } })
                assert.strictEqual(fx.received[0].token, v)
                await assertNoUnhandled()
            })
        })

        it('C10: token未給(undefined、null)時經真實連線送出*', async function() {
            for (let token of [undefined, null]) {
                let fx = await fixture()
                await new WComorSocketioClient({ url: fx.url, token, ioSettings: { reconnection: false } })
                assert.strictEqual(fx.received[0].token, '*')
            }
            await assertNoUnhandled()
        })

        it('C10: token無效時不對伺服器建立任何連線', async function() {
            let fx = await fixture()
            let connections = 0
            fx.io.engine.on('connection', function() {
                connections++
            })
            let s = await settle(new WComorSocketioClient({ url: fx.url, token: '', ioSettings: { reconnection: false } }), 500)
            assert.strictEqual(s.state, 'rejected')
            //以另一合法連線之建立作同步, 確認在此之前沒有來自無效token之連線
            await new WComorSocketioClient({ url: fx.url, ioSettings: { reconnection: false } })
            assert.strictEqual(connections, 1)
            await assertNoUnhandled()
        })

    })

})
