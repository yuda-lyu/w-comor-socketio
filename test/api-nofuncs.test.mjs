//尚未取得函數名單之使用者端: 連線永久終止時建構之Promise落定(規則帳本R27), 取得名單失敗而未給opt.error之警告(R28): 以真實socket.io連線, 只連127.0.0.1
//規則帳本: sgud/rule/rulebook.md
import assert from 'assert/strict'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WComorSocketioClient from '../src/WComorSocketioClient.mjs'
import { waitUntil, settle, spyClientInternals, mockWarn } from './tools/comorSocketioTools.mjs'
import { tt, defer, fixture, client, assertCallErr, RECONN } from './tools/caseHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


useNetGuard()


let CODE = 'W_COMOR_DISCONNECTED'
let CLOSED = 'connection is closed and will not reconnect'
let REFUSED = 'connection is refused and will not reconnect'
let FAILED = 'connection failed and will not reconnect'
let GAVE_UP = 'reconnection failed before getting the reply'
let NO_RECONN = { reconnection: false }
let ATTEMPTS = { ...RECONN, reconnectionAttempts: 2 }
let DEAD_URL = 'http://127.0.0.1:1' //沒有伺服器之位址


//listOf, 回覆函數名單, 其餘之呼叫原樣回傳
function listOf(socket, req, f) {
    f.reply(socket, req, req.func === 'getFuncs' ? { sys: 'sys', funcs: ['f'] } : req.input)
}


//watch, 建立使用者端並依序記錄各回呼與Promise之落定; hook(事件名, 該事件之第幾次, pm)於各回呼內呼叫; extra為另給之選項, 其內之error取代記錄用者
function watch(url, ioSettings, hook = () => {}, extra = {}) {
    let evs = []
    let settled = []
    let on = (name) => () => {
        evs.push(name)
        hook(name, evs.filter((v) => v === name).length, pm)
    }
    let { pm } = client(url, { ioSettings, open: on('open'), close: on('close'), error: on('error'), reconn: on('reconn'), ...extra })
    pm.then((v) => settled.push(['resolved', v]), (e) => settled.push(['rejected', e]))
    return { pm, evs, settled }
}


//startRefusing, 起一個恆拒絕連線之夾具伺服器, 回傳其網址
async function startRefusing() {
    let fx = await fixture(listOf)
    fx.io.use((socket, next) => next(new Error('refused')))
    return fx.url
}


//quiet, 已逾數次重連間隔(30毫秒), 供斷言其後不再發生任何事
function quiet() {
    return settle(new Promise(() => {}), 250)
}


