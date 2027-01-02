//與共用核心(w-comor-core)之接線: 各檢查函數每則請求之呼叫次數、固定訊息、連線變更通知之失敗、沒有output之回覆、外部伺服器之判定
//規則帳本: sgud/rule/rulebook.md R37; rulebook_server.md R2、R3、R7
import assert from 'assert/strict'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WComorSocketioServer from '../src/WComorSocketioServer.mjs'
import { HOST, TAG, mkSink, settle, waitUntil } from './tools/comorSocketioTools.mjs'
import { tt, lib, raw, client, fixture, assertCallErr } from './tools/caseHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


useNetGuard()


//boom
function boom() {
    throw new Error('SECRET')
}


//NIL, 不是錯誤物件之拋出值
let NIL = null


describe('api-core', function() {

    beforeEach(function() {
        getOptReader.resetWarned()
    })


    tt('連線驗證一次; 每則請求依序驗證、過濾各一次, 呼叫函數者另取得呼叫者一次, 取名單者不取得呼叫者', async function() {
        let log = []
        let l = await lib({
            authenticate: (token) => log.push(`a ${token}`) > 0,
            filterFuncs: (token, names) => {
                log.push(`f ${token}`)
                return names
            },
            getUserIdByToken: (token) => {
                log.push(`u ${token}`)
                return 'id'
            },
            funcs: { who: (input, ctx) => ctx },
        })
        let r = await raw(l, { auth: { token: 'join' } })
        assert.deepEqual(log, ['a join'])
        for (let [func, want] of [['who', ['a tk', 'f tk', 'u tk']], ['getFuncs', ['a tk', 'f tk']], ['none', ['a tk', 'f tk']]]) {
            log.length = 0
            await r.rpc(func, null, 'tk')
            assert.deepEqual(log, want, func)
        }
    })


    tt('未設驗證之提示恰一次, 於開始監聽之前, 不因連線與請求而再輸出', async function() {
        let sink = mkSink()
        let l = await lib({ authenticate: undefined, getUserIdByToken: () => 'id', funLog: sink.fn, funcs: { f: () => 1 } })
        assert.deepEqual(sink.infos, [{ fn: TAG, reason: 'noAuthenticate' }])
        let r = await raw(l)
        await r.rpc('f', null)
        assert.equal(sink.msgs.length, 1)
    })


    //列: [案名, opt.onClientChange, 錯誤類型(不是錯誤物件者不查)]
    for (let [name, onClientChange, errType] of [
        ['同步拋錯', boom, 'Error'],
        ['拒絕', async () => boom(), 'Error'],
        ['回傳只有then之物件而拒絕', () => ({ then: (resolve, reject) => reject(new TypeError('SECRET')) }), 'TypeError'],
        ['以null拒絕', () => Promise.reject(null), undefined],
        ['拋出null', () => {
            throw NIL
        }, undefined],
    ]) {
        tt(`opt.onClientChange${name}: 連線與請求照常, 每次通知留一筆紀錄, 沒有未處理之拒絕`, async function() {
            let sink = mkSink()
            let l = await lib({ onClientChange, funLog: sink.fn, funcs: { f: () => 1 } })
            for (let i = 1; i <= 2; i++) {
                let r = await raw(l)
                assert.equal((await r.rpc('f', null)).output, 1)
                r.close()
                await sink.waitFor(i * 2)
            }
            assert.deepEqual(sink.msgs, Array(4).fill(`[${TAG}] onClientChange failed`))
            for (let info of sink.infos) {
                assert.equal(info.reason, 'onClientChange')
                if (errType !== undefined) {
                    assert.equal(info.errType, errType)
                }
                assert.equal(JSON.stringify(info).includes('SECRET'), false)
            }
        })
    }


    tt('函數回傳undefined: 回覆不帶output亦不帶reject, 使用者端得undefined; 回傳null者照常帶null', async function() {
        let l = await lib({ funcs: { u: () => undefined, au: async () => {}, n: () => null } })
        let r = await raw(l)
        for (let func of ['u', 'au', 'n']) {
            await r.rpc(func, null)
        }
        assert.deepEqual(r.raws, ['{"_id":"id-1"}', '{"_id":"id-2"}', '{"_id":"id-3","output":null}'])
        let wo = await client(l.url).pm
        assert.deepEqual([await wo.u(), await wo.au(), await wo.n()], [undefined, undefined, null])
    })


    tt('取名單時伺服器端之回覆既無output亦無reject者, 仍為取得名單失敗', async function() {
        let fx = await fixture((socket, req) => socket.send(JSON.stringify({ _id: req._id })))
        let { pm, c } = client(fx.url)
        await waitUntil(() => c.errors.length === 1, 'notified')
        assertCallErr({ state: 'rejected', e: c.errors[0] }, 'W_COMOR_REMOTE_ERROR', 'unknown error')
        assert.equal((await settle(pm, 1)).state, 'pending')
    })


    it('opt.serverHapi讀取即拋錯者同不是hapi伺服器者拒絕, 假值同未給', async function() {
        let getter = (k) => Object.defineProperty({ start: () => {}, ext: () => {}, listener: { listen: () => {}, listeners: () => [] } }, k, { get: boom })
        let { proxy, revoke } = Proxy.revocable({}, {})
        revoke()
        for (let given of [
            { serverHapi: getter('start') },
            { serverHapi: getter('ext') },
            { serverHapi: getter('listener') },
            { serverHapi: proxy },
            { serverHapi: {} },
            { serverHapi: 5 },
            Object.defineProperty({}, 'serverHapi', { enumerable: true, get: boom }),
        ]) {
            let opt = Object.defineProperties({ port: 0, host: HOST, funLog: () => {} }, Object.getOwnPropertyDescriptors(given))
            let s = await settle(new WComorSocketioServer(opt))
            if (s.state === 'resolved') {
                await s.v.close()
            }
            assert.equal(s.state, 'rejected')
            assert.equal(s.e.message, 'invalid opt.serverHapi: must be a hapi server')
        }
        for (let serverHapi of [false, 0, '', null, undefined]) {
            let srv = await new WComorSocketioServer({ serverHapi, port: 0, host: HOST, funLog: () => {} })
            assert.ok(srv.port > 0)
            await srv.close()
        }
    })

})
