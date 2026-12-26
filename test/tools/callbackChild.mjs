import WComorSocketioClient from '../../src/WComorSocketioClient.mjs'
import { settle, startFixture, wait, waitUntil } from './comorSocketioTools.mjs'


//子行程之進入檔(由runChild.mjs執行): 使用者端之各回呼拋錯、於其內呼叫close()者之後續; 拋出之例外由本行程之uncaughtException收下, 故須於子行程
//引數為情形清單之JSON, 每個情形為[site, act]: site為回呼之站點, act為該回呼每次被呼叫時之動作('throw'拋錯、'close'呼叫close()、'closeThrow'呼叫close()後拋錯)
//回報為{ rows, others }: rows為各情形之結果, 不符預期而未走完者為{ failed: 原因 }; others為不是由回呼所拋出之未處理例外之訊息


//caught, 本行程收到之未處理例外, origin為'uncaughtException'或'unhandledRejection'
let caught = []
process.on('uncaughtException', function(err, origin) {
    caught.push({ err, origin })
})
let throwns = []


//runCase, 執行一個情形, 回傳其結果: events為依序收到之回呼, conns為伺服器端收到之交握數, values為各次呼叫之結果, surfaced為各次所拋之例外被收下時之來源
async function runCase([site, act]) {
    let on = site.split(' ')[0]
    let events = []
    let thrown = []
    let closing = null
    let conns = 0
    let lists = 0

    let fx = await startFixture(8951, function(socket, req, f) {
        if (req.func === 'add') {
            f.reply(socket, req, req.input.p1 + req.input.p2)
            return
        }

        //取得名單失敗之情形: 只有第一次失敗
        lists++
        f.reply(socket, req, site === 'error 取得名單' && lists === 1 ? {} : { sys: 'sys', funcs: ['add'] })
    })

    //連線失敗之情形: 只有第一次交握被拒
    fx.io.engine.opts.allowRequest = function(req, callback) {
        conns++
        callback(null, !(site === 'error 連線' && conns === 1))
    }

    //cb, 記錄該回呼, 為本情形之站點者執行其動作
    let cb = (name) => function() {
        events.push(name)
        if (name !== on) {
            return
        }
        if (act !== 'throw') {
            closing = pm.close()
        }
        if (act !== 'close') {
            let e = new Error(`callback ${site} ${act}`)
            thrown.push(e)
            throwns.push(e)
            throw e
        }
    }
    let opt = {
        url: fx.url,
        ioSettings: { transports: ['websocket'], reconnectionDelay: 30, reconnectionDelayMax: 30, randomizationFactor: 0 },
    }
    for (let name of ['open', 'close', 'error', 'reconn']) {
        opt[name] = cb(name)
    }
    let pm = new WComorSocketioClient(opt)

    //add, 呼叫伺服器端函數, 不落定者為pending
    let add = async () => {
        let s = await settle(pm.then((wo) => wo.add({ p1: 1, p2: 2 })))
        return s.state === 'resolved' ? s.v : s.state
    }

    //drop, 由伺服器端中斷傳輸層, 使用者端會自動重連
    let drop = () => fx.sockets.at(-1).conn.close()

    try {
        let values = []

        //連上後呼叫一次再中斷, 使close與reconn發生
        if (on === 'close' || on === 'reconn' || (on === 'open' && act === 'throw')) {
            values.push(await add())
            drop()
        }
        await waitUntil(() => events.includes(on), `${on} called`)

        if (act === 'throw') {

            //取得名單失敗者連線不中斷, 由伺服器端中斷之, 使其重連後取得
            if (site === 'error 取得名單') {
                drop()
            }
            await waitUntil(() => events.at(-1) === 'open' && fx.sockets.length === (site === 'error 連線' ? 1 : 2), 'reconnected')
            values.push(await add())
        }
        else {
            await closing
            await wait(300) //否定式之斷言需時間窗: 已逾數次重連間隔(30毫秒)
        }

        await waitUntil(() => thrown.every((e) => caught.some((c) => c.err === e)), 'surfaced')
        return {
            events,
            conns,
            values,
            surfaced: thrown.map((e) => caught.filter((c) => c.err === e).map((c) => c.origin)),
        }
    }
    catch (err) {
        return { failed: err.message, events, conns }
    }
    finally {
        await pm.close()
        await fx.close()
    }
}


async function main() {
    let rows = []
    for (let v of JSON.parse(process.argv[2])) {
        rows.push(await runCase(v))
    }
    process.send({ rows, others: caught.filter((c) => !throwns.includes(c.err)).map((c) => String(c.err && c.err.message)) })
}
main()