describe('api-nofuncs', function() {


    //列: [案名, ioSettings, 使連線永久終止之動作, 訊息, 終止前後之回呼依序]; 皆先連上
    let cuts = [
        ['伺服器端主動中斷(可重連之設定)', RECONN, (fx) => fx.sockets.at(-1).disconnect(true), CLOSED, ['open', 'close']],
        ['設定為不自動重連之中斷', NO_RECONN, (fx) => fx.sockets.at(-1).conn.close(true), CLOSED, ['open', 'close']],
        ['重連次數用盡', ATTEMPTS, (fx) => fx.close(), GAVE_UP, ['open', 'close', 'error', 'error']],
        ['重連時被伺服器端拒絕而再連次數用盡', ATTEMPTS, (fx) => {
            fx.io.use((socket, next) => next(new Error('refused')))
            fx.sockets.at(-1).conn.close(true)
        }, REFUSED, ['open', 'close', 'reconn', 'error', 'close', 'reconn', 'error', 'close', 'reconn', 'error']],
    ]


    //列: [案名, 起始(回傳網址), ioSettings, 訊息, 回呼依序]; 皆未曾連上
    let fails = [
        ['不自動重連而連不上', () => DEAD_URL, NO_RECONN, FAILED, ['error']],
        ['從未連上而重連次數用盡', () => DEAD_URL, ATTEMPTS, GAVE_UP, ['error', 'error', 'error']],
        ['首次連線即被伺服器端拒絕而不自動重連', startRefusing, NO_RECONN, REFUSED, ['error']],
        ['首次連線即被伺服器端拒絕而再連次數用盡', startRefusing, ATTEMPTS, REFUSED, ['error', 'close', 'reconn', 'error', 'close', 'reconn', 'error']],
        ['不自動重連而底層連上後隨即中斷(connect_error與disconnect各一次)', async () => {
            let fx = await fixture(listOf)
            fx.io.engine.on('connection', (conn) => conn.close(true))
            return fx.url
        }, NO_RECONN, FAILED, ['error', 'close']],
    ]


    //begin, 建立使用者端並使其走到永久終止, 名單未取得; hook與extra見watch, onAsk於要求名單而尚未終止時呼叫
    async function beginCut([, ioSettings, cut], hook, onAsk = () => {}, extra) {
        let w = null
        let fx = await fixture(async (socket, req, f) => {
            await onAsk(w)
            await cut(f)
        })
        w = watch(fx.url, ioSettings, hook, extra)
        await waitUntil(() => fx.received.length === 1, 'list requested')
        return w
    }


    describe('R27 連線永久終止而名單尚未取得: 建構之Promise以W_COMOR_DISCONNECTED落定', function() {

        //assertGone, 恰落定一次且為固定訊息, 回呼之次數與先後不變, 其後close仍可呼叫且重複呼叫得同一個Promise
        async function assertGone({ pm, evs, settled }, message, events) {
            assertCallErr(await settle(pm), CODE, message)
            await waitUntil(() => evs.length >= events.length, 'all callbacks')
            await quiet()
            assert.equal(settled.length, 1)
            assert.deepEqual(evs, events)
            let p = pm.close()
            assert.equal(pm.close(), p)
            assert.equal(await p, undefined)
            assertCallErr(await settle(pm), CODE, message)
        }

        for (let row of cuts) {
            tt(`${row[0]}`, async function() {
                await assertGone(await beginCut(row), row[3], row[4])
            })
        }
        for (let [name, start, ioSettings, message, events] of fails) {
            tt(`${name}`, async function() {
                await assertGone(watch(await start(), ioSettings), message, events)
            })
        }

        tt('曾重連而仍未取得名單, 其後才永久終止者亦同', async function() {
            let fx = await fixture((socket, req, f) => {
                if (f.received.length === 1) {
                    socket.conn.close(true)
                }
                else {
                    socket.disconnect(true)
                }
            })
            await assertGone(watch(fx.url, RECONN), CLOSED, ['open', 'close', 'reconn', 'open', 'close'])
        })

        for (let t of ['polling', 'websocket']) {
            tt(`${t}: 名單已送達而伺服器端隨即中斷者視為已取得, Promise照常resolve, 其後之呼叫立即失敗`, async function() {
                let fx = await fixture((socket, req, f) => {
                    listOf(socket, req, f)
                    socket.disconnect()
                })
                let { pm, evs } = watch(fx.url, { ...RECONN, transports: [t] })
                let s = await settle(pm)
                assert.equal(s.state, 'resolved', `state=${s.state}`)
                await waitUntil(() => evs.includes('close'), 'disconnected')
                assertCallErr(await settle(s.v.f(1)), CODE, 'client is disconnected, can not call: f')
                assert.deepEqual(evs, ['open', 'close'])
            })
        }

    })


    describe('R27 對照: 名單已取得者不受影響, 其後之呼叫照舊立即失敗', function() {

        for (let [name, ioSettings, cut, , events] of cuts) {
            tt(`${name}`, async function() {
                let fx = await fixture(listOf)
                let { pm, evs, settled } = watch(fx.url, ioSettings)
                let wo = await pm
                await cut(fx)
                await waitUntil(() => evs.length >= events.length, 'all callbacks')
                await quiet()
                assert.deepEqual(evs, events)
                assert.deepEqual(settled, [['resolved', wo]])
                assertCallErr(await settle(wo.f(1)), CODE, 'client is disconnected, can not call: f')
                await pm.close()
                assertCallErr(await settle(wo.f(1)), 'W_COMOR_CLOSED', 'client is closed, can not call: f')
                assert.equal(await pm, wo)
            })
        }

    })


    describe('R27 已呼叫close者維持不落定, 其後沒有任何回呼', function() {

        async function assertPending({ pm, evs, settled }, events) {
            await quiet()
            await pm.close()
            assert.equal((await settle(pm, 50)).state, 'pending')
            assert.deepEqual([evs, settled], [events, []])
        }

        for (let row of cuts) {
            tt(`終止前: ${row[0]}`, async function() {
                await assertPending(await beginCut(row, undefined, (w) => w.pm.close()), ['open'])
            })
        }
        for (let [name, start, ioSettings] of fails) {
            tt(`終止前: ${name}`, async function() {
                let w = watch(await start(), ioSettings)
                w.pm.close()
                await assertPending(w, [])
            })
        }

        //於回呼內關閉: events內各次close與error各一案
        for (let [name, begin, events] of [
            ...cuts.map((row) => [row[0], (hook) => beginCut(row, hook), row[4]]),
            ...fails.map(([name, start, ioSettings, , events]) => [name, async (hook) => watch(await start(), ioSettings, hook), events]),
        ]) {
            events.forEach(function(event, i) {
                if (event === 'open') {
                    return
                }
                let nth = events.slice(0, i + 1).filter((v) => v === event).length
                tt(`於第${nth}次opt.${event}內: ${name}`, async function() {
                    let ps = []
                    let w = await begin((k, n, pm) => {
                        if (k === event && n === nth) {
                            ps.push(pm.close())
                        }
                    })
                    await waitUntil(() => ps.length === 1, 'closed in the callback')
                    assert.equal(w.pm.close(), ps[0])
                    await assertPending(w, events.slice(0, i + 1))
                })
            })
        }

    })


    describe('R28 取得名單失敗而沒有可用之opt.error: opt.debug為true時恰警告一次', function() {

        let TAG = 'w-comor-socketio WComorSocketioClient'
        let INVALID = [`[${TAG}] invalid opt.error: must be a function, using default none`, { fn: TAG, reason: 'invalid', key: 'error' }]
        let NO_LIST = [`[${TAG}] invalid opt.error: must be a function to receive why the function list can not be obtained, using default none`, { fn: TAG, reason: 'invalid', key: 'error' }]
        let MARK = 'MARK-remote-text' //放於對端之文字與token, 不得出現於警告

        //start, 建立使用者端並取得名單失敗times次(每條連線一次), 其間未落定
        async function start(opt, times) {
            getOptReader.resetWarned() //警告每行程一次, 各案前重設
            defer(getOptReader.resetWarned)
            let spy = spyClientInternals()
            defer(spy.restore)
            let fx = await fixture((socket, req, f) => f.reply(socket, req, { err: `${MARK}-${req.token}` }, { reject: true }))
            let pm = new WComorSocketioClient({ url: fx.url, token: MARK, ioSettings: RECONN, ...opt })
            defer(() => pm.close())
            let sock = Array.from(spy.sockets)[0]
            let n = 0
            sock.on('message', () => n++)
            for (let i = 1; i <= times; i++) {
                await waitUntil(() => n === i, `failure ${i}`)
                assert.equal((await settle(pm, 30)).state, 'pending')
                if (i < times) {
                    sock.io.engine.close()
                }
            }
        }

        for (let times of [1, 3]) {
            for (let debug of [true, false, undefined, 'true']) {
                for (let [name, given, warns] of [
                    ['未給', {}, [NO_LIST]],
                    ['為undefined', { error: undefined }, [NO_LIST]],
                    ['給了而無效', { error: MARK }, [INVALID, NO_LIST]],
                ]) {
                    let expected = debug === true ? warns : []
                    tt(`opt.debug為${JSON.stringify(debug)}, opt.error${name}, 失敗${times}次: 警告${expected.length}則`, async function() {
                        let logs = []
                        await start({ debug, ...given, funLog: (...args) => logs.push(args) }, times)
                        assert.deepEqual(logs, expected)
                    })
                }
            }
            tt(`對照: opt.debug為true而給了opt.error, 失敗${times}次: 只通知${times}次, 不警告`, async function() {
                let logs = []
                let errs = []
                await start({ debug: true, error: (err) => errs.push(err.message), funLog: (...args) => logs.push(args) }, times)
                assert.deepEqual([logs, errs], [[], Array(times).fill(`${MARK}-${MARK}`)])
            })
        }

        tt('未給opt.funLog者以console.warn輸出; 未開opt.debug者不輸出', async function() {
            let con = mockWarn()
            defer(con.restore)
            await start({ debug: true }, 2)
            await start({}, 1)
            assert.deepEqual(con.msgs, [NO_LIST[0]])
        })

        //logTo, 收集警告之選項; 警告每行程一次, 各案前重設
        function logTo(logs, extra) {
            getOptReader.resetWarned()
            defer(getOptReader.resetWarned)
            return { debug: true, funLog: (...args) => logs.push(args), ...extra }
        }

        //名單尚未取得之連線失敗亦為取得名單失敗(不論次數只警告一次); 只有中斷而沒有錯誤者由opt.close通知, 不警告
        for (let [name, begin, events] of [
            ...fails.map(([name, start, ioSettings, , events]) => [name, async (extra) => watch(await start(), ioSettings, undefined, extra), events]),
            ...cuts.map((row) => [`連上而名單未回覆: ${row[0]}`, (extra) => beginCut(row, undefined, undefined, extra), row[4]]),
        ]) {
            let n = events.filter((v) => v === 'error').length
            for (let [given, extra, warns] of [
                ['未給opt.error', { error: undefined }, n > 0 ? [NO_LIST] : []],
                ['opt.error無效', { error: MARK }, n > 0 ? [INVALID, NO_LIST] : [INVALID]],
                ['對照: 給了opt.error', {}, []],
                ['對照: 未給opt.error而未開opt.debug', { error: undefined, debug: false }, []],
            ]) {
                tt(`連線失敗${n}次, ${name}, ${given}: 警告${warns.length}則`, async function() {
                    let logs = []
                    let { pm, evs } = await begin(logTo(logs, extra))
                    let expected = Object.hasOwn(extra, 'error') ? events.filter((v) => v !== 'error') : events
                    assert.equal((await settle(pm)).e?.code, CODE)
                    await waitUntil(() => evs.length >= expected.length, 'all callbacks')
                    await quiet()
                    assert.deepEqual([logs, evs], [warns, expected])
                })
            }
        }

        for (let [name, ioSettings, cut, , events] of cuts) {
            tt(`對照: 名單已取得後之重連失敗只通知opt.error, 不警告: ${name}`, async function() {
                let logs = []
                let fx = await fixture(listOf)
                let { pm, evs } = watch(fx.url, ioSettings, undefined, logTo(logs, { error: undefined }))
                let wo = await pm
                await cut(fx)
                await waitUntil(() => evs.length >= events.filter((v) => v !== 'error').length, 'all callbacks')
                await quiet()
                assertCallErr(await settle(wo.f(1)), CODE, 'client is disconnected, can not call: f')
                assert.deepEqual(logs, [])
            })
        }

        tt('於連線失敗之警告內(opt.funLog)關閉者: Promise維持不落定, 其後沒有任何回呼', async function() {
            let ps = []
            let { pm, evs, settled } = watch(DEAD_URL, NO_RECONN, undefined, logTo([], { error: undefined, funLog: () => ps.push(pm.close()) }))
            await waitUntil(() => ps.length === 1, 'closed in the warning')
            await quiet()
            assert.deepEqual([pm.close() === ps[0], evs, settled], [true, [], []])
        })

        tt('收到失敗之同時關閉者不警告', async function() {
            getOptReader.resetWarned()
            defer(getOptReader.resetWarned)
            let spy = spyClientInternals()
            defer(spy.restore)
            let logs = []
            let fx = await fixture((socket, req, f) => f.reply(socket, req, { err: MARK }, { reject: true }))
            let { pm } = client(fx.url, { debug: true, error: undefined, funLog: (...args) => logs.push(args) })
            let n = 0
            Array.from(spy.sockets)[0].on('message', () => { //於使用者端處理回覆之後、其後續步驟之前
                n++
                pm.close()
            })
            await waitUntil(() => n === 1, 'reply received')
            assert.equal((await settle(pm, 50)).state, 'pending')
            assert.deepEqual(logs, [])
        })

    })

})
