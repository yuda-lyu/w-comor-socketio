import { fork } from 'child_process'
import { fileURLToPath } from 'url'
import WComorSocketioServer from '../../src/WComorSocketioServer.mjs'
import WComorSocketioClient from '../../src/WComorSocketioClient.mjs'
import { HOST, occupyPort } from './comorSocketioTools.mjs'


//本檔兼作子行程之進入檔: 於子行程內建立並關閉兩端, 由父行程判定其是否自行結束(沒有殘留之連線與計時器)


//run, 子行程: 使用者端各處於已連線、重連中、從未連上時關閉, 伺服器亦關閉, 其後不呼叫process.exit
async function run() {
    let opt = { authenticate: () => true, funcs: { f: () => 1 }, funLog: () => {}, port: 0, host: HOST }
    let ioSettings = { reconnectionDelay: 30, reconnectionDelayMax: 30 }
    let srvA = await new WComorSocketioServer(opt)
    let srvB = await new WComorSocketioServer(opt)
    let a = new WComorSocketioClient({ url: `http://${HOST}:${srvA.port}`, ioSettings })
    let b = new WComorSocketioClient({ url: `http://${HOST}:${srvB.port}`, ioSettings })
    await Promise.all([a, b])
    await srvB.close()
    let busy = await occupyPort()
    await busy.close()
    let c = null
    await new Promise((resolve) => {
        c = new WComorSocketioClient({ url: `http://${HOST}:${busy.port}`, ioSettings, error: resolve })
    })
    await Promise.all([a.close(), b.close(), c.close()])
    await srvA.close()
    process.send('closed')
    process.disconnect()
}


//runClosed, 執行子行程並等其自行結束, 回傳{ msgs, code, signal }; 逾時者由本函數結束之, 其signal不為null(上限僅防懸置, 整機滿載時子行程單是載入即可能逾1分鐘)
export function runClosed(ms = 150000) {
    return new Promise((resolve) => {
        let cp = fork(fileURLToPath(import.meta.url), ['closeRun'], { env: { ...process.env, NODE_OPTIONS: '' }, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true })
        let msgs = []
        let killer = setTimeout(() => cp.kill(), ms)
        cp.on('message', (m) => msgs.push(m))
        cp.once('close', (code, signal) => {
            clearTimeout(killer)
            resolve({ msgs, code, signal })
        })
    })
}


if (process.argv[2] === 'closeRun') {
    run()
}
