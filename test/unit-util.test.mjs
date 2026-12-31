//兩端共用之函數(src/util): 訊息之組出與關閉函數, 不起任何連線
//規則帳本: sgud/rule/rulebook.md
import assert from 'assert/strict'
import genClose from '../src/util/genClose.mjs'
import isUrlPath from '../src/util/isUrlPath.mjs'
import packField from '../src/util/packField.mjs'
import packReply from '../src/util/packReply.mjs'


let SER = { output: { err: 'can not serialize output' }, reject: true }


//genToJSON, 帶toJSON之物件, 逐次回傳vals之各值(用盡後維持最後一個), 並記其執行次數與所收之鍵名
function genToJSON(...vals) {
    let keys = []
    return {
        keys,
        v: {
            toJSON: function(k) {
                keys.push(k)
                return vals[Math.min(keys.length, vals.length) - 1]
            },
        },
    }
}


//genBad, 無法序列化之值
function genBad() {
    let loop = {}
    loop.a = loop
    let boom = () => {
        throw new Error('x')
    }
    return [10n, { a: 10n }, loop, { toJSON: boom }, Object.defineProperty({}, 'a', { enumerable: true, get: boom })]
}


//genGone, 序列化後消失之值
function genGone() {
    return [undefined, () => 1, class {}, Symbol('a'), { toJSON: () => undefined }, { toJSON: () => () => 1 }, { toJSON: () => Symbol('a') }]
}


describe('unit-util', function() {


    describe('isUrlPath', function() {

        it('以/起首且與解析後之路徑逐字相同者為true', function() {
            for (let v of ['/', '/a', '/a/', '/a/b/', '//a', '/a//b', '/a.b', '/...', '/a%20b', '/%E4%B8%AD', '/a-_~!$&()*+,;=:@b', '/a|b', '/a\'b', '/a[b]']) {
                assert.equal(isUrlPath(v), true, v)
            }
        })

        it('不是字串、不以/起首、含?、#、空白、控制字元、反斜線、非ASCII字元、其他須編碼之字元、.與..之路徑段(含其百分比編碼)者為false', function() {
            for (let v of [undefined, null, 1, ['/a'], '', 'a', ' /a', '/a ', '/a b', '/a?b', '/a#b', '/a\tb', '/a\nb', '/a\0b', '/a\\b', '/中', '/é', '/a"b', '/a<b', '/a{b', '/a`b', '/./a', '/a/.', '/../a', '/a/..', '/%2e/a', '/a/%2E%2e']) {
                assert.equal(isUrlPath(v), false, String(v))
            }
        })

    })


    describe('packField', function() {

        it('可序列化之值: 所得與把該鍵放在最後而一次序列化者逐字相同', function() {
            let bases = [{}, { a: 1 }, { token: '中"\\', _id: 'x', func: 'g.f' }, { a: {}, b: [] }, { a: undefined }]
            let vals = [null, 0, -0, '', 'x"\\\n', false, true, [], {}, [undefined, () => 1], { a: undefined }, { a: { b: [1, null] } }, NaN, new Date(0), { toJSON: () => null }, { toJSON: () => ({}) }, '\ud800']
            for (let base of bases) {
                for (let v of vals) {
                    for (let key of ['input', 'output']) {
                        assert.equal(packField(base, key, v), JSON.stringify({ ...base, [key]: v }))
                    }
                }
            }
        })

        it('序列化後消失者與無法序列化者(含base無法序列化者): 回傳null而不拋錯', function() {
            for (let v of [...genGone(), ...genBad()]) {
                assert.equal(packField({ a: 1 }, 'input', v), null)
                assert.equal(packField({}, 'input', v), null)
            }
            for (let a of genBad()) {
                assert.equal(packField({ a }, 'input', 1), null)
            }
        })

        it('toJSON恰執行一次, 所判定者即所送出者', function() {
            for (let [vals, want] of [[['first', 'second'], '{"a":1,"input":"first"}'], [['first', undefined], '{"a":1,"input":"first"}'], [[undefined, 'second'], null]]) {
                let { keys, v } = genToJSON(...vals)
                assert.equal(packField({ a: 1 }, 'input', v), want)
                assert.deepEqual(keys, ['input'])
            }
        })

    })


    describe('packReply', function() {

        it('正常完成者只有_id與output, 沒有完成者另帶reject: true; 沒有_id者無該鍵', function() {
            assert.equal(packReply('i', { output: { a: [1] } }), '{"_id":"i","output":{"a":[1]}}')
            assert.equal(packReply('i', { output: null }), '{"_id":"i","output":null}')
            assert.equal(packReply(undefined, { output: 0 }), '{"output":0}')
            assert.equal(packReply('i', { output: { err: 'x' }, reject: true }), '{"_id":"i","output":{"err":"x"},"reject":true}')
            assert.equal(packReply(undefined, { output: { err: 'x' }, reject: true }), '{"output":{"err":"x"},"reject":true}')
        })

        it('結果無法傳輸者改以固定訊息失敗, toJSON恰執行一次', function() {
            for (let output of [...genGone(), ...genBad()]) {
                assert.deepEqual(JSON.parse(packReply('i', { output })), { _id: 'i', ...SER })
            }
            let { keys, v } = genToJSON(undefined, 'second')
            assert.deepEqual(JSON.parse(packReply('i', { output: v })), { _id: 'i', ...SER })
            assert.deepEqual(keys, ['output'])
        })

        it('_id無法再序列化者: 不論結果為何皆以不帶_id之固定訊息失敗', function() {
            for (let _id of genBad()) {
                for (let rep of [{ output: 1 }, { output: () => 1 }, { output: { err: 'x' }, reject: true }]) {
                    assert.deepEqual(JSON.parse(packReply(_id, rep)), SER)
                }
            }
        })

    })


    describe('genClose', function() {

        it('首次呼叫當下即開始執行; 重複呼叫與執行途中重入皆得同一個Promise, 關閉動作恰一次, 完成後才resolve', async function() {
            let n = 0
            let inner = []
            let end = null
            let close = genClose(async function() {
                n++
                inner.push(close())
                await new Promise((resolve) => {
                    end = resolve
                })
                inner.push(close())
                return 'done'
            })
            assert.equal(n, 0)
            let p = close()
            assert.equal(n, 1)
            assert.equal(close(), p)
            let settled = false
            p.then(() => {
                settled = true
            })
            await new Promise((resolve) => setImmediate(resolve))
            assert.equal(settled, false)
            end()
            assert.equal(await p, 'done')
            assert.equal(close(), p)
            assert.deepEqual([n, inner.length, inner.every((v) => v === p)], [1, 2, true])
        })

        it('關閉動作失敗者, 各次呼叫皆得同一個被拒絕之Promise', async function() {
            let err = new Error('x')
            let close = genClose(async function() {
                throw err
            })
            let p = close()
            assert.equal(close(), p)
            assert.equal(await p.then(() => null, (e) => e), err)
        })

    })

})
