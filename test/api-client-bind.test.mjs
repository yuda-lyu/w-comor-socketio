//使用者端依函數名單建立操作物件: 名稱以路徑解讀, 結果與名單次序無關, 不影響其他物件; 以真實socket.io連線, 只連127.0.0.1
//規則帳本: sgud/rule/rulebook.md
import assert from 'assert/strict'
import { inspect } from 'util'
import attempt from 'lodash-es/attempt.js'
import isError from 'lodash-es/isError.js'
import toPath from 'lodash-es/toPath.js'
import { yieldLoop } from './tools/comorSocketioTools.mjs'
import { tt, defer } from './tools/caseHelper.mjs'
import { withNames, runNames, bindInChild } from './tools/bindHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


useNetGuard()


//permute, 全部排列
function permute(list) {
    if (list.length <= 1) {
        return [list]
    }
    return list.flatMap((v, i) => permute([...list.slice(0, i), ...list.slice(i + 1)]).map((r) => [v, ...r]))
}


describe('api-client-bind', function() {


    //列: [案名, 名單, 每個名稱所在處被呼叫時實際執行之伺服器端函數(null為該處沒有本套件所綁之函數)]
    let rows = [
        ['上層名稱與其各下層', ['user', 'user.group', 'user.group.list', 'ok'], ['user', 'user.group', 'user.group.list', 'ok']],
        ['函數本身已有之屬性與其下層', ['user', 'user.name', 'user.name.x', 'user.group'], ['user', null, null, 'user.group']],
        ['下層為數字與文字', ['v.0', 'v.b', 'v.10'], ['v.0', 'v.b', 'v.10']],
        ['下層為數字與length', ['a.0', 'a.length', 'ok'], ['a.0', 'a.length', 'ok']],
        ['下層為數字之兩種寫法', ['a.2', 'a[0]', 'ok'], ['a.2', 'a[0]', 'ok']],
        ['同一處之多種寫法: 取最短者', ['a.b', 'a["b"]', 'a[\'b\']', 'ok'], ['a.b', 'a.b', 'a.b', 'ok']],
        ['同一處之多種寫法: 短者之字序在後, 與同長者', ['["b"]', 'b', 'a["b"]', 'a[\'b\']'], ['b', 'b', 'a["b"]', 'a["b"]']],
        ['一段之內含點號者, 與同形之兩段名稱為不同處', ['x.y', '["x.y"].z', 'ok'], ['x.y', '["x.y"].z', 'ok']],
        ['上層名稱以括號書寫而長於其下層', ['["user"]', 'user.x', 'user.group'], ['["user"]', 'user.x', 'user.group']],
        ['函數或物件只由繼承而來之名稱', ['user', 'user.call', 'toString', 'ok'], ['user', 'user.call', 'toString', 'ok']],
        ['函數繼承而來且不可指派之名稱', ['user', 'user.caller', 'user.arguments', 'ok'], ['user', 'user.caller', 'user.arguments', 'ok']],
        ['任一段為constructor、prototype、__proto__者不提供', ['constructor', 'a.__proto__', 'user', 'user.prototype'], [null, null, 'user', null]],
        ['then不提供, then.x與a.then照常', ['then', 'then.x', 'a.then', 'ok'], [null, 'then.x', 'a.then', 'ok']],
        ['then之其他寫法亦不提供', ['["then"]', '[then]', 'then.x', 'ok'], [null, null, 'then.x', 'ok']],
        ['只有then', ['then'], [null]],
        ['toJSON之各種寫法皆不提供, toJSON.x與a.toJSON照常', ['toJSON', '["toJSON"]', 'toJSON.x', 'a.toJSON'], [null, null, 'toJSON.x', 'a.toJSON']],
        ['只有toJSON', ['toJSON'], [null]],
    ]
    for (let [title, names, runs] of rows) {
        tt(`同一名單之任意排列, 綁定結果相同(${title}): 建構之Promise resolve, 略過者不影響其餘, opt.error 0次, 未呼叫者不執行`, async function() {
            let shapes = new Set()
            await withNames(async function(bind) {
                for (let list of permute(names)) {
                    let hint = JSON.stringify(list)
                    await bind(list, async function({ s, wo, called, errs }) {
                        assert.equal(s.state, 'resolved', hint)
                        await yieldLoop()
                        assert.deepEqual(called, [], hint)
                        assert.deepEqual(await runNames(wo, names), runs, hint)
                        assert.deepEqual(errs, [], hint)
                        shapes.add(inspect(wo, { depth: null }))
                    })
                }
            })
            assert.equal(shapes.size, 1, [...shapes].join('\n')) //整個操作物件之形狀亦相同
        })
    }

    tt('對操作物件執行JSON.stringify不送出呼叫, 伺服器端有名為toJSON之函數者亦同', async function() {
        await withNames(async function(bind) {
            await bind(['toJSON', 'a.b', 'ok'], async function({ wo, called }) {
                assert.equal(JSON.stringify(wo), '{"a":{}}')
                assert.deepEqual(await runNames(wo, ['ok']), ['ok'])
                assert.deepEqual(called, ['ok'])
            })
        })
    })

    tt('各層皆為一般物件(下層為數字者亦同), 其內容為一般屬性(可列舉、改寫、刪除)', async function() {
        await withNames(async function(bind) {
            await bind(['a.0', 'b.c.1', 'ok'], async function({ wo }) {
                assert.deepEqual([wo, wo.a, wo.b, wo.b.c].map((v) => Object.getPrototypeOf(v) === Object.prototype), [true, true, true, true])
                assert.deepEqual([wo.a, wo.ok].map((v) => typeof v), ['object', 'function'])
                for (let k of ['a', 'ok']) {
                    let { enumerable, writable, configurable } = Object.getOwnPropertyDescriptor(wo, k)
                    assert.deepEqual({ enumerable, writable, configurable }, { enumerable: true, writable: true, configurable: true }, k)
                }
                //只有名單所列之各處, 函數之上不多出其他屬性
                let pathsOf = (o) => Object.keys(o).flatMap((k) => [k, ...pathsOf(o[k]).map((v) => `${k}.${v}`)])
                assert.deepEqual(pathsOf(wo).sort(), ['a', 'a.0', 'b', 'b.c', 'b.c.1', 'ok'])
            })
        })
    })

    tt('名單內不是非空字串之元素、過長而無法解讀為路徑之名稱: 略過, 其餘照綁, opt.error 0次', async function() {

        //long, 使toPath拋錯之名稱, 所需長度取決於執行環境, 故以實測取得
        let n = 1024
        while (!isError(attempt(toPath, `["${'a'.repeat(n)}`))) {
            n *= 2
        }
        let long = `["${'a'.repeat(n)}`

        await withNames(async function(bind) {
            for (let names of [[1, null, '', true, {}, ['x'], ['ok2'], 'ok'], [long, 'ok']]) {
                await bind(names, async function({ s, wo, errs }) {
                    assert.equal(s.state, 'resolved')
                    assert.deepEqual(Object.keys(wo), ['ok'])
                    assert.deepEqual(await runNames(wo, ['ok']), ['ok'])
                    assert.deepEqual(errs, [])
                })
            }
        })
    })

    tt('名單內之字串包裝物件略過, 不綁定亦不影響其餘', async function() {

        //名單經JSON傳輸, 只有字串, 故於解析時把一個名稱換成包裝物件
        let orig = JSON.parse
        defer(() => {
            JSON.parse = orig
        })
        let n = 0
        JSON.parse = function(text) {
            return orig(text, function(k, v) {
                if (v !== '@boxed') {
                    return v
                }
                n++
                return new String('boxed') // eslint-disable-line no-new-wrappers
            })
        }
        await withNames(async function(bind) {
            await bind(['ok', '@boxed'], async function({ s, wo, errs }) {
                assert.equal(s.state, 'resolved')
                assert.equal(n > 0, true)
                assert.deepEqual(Object.keys(wo), ['ok'])
                assert.deepEqual(errs, [])
            })
        })
    })

    tt('名稱含不可用之一段者整個略過, 不留下空的上層; 函數本身屬性之下層略過者亦同: 以三段以內之全部組合驗證', async function() {
        let segs = ['a', 'name', 'length', 'call', 'then', 'constructor', 'prototype', '__proto__']
        let bad = segs.slice(5)
        let paths = segs.flatMap((a) => [[a], ...segs.flatMap((b) => [[a, b], ...segs.map((c) => [a, b, c])])])

        //各組合各置於不同之起首名稱之下, 互不相干: s者只有該名稱, r者起首名稱本身亦為函數
        let names = paths.flatMap((p, i) => [`s${i}.${p.join('.')}`, `r${i}`, `r${i}.${p.join('.')}`])
        await withNames(async function(bind) {
            await bind(names, async function({ s, wo, errs }) {
                assert.equal(s.state, 'resolved')
                assert.deepEqual(errs, [])

                //leaves, 操作物件內全部函數所在之處; 遇空物件即列出
                let empties = []
                let leaves = (o, at) => Object.keys(o).flatMap(function(k) {
                    let v = o[k]
                    let here = [...at, k]
                    let subs = leaves(v, here)
                    if (typeof v === 'function') {
                        return [here.join('.'), ...subs]
                    }
                    if (subs.length === 0) {
                        empties.push(here.join('.'))
                    }
                    return subs
                })
                let got = leaves(wo, []).sort()
                assert.deepEqual(empties, [])
                let want = paths.flatMap(function(p, i) {
                    let ok = !p.some((k) => bad.includes(k))
                    let own = ['name', 'length'].includes(p[0]) //起首名稱為函數者, 此二者為其自有之屬性
                    return [`r${i}`, ...(ok ? [`s${i}.${p.join('.')}`] : []), ...(ok && !own ? [`r${i}.${p.join('.')}`] : [])]
                }).sort()
                assert.deepEqual(got, want)
                assert.deepEqual([paths.length, want.length], [584, 584 + 155 + 93])
            })
        })
    })

    tt('綁定名單前後, 內建物件之自有鍵皆不變(中間段為函數或物件所繼承之成員者, 上層先與下層先各一次)', async function() {
        let lists = [
            [['user', 'user.call.x'], ['user', 'user.call.x']],
            [['user', 'user.call', 'user.call.bind.x'], ['user', 'user.call', 'user.call.bind.x']],
            [['user', 'user.caller.x'], ['user', 'user.caller.x']],
            [['toString', 'toString.call'], ['toString', 'toString.call']],
            [['ok', 'valueOf.a.b'], ['ok', 'valueOf.a.b']],
            [['a.0', 'a.push.x'], ['a.0', 'a.push.x']],
            [['user', 'user.prototype.x', 'user.constructor.x', '__proto__.x', 'a.__proto__.x', 'constructor.prototype.x'], ['user', null, null, null, null, null]],
        ]
        let all = lists.flatMap(([names, runs]) => [{ names, runs }, { names: names.toReversed(), runs: runs.toReversed() }])
        let r = await bindInChild(all.map((v) => v.names))

        //比對本身看得到各種改動且可還原
        assert.deepEqual(r.probe.seen.toSorted(), ['Array.prototype.push.k1 added', 'Function.prototype.bind changed', 'Object.prototype.toString.Symbol(k2) added'])
        assert.deepEqual(r.probe.left, [])

        assert.deepEqual(r.rows, all.map((v) => ({ ...v, state: 'resolved', changed: [] })))
    })

})
