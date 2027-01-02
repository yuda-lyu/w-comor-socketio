//單則訊息之元素數上限(opt.maxNodes): 元素數為字串以外之「{」「[」「,」之個數, 超過者不解析、不執行, 只使該次呼叫失敗
//規則帳本: sgud/rule/rulebook_server.md R33
import assert from 'assert/strict'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import { TAG, mkSink, settle, assertFail } from './tools/comorSocketioTools.mjs'
import { tt, lib, raw, client, assertCallErr } from './tools/caseHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


//只以低上限測試, 不造大量元素之訊息
useNetGuard()


let BASE = 4 //呼叫本身之元素數: {"token":…,"_id":…,"func":…,"input":…}
let LIMIT = 1000
let REMOTE = 'W_COMOR_REMOTE_ERROR'
let TOO_MANY = 'too many elements in message'
let LABEL = `[${TAG}] execFunction (${TOO_MANY}) failed`


//list, 恰占n個元素之輸入
function list(n) {
    return Array.from({ length: n }, () => 0)
}


//start, 起伺服器並連上一個使用者端
async function start(opt) {
    getOptReader.resetWarned()
    let sink = mkSink()
    let l = await lib({ funLog: sink.fn, ...opt })
    let { pm, c } = client(l.url)
    return { l, sink, c, wo: await pm }
}


describe('api-nodes: opt.maxNodes', function() {

    tt('恰等於上限者照常; 多一個者該次呼叫失敗, 函數不執行, 留一筆不含內容之紀錄, 連線不中斷而其後之呼叫照常', async function() {
        let runs = 0
        let len = (v) => {
            runs++
            return v.length
        }
        let { wo, sink, c } = await start({ maxNodes: LIMIT, funcs: { len } })
        assert.equal(await wo.len(list(LIMIT - BASE)), LIMIT - BASE)
        assert.deepEqual([runs, sink.msgs], [1, []])

        assertCallErr(await settle(wo.len([...list(LIMIT - BASE), 'MARK'])), REMOTE, TOO_MANY)
        assert.equal(runs, 1)
        assert.deepEqual(sink.msgs, [LABEL]) //只送一次, 不重試
        assert.deepEqual(sink.infos, [{ fn: TAG, reason: 'execFunction', errType: 'Error' }])
        assert.equal(sink.errs[0].message, TOO_MANY)

        assert.equal(await wo.len([1]), 1)
        assert.deepEqual([runs, sink.msgs.length], [2, 1])
        assert.deepEqual(c, { open: 1, close: 0, reconn: 0, errors: [] })
    })

    tt('字串內之括號與逗號不計, 字串外者計入', async function() {
        let { wo, sink } = await start({ maxNodes: LIMIT, funcs: { len: (v) => v.length } })
        assert.equal(await wo.len('{[,"\\'.repeat(5000)), 25000)
        assert.equal(await wo.len(['{[,'.repeat(5000)]), 1)
        assert.deepEqual(sink.msgs, [])
        for (let v of [list(LIMIT), Array(LIMIT).fill({}), { a: Array(LIMIT).fill([]) }]) {
            assertCallErr(await settle(wo.len(v)), REMOTE, TOO_MANY)
        }
    })

    tt('同一使用者端之其他呼叫不受影響: 執行中者照常完成, 同時送出者照常成功', async function() {
        let release = null
        let begun = null
        let begin = new Promise((resolve) => {
            begun = resolve
        })
        let { wo } = await start({
            maxNodes: LIMIT,
            funcs: {
                slow: () => new Promise((resolve) => {
                    release = () => resolve('slow done')
                    begun()
                }),
                echo: (v) => v,
            },
        })
        let pm = wo.slow()
        await begin
        let [bad, good] = await Promise.all([settle(wo.echo(list(LIMIT))), wo.echo('ok')])
        assertCallErr(bad, REMOTE, TOO_MANY)
        assert.equal(good, 'ok')
        release()
        assert.equal(await pm, 'slow done')
    })

    tt('未給或不是正整數者, 上限為5000000; 後者於opt.debug為true時提示一次', async function() {
        for (let maxNodes of [undefined, null, 0, -1, 1.5, '', 'x', NaN, Infinity, true, [5], {}]) {
            let { wo, sink } = await start({ maxNodes, debug: true, funcs: { len: (v) => v.length } })
            assert.equal(await wo.len(list(3000)), 3000, String(maxNodes))
            assert.deepEqual(sink.msgs, maxNodes === undefined || maxNodes === null ? [] : [`[${TAG}] invalid opt.maxNodes: must be a positive integer, using default 5000000`], String(maxNodes))
        }

        //對照: 有效之值(整數字串亦可)不提示而生效
        for (let maxNodes of [LIMIT, String(LIMIT)]) {
            let { wo, sink } = await start({ maxNodes, debug: true, funcs: { len: (v) => v.length } })
            assertCallErr(await settle(wo.len(list(3000))), REMOTE, TOO_MANY)
            assert.deepEqual(sink.msgs, [LABEL])
        }
    })

    tt('看不出是哪一次呼叫者(沒有_id、_id不是字串、不是物件)不回覆, 同無法解析之訊息, 仍留一筆紀錄; 看得出者回覆恰一則, 皆不驗證', async function() {
        let asked = 0
        let sink = mkSink()
        let l = await lib({ maxNodes: LIMIT, authenticate: () => ++asked > 0, funcs: { f: () => 1 }, funLog: sink.fn })
        let r = await raw(l)
        let many = JSON.stringify(list(LIMIT + 1))
        for (let text of [`{"func":"f","input":${many}}`, `{"_id":5,"func":"f","input":${many}}`, `{"_id":"","func":"f","input":${many}}`, many]) {
            r.send(text)
        }
        r.send(`{"token":"t","_id":"a","func":"f","input":${many}}`)
        assertFail(await r.waitMsg((m) => m._id === 'a'), TOO_MANY)
        assert.deepEqual([r.raws, asked], [[`{"_id":"a","output":{"err":"${TOO_MANY}"},"reject":true}`], 0])
        assert.deepEqual(sink.msgs, Array(5).fill(LABEL))
        assert.equal((await r.rpc('f', null)).output, 1)
    })

})
