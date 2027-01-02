//使用者端於連線永久終止後離開連線, 與連線失敗之錯誤所含之內容
//spec(規則帳本sgud/rule/rulebook_client.md R27、R32):
//  連線永久終止者: 尚未送出之呼叫即失敗且其後不再送出; 與應用端共用之連線(ioSettings.forceNew為false)由應用端重新開啟時, 本使用者端不送出任何訊息, 不觸發任何回呼
//  opt.error收到之連線錯誤不含token、網址與標頭所帶之憑證, 其name、message、type與description所含之狀態碼仍可讀; 為另組者, 只帶所載之鍵而不帶請求物件, stack為原錯誤者, 原錯誤物件不變
//  本套件不產生使用端無從接住之拒絕: 建構所回傳之Promise與各呼叫皆已接住者, 沒有未處理之拒絕; 沒有接住建構所回傳之Promise者, 該拒絕為未處理
import assert from 'assert/strict'
import http from 'http'
import SocketIOClient from 'socket.io-client'
import { Server as IoServer } from 'socket.io'
import { tt, defer, client, fixture, RECONN } from './tools/caseHelper.mjs'
import { HOST, occupyPort, settle, wait, waitUntil } from './tools/comorSocketioTools.mjs'
import { leaks } from './tools/leak.mjs'


//reopen, 於port另起socket.io伺服器, 回傳根命名空間所收到之各次連上(connect)與各則訊息之函數名稱
async function reopen(port) {
    let hs = http.createServer()
    let io = new IoServer(hs)
    let got = []
    io.on('connect', (s) => {
        got.push('connect')
        s.on('message', (m) => got.push(JSON.parse(m).func))
    })
    io.of('/app').on('connect', () => {})
    await new Promise((resolve) => hs.listen(port, HOST, resolve))
    defer(async function() {
        io.close()
        hs.closeAllConnections()
    })
    return got
}


//refuse, 起一個對請求與升級皆回status(預設401)之HTTP伺服器, 回傳其網址
async function refuse(status = 401) {
    let hs = http.createServer((req, res) => {
        res.writeHead(status)
        res.end('no')
    })
    hs.on('upgrade', (req, sock) => {
        sock.on('error', () => {})
        sock.end(`HTTP/1.1 ${status} Refused\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`)
    })
    await new Promise((resolve) => hs.listen(0, HOST, resolve))
    defer(function() {
        hs.closeAllConnections()
        hs.close()
    })
    return `http://${HOST}:${hs.address().port}`
}


//unused, 沒有服務監聽之網址, 每次不同(socket.io-client依主機與埠共用連線, 同一網址用過者不再共用)
async function unused() {
    let busy = await occupyPort()
    await busy.close()
    return `http://${HOST}:${busy.port}`
}


//isXhr, 是否為長輪詢之請求物件
function isXhr(v) {
    return typeof v === 'object' && v !== null && typeof v.getResponseHeader === 'function'
}


//answer, 夾具之處理: 名單只有f, 其餘呼叫不回覆
function answer(s, req, fx) {
    if (req.func === 'getFuncs') {
        fx.reply(s, req, { sys: 'sys', funcs: ['f'] })
    }
}


