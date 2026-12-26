import toPath from 'lodash-es/toPath.js'
import WComorSocketioClient from '../../src/WComorSocketioClient.mjs'
import { settle, startFixture } from './comorSocketioTools.mjs'
import { runChild } from './runChild.mjs'


//本檔兼作子行程之進入檔: 綁定函數名單並比對內建物件置於子行程, 使內建物件即使有變亦不影響測試行程


/**
 * 依函數名稱之路徑逐段取值, 只走自有屬性, 走不到者回undefined
 */
function getOwn(o, name) {
    return toPath(name).reduce((v, k) => (v !== undefined && v !== null && Object.hasOwn(v, k) ? v[k] : undefined), o)
}


/**
 * 啟動可更換名單之夾具伺服器, 執行fn(bind)後關閉
 * bind(names, check)以該名單建立一個使用者端, 建構之Promise落定(永不落定者為pending)後呼叫check({ s, wo, called, errs })並關閉之: s為落定之結果, wo為操作物件, 各函數之回覆為伺服器端收到之函數名稱, called為伺服器端收到之函數名稱(不含取名單者), errs為opt.error收到者
 */
export async function withNames(fn) {
    let list = []
    let called = []
    let fx = await startFixture(8901, (socket, req, f) => {
        if (req.func === 'getFuncs') {
            f.reply(socket, req, { sys: 'sys', funcs: list })
            return
        }
        called.push(req.func)
        f.reply(socket, req, req.func)
    })
    try {
        return await fn(async function(names, check) {
            list = names
            called.length = 0
            let errs = []
            let pm = new WComorSocketioClient({ url: fx.url, ioSettings: { reconnection: false, transports: ['websocket'] }, error: (e) => errs.push(e) })
            try {
                let s = await settle(pm)
                return await check({ s, wo: s.v, called, errs })
            }
            finally {
                await pm.close()
            }
        })
    }
    finally {
        await fx.close()
    }
}


/**
 * 逐一呼叫各名稱所在處之函數, 回傳各名稱實際執行之伺服器端函數(null為該處沒有本套件所綁之函數)
 */
export async function runNames(wo, names) {
    let rs = []
    for (let name of names) {
        let f = getOwn(wo, name)
        rs.push(typeof f === 'function' ? (await settle(Promise.resolve(f(1)))).v : null)
    }
    return rs
}


//snap, 自三個內建原型起可取得之全部物件與函數(含各原型上之函數與其建構函數), 逐一記其自有鍵(含不可列舉者與Symbol)之描述
function snap() {
    let m = new Map()
    let todo = [['Object.prototype', Object.prototype], ['Function.prototype', Function.prototype], ['Array.prototype', Array.prototype]]
    while (todo.length > 0) {
        let [name, o] = todo.shift()
        if (m.has(o)) {
            continue
        }
        let ds = new Map(Reflect.ownKeys(o).map((k) => [k, Object.getOwnPropertyDescriptor(o, k)]))
        m.set(o, { name, ds })
        for (let [k, d] of ds) {
            for (let v of [d.value, d.get, d.set]) {
                if (v !== null && (typeof v === 'object' || typeof v === 'function')) {
                    todo.push([`${name}.${String(k)}`, v])
                }
            }
        }
    }
    return m
}


//restore, 比對快照後之改動並還原, 回傳有改動之位置
function restore(m) {
    let rs = []
    for (let [o, { name, ds }] of m) {
        for (let k of Reflect.ownKeys(o)) {
            if (!ds.has(k)) {
                rs.push(`${name}.${String(k)} added`)
                Reflect.deleteProperty(o, k)
            }
        }
        for (let [k, d] of ds) {
            let n = Object.getOwnPropertyDescriptor(o, k)
            if (n === undefined || Object.keys(d).some((p) => !Object.is(d[p], n[p]))) {
                rs.push(`${name}.${String(k)} changed`)
                Object.defineProperty(o, k, d)
            }
        }
    }
    return rs
}


//probe, 以刻意之改動驗證比對本身: 內建函數上不可列舉之鍵、Symbol鍵、換掉內建函數, 皆須看得到且可還原
function probe() {
    let m = snap()
    Object.defineProperty(Array.prototype.push, 'k1', { value: 1, configurable: true })
    Object.prototype.toString[Symbol('k2')] = 1
    let fp = Function.prototype
    fp.bind = fp.apply
    return { seen: restore(m), left: restore(m) }
}


//bindAll, 子行程: 逐一以名單建立使用者端, 回報各名稱被呼叫時實際執行之函數, 與綁定前後內建物件之改動
async function bindAll(lists) {
    let rows = []
    await withNames(async function(bind) {
        for (let names of lists) {
            let m = snap()
            rows.push(await bind(names, async function({ s, wo }) {
                let changed = restore(m)
                return { names, state: s.state, runs: s.state === 'resolved' ? await runNames(wo, names) : [], changed }
            }))
        }
    })
    return { probe: probe(), rows }
}


/**
 * 於子行程以各名單建立使用者端並比對內建物件, 回傳{ probe, rows }: probe為比對本身之自驗, rows為各名單之{ names, state, runs, changed }
 */
export async function bindInChild(lists) {
    return runChild('bindHelper.mjs', ['bindAll', JSON.stringify(lists)])
}


if (process.argv[2] === 'bindAll') {
    bindAll(JSON.parse(process.argv[3])).then((r) => process.send(r))
}
