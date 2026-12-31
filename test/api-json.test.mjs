//輸入與結果依JSON.stringify之規則傳輸(README〈輸入與結果之傳輸〉之表)
//規則帳本: sgud/rule/rulebook.md R15
import assert from 'assert/strict'
import WComorSocketioServer from '../src/WComorSocketioServer.mjs'
import WComorSocketioClient from '../src/WComorSocketioClient.mjs'
import { startLib } from './tools/comorSocketioTools.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


useNetGuard()


let closers = [] //本案之收尾函數


//start, 起伺服器: connect()建立一個使用者端並取得操作物件
async function start(opt) {
    let l = await startLib(WComorSocketioServer, { authenticate: () => true, funLog: () => {}, ...opt })
    closers.push(l.stop)
    return {
        connect: async function() {
            let pm = new WComorSocketioClient({ url: l.url, token: 'ok', ioSettings: { reconnection: false } })
            closers.push(() => pm.close())
            return await pm
        },
    }
}


//ROWS, [說明, 給出之值, 收到之值], 給出之值皆包於物件或陣列之內, 最外層者另列於各組
class Any {}
let ROWS = [
    ['物件內為undefined、函數、類別或Symbol之成員', { a: undefined, b: () => 1, c: Any, d: Symbol('s'), e: 1 }, { e: 1 }],
    ['陣列內之undefined、函數、類別與Symbol', [undefined, () => 1, Any, Symbol('s'), 1], [null, null, null, null, 1]],
    ['NaN與正負無限大', [NaN, Infinity, -Infinity], [null, null, null]],
    ['負零', [-0], [0]],
    ['Date', [new Date(1), new Date(NaN)], ['1970-01-01T00:00:00.001Z', null]],
    ['Map、Set、RegExp與Error', [new Map([[1, 2]]), new Set([1]), /a/, new Error('m')], [{}, {}, {}, {}]],
    ['有toJSON之物件', [{ v: 1, toJSON: () => ({ w: 2 }) }], [{ w: 2 }]],
    ['一般之值', { a: ['', 'é中𠮷', 0, 1.5, true, false, null, {}, []] }, { a: ['', 'é中𠮷', 0, 1.5, true, false, null, {}, []] }],
]


//genBads, 整個值無法表示者
function genBads() {
    let loop = {}
    loop.a = loop
    return [() => 1, Any, Symbol('s'), { toJSON: () => undefined }, 1n, { a: [1n] }, loop, {
        toJSON: () => {
            throw new Error('x')
        },
    }]
}


describe('api-json: 輸入與結果之值經傳輸後成為何值', function() {

    afterEach(async function() {
        for (let f of closers.splice(0).reverse()) {
            await f()
        }
    })

    //boot2, 起伺服器並連線: echo記下所收到之輸入並原樣回傳, make回傳預先放妥之值
    async function boot2() {
        let seen = []
        let box = { v: null }
        let s = await start({
            funcs: {
                echo: (v) => {
                    seen.push(v)
                    return v
                },
                make: () => box.v,
            },
        })
        return { wo: await s.connect(), seen, box }
    }

    for (let [name, v, want] of ROWS) {
        it(`作為輸入與作為結果: ${name}`, async function() {
            let { wo, seen, box } = await boot2()
            assert.deepEqual(await wo.echo(v), want)
            assert.deepEqual(seen, [want])
            box.v = v
            assert.deepEqual(await wo.make(null), want)

            //陣列之各元素單獨作為整個輸入與整個結果, 函數、類別、Symbol與undefined除外(見下案)
            for (let i = 0; Array.isArray(v) && i < v.length; i++) {
                if (v[i] === undefined || typeof v[i] === 'function' || typeof v[i] === 'symbol') {
                    continue
                }
                assert.deepEqual(await wo.echo(v[i]), want[i])
                assert.deepEqual(seen.at(-1), want[i])
                box.v = v[i]
                assert.deepEqual(await wo.make(null), want[i])
            }
        })
    }

    it('整個值無法表示者: 作為輸入者不送出而函數不執行, 作為結果者該次呼叫失敗', async function() {
        let { wo, seen, box } = await boot2()
        for (let v of genBads()) {
            await assert.rejects(wo.echo(v), { code: 'W_COMOR_INVALID_INPUT', message: 'can not serialize input' })
            box.v = v
            await assert.rejects(wo.make(null), { code: 'W_COMOR_REMOTE_ERROR', message: 'can not serialize output' })
        }
        assert.deepEqual(seen, [])
        assert.equal(await wo.echo('after'), 'after')
    })

    it('輸入含名為__proto__之鍵者: 函數收到者為同名之自有鍵, 不改變任何物件之原型', async function() {
        let { wo, seen } = await boot2()
        let r = await wo.echo(JSON.parse('{"__proto__":{"x":1},"a":1}'))
        for (let v of [seen[0], r]) {
            assert.deepEqual(Object.keys(v), ['__proto__', 'a'])
            assert.equal(Object.getPrototypeOf(v), Object.prototype)
            assert.equal(v.x, undefined)
        }
        assert.equal({}.x, undefined)
    })

})