describe('client-leave', function() {


    describe('R27: 連線永久終止後離開連線', function() {

        //列: [案名, ioSettings, 中斷之方式為關閉伺服器或由伺服器端只中斷本使用者端]
        for (let [name, io, down] of [
            ['不自動重連而中斷', { reconnection: false }, true],
            ['重連次數用盡', { ...RECONN, reconnectionAttempts: 2 }, true],
            ['伺服器端主動中斷', { ...RECONN }, false],
        ]) {
            tt(`${name}: 等待中與其後之呼叫皆失敗, 應用端重新開啟共用之連線後皆不送出, 不觸發任何回呼`, async function() {
                let ioSettings = { transports: ['websocket'], ...io }
                let fx = await fixture(answer)
                fx.io.of('/app').on('connect', () => {})
                let evs = []
                let opt = Object.fromEntries(['open', 'close', 'error', 'reconn'].map((k) => [k, () => evs.push(k)]))
                let { pm } = client(fx.url, { ioSettings: { ...ioSettings, forceNew: false }, ...opt })
                let app = SocketIOClient(`${fx.url}/app`, ioSettings)
                defer(() => app.disconnect())
                let wo = (await settle(pm)).v
                await waitUntil(() => app.connected, 'app is connected')

                //早於終止之呼叫, 與中斷後(仍在重連者)由socket.io緩衝之呼叫; 於呼叫當下即接住
                let calls = [settle(wo.f('sent'), 10000)]
                await waitUntil(() => fx.received.length === 2, 'the call is received')
                if (down) {
                    await fx.close()
                }
                else {
                    fx.sockets[0].disconnect()
                }
                await waitUntil(() => evs.includes('close'), 'closed')
                calls.push(settle(wo.f('late'), 10000))
                for (let r of await Promise.all(calls)) {
                    assert.equal(r.e?.code, 'W_COMOR_DISCONNECTED')
                }
                assert.equal((await settle(wo.f('last'), 1000)).e?.code, 'W_COMOR_DISCONNECTED')
                await wait(100)
                let n = evs.length

                //應用端重新開啟共用之連線, 其收送照常
                app.disconnect()
                fx.received.length = 0
                let got = down ? await reopen(fx.port) : fx.received
                app.connect()
                await waitUntil(() => app.connected, 'app is connected again')
                await wait(200)
                assert.deepEqual([got, evs.slice(n)], [[], []])

                //共用之底層連線其後斷線而自動重連: 應用端照常, 本使用者端不送出亦不觸發opt.reconn
                if (io.reconnectionDelay) {
                    let again = new Promise((resolve) => app.io.once('reconnect', resolve))
                    app.io.engine.close()
                    await again
                    await waitUntil(() => app.connected, 'app is connected after reconnecting')
                    await wait(100)
                    assert.deepEqual([got, evs.slice(n)], [[], []])
                }
            })
        }

    })


    describe('R32: 連線失敗之錯誤不含憑證', function() {

        let SEC = 'SECRETfake0123456789abcdefXYZ'
        let given = { query: { token: SEC, q: SEC }, extraHeaders: { 'Authorization': `Bearer ${SEC}`, 'x-api-key': SEC }, auth: { token: SEC } }

        //列: [案名, 傳輸, 是否握手被拒, 各欄之期望]
        for (let [name, transports, is401, want] of [
            ['長輪詢, 連線被拒', ['polling'], false, { message: 'xhr poll error', description: 0 }],
            ['長輪詢, 401', ['polling'], true, { message: 'xhr poll error', description: 401 }],
            ['WebSocket, 連線被拒', ['websocket'], false, { message: 'websocket error', description: 'ECONNREFUSED' }],
            ['WebSocket, 401', ['websocket'], true, { message: 'websocket error', description: 'Unexpected server response: 401' }],
        ]) {
            tt(`${name}: 不含token與所給之憑證, 名稱、訊息與狀態碼可讀`, async function() {
                let url = is401 ? await refuse() : `http://${HOST}:1`
                let { pm, c } = client(`${url}/?token=${SEC}`, { token: SEC, ioSettings: { reconnection: false, transports, ...given } })
                let e = (await settle(pm)).e
                assert.equal(e.code, 'W_COMOR_DISCONNECTED')
                assert.equal(c.errors.length, 1)
                let err = c.errors[0]
                assert.deepEqual([leaks(e, SEC), leaks(err, SEC)], [[], []])
                assert.equal(err instanceof Error, true)
                assert.deepEqual([err.name, err.message, err.type], ['Error', want.message, 'TransportError'])
                if (typeof want.description === 'number') {
                    assert.equal(err.description, want.description)
                }
                else {
                    assert.deepEqual([err.description.type, err.description.message.includes(want.description), err.description.error.message.includes(want.description)], ['error', true, true])
                }
            })
        }

        //SHOWN, 各列可讀之鍵: 輪詢之description為狀態碼, WebSocket者為其事件之type、message與error
        let SHOWN = ['description', 'type']
        for (let transport of ['polling', 'websocket']) {
            for (let status of [401, 500, 0]) {
                for (let masked of [false, true]) {
                    tt(`${transport}, ${status === 0 ? '連線被拒' : status}, 原錯誤${masked ? '' : '不'}含憑證: 可讀之鍵恰為所載者, stack為原錯誤者${masked ? '經遮蔽' : ''}, 原錯誤物件不變`, async function() {
                        let url = status === 0 ? await unused() : await refuse(status)

                        //應用端共用同一條連線, 所收者即原錯誤物件
                        let ioSettings = { reconnection: false, transports: [transport], forceNew: false }
                        let app = SocketIOClient(`${url}/app`, { ...ioSettings, autoConnect: false })
                        defer(() => app.disconnect())
                        let raws = []
                        app.on('connect_error', (err) => raws.push(err))
                        app.io.on('error', (err) => {
                            if (masked) {
                                err.stack = `${err.stack} ${SEC}`
                            }
                        })
                        let { pm, c } = client(url, { token: SEC, ioSettings })
                        app.connect()
                        await settle(pm)
                        await waitUntil(() => raws.length === 1 && c.errors.length === 1, 'both get the error')
                        let [raw, err] = [raws[0], c.errors[0]]

                        assert.deepEqual(Object.keys(err).sort(), SHOWN)
                        assert.deepEqual(Reflect.ownKeys(err).sort(), [...SHOWN, 'message', 'stack'].sort())
                        assert.equal('context' in err, false)
                        if (transport === 'polling') {
                            assert.equal(err.description, status)
                        }
                        else {
                            assert.deepEqual(Object.keys(err.description).sort(), ['error', 'message', 'type'])
                        }

                        //stack: 含拋出處, 與原錯誤者只差遮蔽
                        assert.match(err.stack, /\n +at /)
                        assert.equal(raw.stack.includes(SEC), masked)
                        assert.equal(err.stack, raw.stack.replaceAll(SEC, '***'))

                        //原錯誤: 仍帶請求物件(輪詢)與整個事件物件(WebSocket)
                        assert.equal(raw === err, false)
                        assert.equal(Object.hasOwn(raw, 'context'), true)
                        assert.equal(transport === 'polling' ? isXhr(raw.context) : raw.description.target !== undefined, true)
                    })
                }
            }
        }

        tt('伺服器端拒絕連線而附有資料者, 可讀之鍵恰為data; 沒有附者沒有鍵', async function() {
            let fx = await fixture(answer)
            let data = { note: 'x' }
            fx.io.use((s, next) => next(Object.assign(new Error('denied'), s.handshake.auth.token === 'with' ? { data } : {})))
            for (let [token, want] of [['with', { data }], ['without', {}]]) {
                let { pm, c } = client(fx.url, { token })
                await settle(pm)
                assert.deepEqual([c.errors.length, c.errors[0].message, { ...c.errors[0] }], [1, 'denied', want])
                assert.match(c.errors[0].stack, /\n +at /)
            }
        })

        tt('伺服器端拒絕連線而其訊息與附帶資料含token: 交出者已遮蔽, 其餘文字可讀', async function() {
            let fx = await fixture(answer)
            fx.io.use((s, next) => next(Object.assign(new Error(`denied ${SEC}`), { data: { note: SEC } })))
            let { pm, c } = client(fx.url, { token: SEC })
            let e = (await settle(pm)).e
            assert.equal(e.code, 'W_COMOR_DISCONNECTED')
            assert.deepEqual([leaks(e, SEC), c.errors.map((err) => [leaks(err, SEC), err.message])], [[], [[[], 'denied ***']]])
        })

        tt('自動重連時每次之失敗亦同', async function() {
            let fx = await fixture(answer)
            let { pm, c } = client(fx.url, { token: SEC, ioSettings: { ...RECONN, transports: ['websocket'], reconnectionAttempts: 2, ...given } })
            assert.equal((await settle(pm)).state, 'resolved')
            await fx.close()
            await waitUntil(() => c.errors.length === 2, 'two attempts')
            assert.deepEqual(c.errors.map((err) => [leaks(err, SEC), err.message]), [[[], 'websocket error'], [[], 'websocket error']])
        })

        tt('與應用端共用一條連線者, 應用端所收之錯誤維持原樣', async function() {
            let app = SocketIOClient(`http://${HOST}:1/app`, { reconnection: false, transports: ['websocket'], query: { q: 'app' } })
            defer(() => app.disconnect())
            let got = []
            app.on('connect_error', (err) => got.push(err))
            let { pm, c } = client(`http://${HOST}:1`, { token: SEC, ioSettings: { reconnection: false, transports: ['websocket'], forceNew: false } })
            await settle(pm)
            await waitUntil(() => got.length === 1 && c.errors.length === 1, 'both get the error')
            assert.equal(got[0].description.target !== undefined, true)
            assert.equal(c.errors[0].description.target, undefined)
        })

    })


    describe('R27: 未處理之拒絕', function() {

        //列: [案名, 連往何處, 是否先取得名單, 是否有等待中之呼叫]
        for (let [name, mode, named, calling] of [
            ['連線被拒', 'dead', false, false],
            ['握手401', '401', false, false],
            ['中途斷線而尚無名單', 'cut', false, false],
            ['中途斷線而已有名單', 'cut', true, false],
            ['中途斷線而已有名單且有等待中之呼叫', 'cut', true, true],
        ]) {
            for (let caught of [true, false]) {

                //want, 使用端沒有接住者: 尚無名單時為建構所回傳之Promise, 其後為該次呼叫
                let want = {
                    'dead': 'connection failed and will not reconnect',
                    '401': 'connection failed and will not reconnect',
                    'cut': calling ? 'connection is closed before getting the reply' : 'connection is closed and will not reconnect',
                }[mode]
                let list = caught || (named && !calling) ? [] : [want]

                tt(`${name}, 使用端${caught ? '皆已接住' : '未接住'}: 未處理之拒絕${list.length}筆`, async function() {
                    let fx = null
                    let url = `http://${HOST}:1`
                    if (mode === '401') {
                        url = await refuse()
                    }
                    if (mode === 'cut') {
                        fx = await fixture((s, req, x) => named && answer(s, req, x))
                        url = fx.url
                    }
                    let { pm, c } = client(url)
                    if (named) {
                        let wo = await pm
                        let call = calling ? wo.f('x') : null
                        if (calling && caught) {
                            call.catch(() => {})
                        }
                    }
                    else if (caught) {
                        pm.catch(() => {})
                    }
                    if (mode === 'cut') {
                        await waitUntil(() => fx.received.length === (calling ? 2 : 1), 'received')
                        fx.sockets[0].conn.close(true)
                    }
                    await waitUntil(() => c.close + c.errors.length > 0, 'notified')
                    await wait(30)
                }, list)
            }
        }

    })

})
