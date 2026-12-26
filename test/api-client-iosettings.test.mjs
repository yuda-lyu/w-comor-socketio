//使用者端opt.ioSettings中由本套件處理之鍵path與retries: 以真實socket.io連線, 只連127.0.0.1
//規則帳本: sgud/rule/rulebook.md
import assert from 'assert/strict'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import { mkSink, settle, wait } from './tools/comorSocketioTools.mjs'
import { tt, lib, client, noNet } from './tools/caseHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


useNetGuard()


let ERR = 'invalid opt.url or opt.ioSettings: can not create a connection'
let RETRIES = '[w-comor-socketio WComorSocketioClient] invalid opt.ioSettings.retries: must be 0 (retries is not supported), using default 0'


//made, 以ioSettings建立使用者端而不發起連線, 回傳{ sock, sent, err }: sock為socket.io-client之Socket(未建立者為undefined), err為建構之Promise之拒絕訊息(未拒絕者為null)
async function made(ioSettings, opt = {}) {
    let r = null
    await noNet(async function(spy) {
        let { pm } = client('http://127.0.0.1:1', { ioSettings, ...opt })
        let s = await settle(pm, 20)
        r = { sock: Array.from(spy.sockets)[0], err: s.state === 'rejected' ? s.e.message : null }
        await pm.close()
    })
    return r
}


describe('api-client-iosettings', function() {


    describe('path', function() {

        tt('未給、undefined、null與空字串(含包裝物件)取預設; 以/起首之字串(含包裝物件)照用; 不改寫呼叫端之物件', async function() {
            let rows = [
                [{}, '/socket.io'],
                [{ path: undefined }, '/socket.io'],
                [{ path: null }, '/socket.io'],
                [{ path: '' }, '/socket.io'],
                [{ path: new String('') }, '/socket.io'], // eslint-disable-line no-new-wrappers
                [{ path: '/' }, '/'],
                [{ path: '/a/b' }, '/a/b'],
                [{ path: new String('/a') }, '/a'], // eslint-disable-line no-new-wrappers
            ]
            for (let [ioSettings, path] of rows) {
                let keep = { ...ioSettings }
                let { sock, err } = await made(ioSettings)
                assert.equal(err, null)
                assert.equal(sock.io.opts.path, path, String(ioSettings.path))
                assert.deepEqual(ioSettings, keep)
            }
        })

        tt('其餘非字串者與不以/起首者以固定訊息reject, 不建立連線物件, 不改用預設', async function() {
            let bads = [0, 1, NaN, false, true, 10n, Symbol('/a'), {}, [], ['/a'], () => '/a', Object(0), { toString: () => '/a' }, 'a', ' /a', new String('a')] // eslint-disable-line no-new-wrappers
            for (let path of bads) {
                let { sock, err } = await made({ path })
                assert.deepEqual([err, sock], [ERR, undefined], String(Object.prototype.toString.call(path)))
            }
        })

        tt('建立連線物件時由socket.io-client拋錯者, 亦以同一訊息reject', async function() {
            assert.equal((await made({ parser: {} })).err, ERR)
        })

    })


    describe('retries', function() {

        tt('一律以0建立; 給了非0者於debug為true時提示恰一次, 未開debug者不提示; 不改寫呼叫端之物件', async function() {
            for (let [retries, warned] of [[1, true], [3, true], ['2', true], [Infinity, true], [true, true], [NaN, true], ['', true], [false, true], [0, false], [undefined, false], [null, false]]) {
                for (let debug of [undefined, true]) {
                    getOptReader.resetWarned()
                    let sink = mkSink()
                    let ioSettings = { retries, ackTimeout: 100 }
                    let { sock, err } = await made(ioSettings, { debug, funLog: sink.fn })
                    assert.equal(err, null)
                    assert.equal(sock._opts.retries, 0, String(retries))
                    assert.deepEqual(sink.msgs, warned && debug ? [RETRIES] : [], String(retries))
                    assert.deepEqual(ioSettings, { retries, ackTimeout: 100 })
                }
            }
        })

        for (let t of ['websocket', 'polling']) {
            tt(`${t}: 給了retries與ackTimeout者, 各次呼叫照常得到結果而恰執行一次`, async function() {
                let got = []
                let l = await lib({ funcs: { f: (v) => got.push(v) } })
                let wo = await client(l.url, { ioSettings: { reconnection: false, transports: [t], retries: 2, ackTimeout: 50 } }).pm
                assert.deepEqual(await Promise.all([wo.f('a'), wo.f('b')].map((p) => settle(p, 5000))), [{ state: 'resolved', v: 1 }, { state: 'resolved', v: 2 }])
                await wait(300) //已逾數次ackTimeout
                assert.deepEqual(got, ['a', 'b'])
            })
        }

    })

})
