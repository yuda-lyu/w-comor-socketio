//升級請求中途斷線時, 服務照常: 以子行程起伺服器, 其後之一般請求照常得到回應
//spec: 規則帳本sgud/rule/rulebook.md R29〈下層傳輸套件之最低版本〉
import assert from 'assert/strict'
import fs from 'fs'
import { runChild } from './tools/runChild.mjs'


describe('api-upgradeAbort', function() {

    it('〈R29〉升級請求中途斷線(非服務路徑與服務路徑, 共9次), 服務照常', async function() {
        let r = await runChild('upgradeAbortChild.mjs', [])
        assert.deepEqual(r, { n: 9, status: 200 })
    })

    it('〈R29〉package.json 宣告 engine.io 6.6.13 以上、ws 8.23.4 以上, 使用端更新本套件時一併取得', function() {
        let pj = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
        let atLeast = (range, min) => {
            let v = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(range).slice(1).map(Number)
            return v[0] === min[0] && (v[1] > min[1] || (v[1] === min[1] && v[2] >= min[2]))
        }
        assert.ok(atLeast(pj.dependencies['engine.io'], [6, 6, 13]), pj.dependencies['engine.io'])
        assert.ok(atLeast(pj.dependencies.ws, [8, 23, 4]), pj.dependencies.ws)
    })

})
