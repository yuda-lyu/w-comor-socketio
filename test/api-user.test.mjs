//由token取得使用者(opt.getUserIdByToken): 函數以第2引數{ userId }得知呼叫者, 取不到者不執行
//規則帳本: sgud/rule/rulebook_server.md R34
import assert from 'assert/strict'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WComorSocketioServer from '../src/WComorSocketioServer.mjs'
import { HOST, TAG, mkSink, settle, wait } from './tools/comorSocketioTools.mjs'
import { tt, defer, lib, client, assertCallErr } from './tools/caseHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


useNetGuard()


let REMOTE = 'W_COMOR_REMOTE_ERROR'
let UNKNOWN = 'can not identify user'


//start, 起伺服器, 回傳{ sink, connect(token) }, connect建立一個使用者端並取得操作物件
async function start(opt) {
    getOptReader.resetWarned()
    let sink = mkSink()
    let l = await lib({ funLog: sink.fn, ...opt })
    return { sink, connect: async (token) => client(l.url, { token }).pm }
}


describe('api-user: opt.getUserIdByToken', function() {

    tt('未給者函數只收到input; 給了者另收到{ userId }, 每次為新物件而不含token', async function() {
        let got = []
        let f = function(...args) {
            got.push(args)
        }
        for (let getUserIdByToken of [undefined, null, (token) => `id of ${token}`, async (token) => `id of ${token}`, (token) => ({ then: (r) => r(`id of ${token}`) })]) {
            got.length = 0
            let s = await start({ getUserIdByToken, funcs: { f } })
            let wo = await s.connect('tk')
            await wo.f({ a: 1 })
            await wo.f()
            let more = getUserIdByToken ? [{ userId: 'id of tk' }] : []
            assert.deepEqual(got, [[{ a: 1 }, ...more], [null, ...more]])
            assert.equal(got[0][1] === got[1][1], !getUserIdByToken)
            assert.deepEqual(s.sink.msgs, [])
        }
    })

    tt('給了而不是函數者以固定訊息拒絕啟動', async function() {
        for (let v of ['SECRET', 5, true, {}, [], false, 0, '']) {
            let r = await settle(new WComorSocketioServer({ port: 0, host: HOST, authenticate: () => true, getUserIdByToken: v }))
            if (r.state === 'resolved') {
                defer(r.v.close)
            }
            assert.equal(r.state, 'rejected', String(v))
            assert.equal(r.e.message, 'invalid opt.getUserIdByToken: must be a function')
        }
    })

    tt('於authenticate與filterFuncs之後、函數之前執行, 每次呼叫恰一次; 取名單與先被拒絕之呼叫不執行', async function() {
        let log = []
        let pass = true
        let s = await start({
            authenticate: (token) => {
                log.push(`authenticate ${token}`)
                return pass
            },
            filterFuncs: (token, names) => {
                log.push('filterFuncs')
                return names.filter((v) => v !== 'hidden')
            },
            getUserIdByToken: (...args) => {
                log.push(`getUserIdByToken ${args.join()}`)
                return 'u'
            },
            funcs: { f: () => log.push('f'), hidden: () => log.push('hidden') },
        })
        let wo = await s.connect('tk')
        assert.deepEqual(log, ['authenticate tk', 'authenticate tk', 'filterFuncs']) //連線時一次, 取名單一次
        for (let i = 0; i < 2; i++) {
            log.length = 0
            await wo.f()
            assert.deepEqual(log, ['authenticate tk', 'filterFuncs', 'getUserIdByToken tk', 'f'])
        }
        log.length = 0
        pass = false
        assertCallErr(await settle(wo.f()), REMOTE, 'can not authenticate token')
        assert.deepEqual(log, ['authenticate tk'])
        assert.equal(wo.hidden, undefined)
    })

    tt('其他結果、拋錯、拒絕或逾時: 函數不執行, 該次呼叫以固定訊息失敗, 留一筆紀錄而連線不中斷', async function() {
        let SECRET = 'SECRET-user-text'
        let what = 'getUserIdByToken (result is not a non-empty string)'
        let rows = [
            ...[undefined, null, '', 0, 7, true, false, {}, { userId: 'u' }, ['u'], Object('u'), 1n].map((v) => [() => v, what, 'Error']),
            [async () => '', what, 'Error'],
            [() => {
                throw new TypeError(SECRET)
            }, 'getUserIdByToken', 'TypeError'],
            [() => Promise.reject(new RangeError(SECRET)), 'getUserIdByToken', 'RangeError'],
            [() => ({ then: (resolve, reject) => reject(new RangeError(SECRET)) }), 'getUserIdByToken', 'RangeError'],
            [() => new Promise(() => {}), 'getUserIdByToken (timeout)', 'Error'],
        ]
        let now = null
        let runs = 0
        let s = await start({ checkTimeoutMs: 60, getUserIdByToken: () => now(), funcs: { f: () => ++runs } })
        let wo = await s.connect('SECRET-token')
        for (let [fn, label, errType] of rows) {
            now = fn
            let n = s.sink.msgs.length
            assertCallErr(await settle(wo.f({ userId: 'u' })), REMOTE, UNKNOWN)
            assert.deepEqual(s.sink.msgs.slice(n), [`[${TAG}] ${label} failed`])
            let info = s.sink.infos[n]
            assert.deepEqual([info.reason, info.errType], ['getUserIdByToken', errType])
            assert.equal(JSON.stringify(info).includes('SECRET'), false)
        }
        assert.equal(runs, 0)

        //其後取得到者照常
        now = () => 'u'
        assert.equal(await wo.f(), 1)
    })

    tt('使用者端於input自報之userId與所給之第2引數皆不作用', async function() {
        let s = await start({ getUserIdByToken: (token) => `id of ${token}`, funcs: { who: (input, ctx) => [input, ctx] } })
        let wo = await s.connect('a')
        assert.deepEqual(await wo.who({ userId: 'id of b', token: 'b' }, { userId: 'id of b' }), [{ userId: 'id of b', token: 'b' }, { userId: 'id of a' }])
    })

    tt('兩個使用者端同時呼叫, 各得自己之userId', async function() {
        let waits = []
        let s = await start({
            getUserIdByToken: async (token) => {
                await wait(token === 'a' ? 20 : 1) //先到者後完成
                return `id of ${token}`
            },
            funcs: {
                who: (input, ctx) => new Promise((resolve) => {
                    waits.push(() => resolve([input, ctx.userId]))
                    if (waits.length === 4) { //全部執行中才一併完成
                        waits.forEach((f) => f())
                    }
                }),
            },
        })
        let [a, b] = [await s.connect('a'), await s.connect('b')]
        assert.deepEqual(await Promise.all([a.who(1), b.who(2), a.who(3), b.who(4)]), [[1, 'id of a'], [2, 'id of b'], [3, 'id of a'], [4, 'id of b']])
    })

    tt('未給opt.authenticate者亦可用, 未設驗證之提示照常', async function() {
        let s = await start({ authenticate: undefined, getUserIdByToken: (token) => `id of ${token}`, funcs: { who: (input, ctx) => ctx.userId } })
        assert.equal(await (await s.connect('x')).who(), 'id of x')
        assert.deepEqual(s.sink.infos, [{ fn: TAG, reason: 'noAuthenticate' }])
    })

})
