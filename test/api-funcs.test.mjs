//伺服器端之opt.funcs: 名單與函數本體於建立時一次取妥, 其後之增刪改不影響已建立之服務; 名單與opt.filterFuncs結果之交集
//規則帳本: sgud/rule/rulebook_server.md R30
import assert from 'assert/strict'
import WComorSocketioServer from '../src/WComorSocketioServer.mjs'
import WComorSocketioClient from '../src/WComorSocketioClient.mjs'
import { startLib, openRaw } from './tools/comorSocketioTools.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


useNetGuard()


let closers = [] //本案之收尾函數


//start, 起伺服器: connect()建立一個使用者端並取得操作物件, list()直接要求名單而取得回覆內之原樣陣列, call(名稱)直接呼叫而取得整則回覆
async function start(opt) {
    let l = await startLib(WComorSocketioServer, { authenticate: () => true, funLog: () => {}, ...opt })
    closers.push(l.stop)
    let raw = null
    let call = async function(func) {
        if (raw === null) {
            raw = await openRaw(l.url)
            closers.push(raw.close)
        }
        return await raw.rpc(func, null)
    }
    return {
        connect: async function() {
            let pm = new WComorSocketioClient({ url: l.url, token: 'ok', ioSettings: { reconnection: false } })
            closers.push(() => pm.close())
            return await pm
        },
        list: async () => (await call('getFuncs')).output.funcs,
        call,
    }
}


describe('api-funcs: 伺服器端之名單與函數本體於建立時取一次', function() {

    afterEach(async function() {
        for (let f of closers.splice(0).reverse()) {
            await f()
        }
    })

    it('其後增加、刪除、改寫opt.funcs之成員: 名單與所執行之函數皆不變, 已連線者與新連線者相同', async function() {
        let funcs = { a: () => 'a1', b: () => 'b1', c: () => 'c1', n: 1 }
        let s = await start({ funcs })
        let wo = await s.connect()
        let runs = async (o) => [Object.keys(o), await o.a(), await o.b(), await o.c()]
        let want = [['a', 'b', 'c'], 'a1', 'b1', 'c1']
        assert.deepEqual(await runs(wo), want)

        funcs.a = () => 'a2'
        delete funcs.b
        funcs.c = 'not a function'
        funcs.n = () => 'n2'
        funcs.d = () => 'd2'
        assert.deepEqual(await runs(wo), want)
        assert.deepEqual(await s.list(), ['a', 'b', 'c'])
        assert.deepEqual(await runs(await s.connect()), want)
    })

    it('以存取器給之成員只於建立時讀取一次, 不逐次呼叫讀取', async function() {
        let reads = 0
        let funcs = {
            get f() {
                reads++
                let n = reads
                return () => n
            },
        }
        let s = await start({ funcs })
        let n = reads
        let wo = await s.connect()
        assert.deepEqual([await wo.f(), await wo.f(), await wo.f()], [n, n, n])
        assert.deepEqual([n, reads], [1, 1])
    })

    it('函數內之this為所給之opt.funcs本身: 可取得其他成員, 函數寫入者保留, 其後於opt.funcs之增改看得到', async function() {
        let that = null
        let funcs = {
            v: 'v1',
            get: function(k) {
                that = this
                return this[k]
            },
            put: function({ k, v }) {
                this[k] = v
            },
            other: () => 'other',
            viaThis: function() {
                return this.other()
            },
        }
        let s = await start({ funcs })
        let wo = await s.connect()
        assert.equal(await wo.get('v'), 'v1')
        assert.equal(await wo.viaThis(), 'other')
        assert.equal(that === funcs, true)

        //函數寫入this者, 其後之呼叫看得到
        await wo.put({ k: 'w', v: 'w1' })
        assert.equal(await wo.get('w'), 'w1')
        assert.equal(funcs.w, 'w1')

        //其後於opt.funcs之改動
        funcs.v = 'v2'
        assert.equal(await wo.get('v'), 'v2')
    })

    it('名稱為空字串之函數不能呼叫, 其餘照常', async function() {
        let n = 0
        let s = await start({
            funcs: {
                '': () => {
                    n++
                },
                'a': () => 'a1',
            },
        })
        let r = await s.call('')
        assert.deepEqual([r.output, r.reject, n], [{ err: 'can not find function' }, true, 0])
        assert.equal((await s.call('a')).output, 'a1')
    })

    it('各token之名單為opt.filterFuncs之結果與可用函數之交集: 次序與重複者維持, 其餘略去', async function() {
        let given = null
        let result = ['c', 'x', 'a', 'c', 'getFuncs', 'toString', '__proto__', 'n', 'a']
        let s = await start({
            funcs: { a: () => 'a', b: () => 'b', c: () => 'c', n: 1 },
            filterFuncs: (token, funcs) => {
                given = funcs
                return result
            },
        })
        assert.deepEqual(await s.list(), ['c', 'a', 'c', 'a'])
        assert.deepEqual(given, ['a', 'b', 'c'])
        assert.deepEqual(Object.keys(await s.connect()).sort(), ['a', 'c'])
    })

    it('opt.filterFuncs之300組隨機結果, 名單與逐一以includes挑出者相同', async function() {
        let names = ['a', 'b', 'c', 'g.a', 'g.b', '中', ' ', '0', '10', 'constructor']
        let odds = ['x', '', 'getFuncs', 'A', ' a', null, undefined, NaN, 0, 10, true, [], ['a'], {}, Object('a'), 'hasOwnProperty']
        let seed = 20270101
        let rnd = (n) => {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
            return Math.floor(seed / 4294967296 * n)
        }
        let all = [...names, ...names, ...odds]
        let result = null
        let s = await start({ funcs: Object.fromEntries(names.map((n) => [n, () => n])), filterFuncs: () => result })
        let kinds = new Set()
        for (let i = 0; i < 300; i++) {
            result = Array.from({ length: rnd(16) }, () => all[rnd(all.length)])
            let want = result.filter((n) => names.includes(n))
            assert.deepEqual(await s.list(), want, JSON.stringify(result))
            kinds.add(want.length === 0 ? 'empty' : new Set(want).size < want.length ? 'repeated' : 'plain')
        }
        assert.equal(kinds.size, 3) //三種皆有
    })

})
