//使用者端之回呼(open、close、error、reconn)拋錯, 與於回呼內關閉: 以真實socket.io連線, 只連127.0.0.1
//規則帳本: sgud/rule/rulebook.md
import assert from 'assert/strict'
import { runChild } from './tools/runChild.mjs'


//拋錯者: 例外照樣浮現(下一輪事件迴圈原樣拋出, 為同一個物件), 不打斷本套件之重連、取得名單與各呼叫之落定
//於回呼內呼叫close()者(含其後拋錯者): 不再有任何回呼, 不再重連
//各情形於同一個子行程內進行(test/tools/callbackChild.mjs), 拋出之例外由該行程之uncaughtException收下


//各站點, 與該站點拋錯、關閉時依序收到之回呼; conns為關閉時伺服器端收到之交握數(reconn於重連之交握成功後才呼叫, 故為2)
//error有兩個站點: 取得函數名單失敗, 與連線失敗
let SITES = [
    { site: 'open', throwing: ['open', 'close', 'reconn', 'open'], closing: ['open'], conns: 1 },
    { site: 'close', throwing: ['open', 'close', 'reconn', 'open'], closing: ['open', 'close'], conns: 1 },
    { site: 'error 取得名單', throwing: ['open', 'error', 'close', 'reconn', 'open'], closing: ['open', 'error'], conns: 1 },
    { site: 'error 連線', throwing: ['error', 'reconn', 'open'], closing: ['error'], conns: 1 },
    { site: 'reconn', throwing: ['open', 'close', 'reconn', 'open'], closing: ['open', 'close', 'reconn'], conns: 2 },
]


describe('api-callback: 使用端之回呼拋錯, 與於回呼內關閉', function() {

    let got = null
    let list = SITES.flatMap(({ site }) => ['throw', 'close', 'closeThrow'].map((act) => [site, act]))

    before(async function() {
        got = await runChild('callbackChild.mjs', [JSON.stringify(list)])
    })

    //rowOf, 該情形之結果
    function rowOf(site, act) {
        return got.rows[list.findIndex((v) => v[0] === site && v[1] === act)]
    }

    for (let { site, throwing, closing, conns } of SITES) {
        let on = site.split(' ')[0]

        it(`回呼拋錯(${site}): 仍重連並可呼叫, 例外浮現且為同一個物件`, function() {
            assert.deepEqual(rowOf(site, 'throw'), {
                events: throwing,
                conns: 2,
                values: on === 'error' ? [3] : [3, 3],
                surfaced: throwing.filter((v) => v === on).map(() => ['uncaughtException']),
            })
        })

        it(`回呼內關閉(${site}): 其後不再有任何回呼與重連; 關閉後拋錯者亦同, 且例外浮現`, function() {
            let values = on === 'close' || on === 'reconn' ? [3] : []
            assert.deepEqual(rowOf(site, 'close'), { events: closing, conns, values, surfaced: [] })
            assert.deepEqual(rowOf(site, 'closeThrow'), { events: closing, conns, values, surfaced: [['uncaughtException']] })
        })

    }

    it('除各回呼所拋出者外, 沒有其他未處理之例外', function() {
        assert.deepEqual(got.others, [])
    })

})
