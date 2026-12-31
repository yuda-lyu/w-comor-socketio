//測試輔助: 一案之起始與收尾(關閉本案所起之使用者端與伺服器, 並斷言沒有未處理之rejection), 以及以HTTP長輪詢直接取得交握之回應
import assert from 'assert/strict'
import http from 'http'
import { Manager } from 'socket.io-client'
import WComorSocketioServer from '../../src/WComorSocketioServer.mjs'
import WComorSocketioClient from '../../src/WComorSocketioClient.mjs'
import { startLib, startFixture, openRaw, watchUnhandled, spyClientInternals, settle } from './comorSocketioTools.mjs'


let closers = [] //本案之收尾函數, 結束時由後往前執行


//defer, 登記本案之收尾函數
export function defer(fn) {
    closers.push(fn)
}


//tt, 一案: 無論成敗皆收尾; 成功者另斷言過程中(含收尾)未處理之rejection恰為unhandled所列之訊息, 未給者為沒有
export function tt(name, fn, unhandled = []) {
    it(name, async function() {
        let w = watchUnhandled()
        let got = []
        try {
            await fn.call(this)
        }
        finally {
            for (let f of closers.splice(0).reverse()) {
                await f()
            }
            got = await w.stop()
        }
        assert.deepEqual(got, unhandled, 'unhandled rejection')
    })
}


//lib, 啟動本套件伺服器: 未給authenticate與funLog者給全部放行與不輸出, 使各案只看得到自己之診斷
export async function lib(opt) {
    let l = await startLib(WComorSocketioServer, { authenticate: () => true, funLog: () => {}, ...opt })
    defer(l.stop)
    return l
}


//raw, 開啟原生socket.io使用者端
export async function raw(l, ioOpt) {
    let r = await openRaw(l.url, ioOpt)
    defer(r.close)
    return r
}


//fixture, 啟動夾具伺服器, 供控制回覆內容
export async function fixture(handler) {
    let fx = await startFixture(8851, handler)
    defer(fx.close)
    return fx
}


//RECONN, 快速之自動重連
export let RECONN = { reconnectionDelay: 30, reconnectionDelayMax: 30, randomizationFactor: 0 }


//client, 建立本套件使用者端(預設不自動重連), 回傳{ pm, c }, c為各回呼之計數
export function client(url, opt = {}) {
    let c = { open: 0, close: 0, reconn: 0, errors: [] }
    let pm = new WComorSocketioClient({
        url,
        ioSettings: { reconnection: false },
        open: () => c.open++,
        close: () => c.close++,
        reconn: () => c.reconn++,
        error: (err) => c.errors.push(err),
        ...opt,
    })
    defer(() => pm.close())
    return { pm, c }
}


//noNet, 把socket.io-client之Manager.open換成空函數: 使用者端若仍建立連線物件亦不發起任何網路連線
export async function noNet(fn) {
    let orig = Manager.prototype.open
    Manager.prototype.open = function() {
        return this
    }
    let spy = spyClientInternals()
    try {
        await fn(spy)
    }
    finally {
        spy.closeAll()
        spy.restore()
        Manager.prototype.open = orig
    }
}


//captureConsole, 暫時以收集器取代主控台之輸出, 回傳{ lines, restore }
export function captureConsole() {
    let names = ['log', 'warn', 'error', 'info', 'debug']
    let origs = names.map((k) => console[k])
    let lines = []
    names.forEach((k) => {
        console[k] = (...args) => lines.push(args.join(' '))
    })
    return {
        lines,
        restore: () => names.forEach((k, i) => {
            console[k] = origs[i]
        }),
    }
}


//assertRefused, 以given建立使用者端, 斷言以固定訊息reject: 出錯之鍵以後者皆不讀取, 不建立連線物件, 回呼0次, 主控台0行; given之值為函數get者以存取器給之
let KEYS = ['token', 'url', 'ioSettings', 'open', 'close', 'error', 'reconn'] //讀取之順序
export async function assertRefused(given, badKey, message, hint) {
    await noNet(async function(spy) {
        let reads = []
        let calls = []
        let opt = {}
        for (let k of KEYS) {
            Object.defineProperty(opt, k, {
                enumerable: true,
                get: function() {
                    reads.push(k)
                    if (Object.hasOwn(given, k)) {
                        return given[k]()
                    }
                    return ['token', 'url', 'ioSettings'].includes(k) ? undefined : () => calls.push(k)
                },
            })
        }
        let con = captureConsole()
        let s = null
        try {
            s = await settle(new WComorSocketioClient(opt), 5000)
        }
        finally {
            con.restore()
        }
        assert.equal(s.state, 'rejected', hint)
        assert.equal(s.e instanceof Error, true, hint)
        assert.equal(s.e.message, message, hint)
        assert.equal(Object.hasOwn(s.e, 'code'), false, hint)
        assert.deepEqual(reads.filter((k) => KEYS.indexOf(k) > KEYS.indexOf(badKey)), [], hint)
        assert.equal(spy.sockets.size, 0, hint)
        assert.deepEqual(calls, [], hint)
        assert.deepEqual(con.lines, [], hint)
    })
}


//assertCallErr, 本套件使用者端之呼叫所得之拒絕值: 為Error, code與訊息相符; 對端未給name與code者沒有remoteName與remoteCode鍵
export function assertCallErr(s, code, message) {
    assert.equal(s.state, 'rejected', `state=${s.state}`)
    assert.equal(s.e instanceof Error, true)
    assert.deepEqual({ code: s.e.code, message: s.e.message }, { code, message })
    assert.equal(Object.hasOwn(s.e, 'remoteName') || Object.hasOwn(s.e, 'remoteCode'), false)
}


//handshake, 以HTTP長輪詢送出一次socket.io交握, 回傳{ status, data }, data為成功時伺服器給之參數(含單則上限maxPayload)
export function handshake(url, path = '/socket.io') {
    return new Promise(function(resolve, reject) {
        http.get(`${url}${path}/?EIO=4&transport=polling`, { agent: false }, function(res) {
            let text = ''
            res.on('data', (b) => {
                text += b
            })
            res.on('end', () => {
                resolve({ status: res.statusCode, data: res.statusCode === 200 ? JSON.parse(text.slice(1)) : null })
            })
        }).on('error', reject)
    })
}
