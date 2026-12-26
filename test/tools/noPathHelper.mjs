import net from 'net'
import { fork } from 'child_process'
import { fileURLToPath } from 'url'
import Hapi from '@hapi/hapi'
import WComorSocketioServer from '../../src/WComorSocketioServer.mjs'
import { HOST, openRaw } from './comorSocketioTools.mjs'


//本檔兼作子行程之進入檔: 伺服器置於子行程, 使其於某請求之後結束時不影響測試行程, 並可判定其是否仍在執行


//serve, 子行程: 依mode起伺服器並告知埠
async function serve(mode) {
    let opt = { authenticate: () => true, funcs: { ok: () => 1 }, funLog: () => {} }
    if (mode === 'standalone') {
        let srv = await new WComorSocketioServer({ ...opt, port: 0, host: HOST })
        process.send({ port: srv.port })
        return
    }
    let server = Hapi.server({ port: 0, host: HOST })
    server.route({ method: 'GET', path: '/other', handler: () => 'other' })
    let srv = await new WComorSocketioServer({ ...opt, serverHapi: server })
    process.send({ port: srv.port })
}


//rawHttp, 以原始socket送一個不帶本體之請求, 讀至連線關閉
function rawHttp(port, method, target) {
    return new Promise((resolve) => {
        let text = ''
        let s = net.connect(port, HOST, () => {
            s.write(`${method} ${target} HTTP/1.1\r\nHost: ${HOST}\r\nConnection: close\r\n\r\n`)
        })
        s.on('data', (b) => {
            text += b.toString('utf8')
        })
        s.on('error', () => {})
        s.on('close', () => {
            resolve({
                key: `${method} ${target}`,
                status: Number(text.slice(9, 12)),
                isJson: /content-type: application\/json/i.test(text),
                body: text.slice(text.indexOf('\r\n\r\n') + 4),
            })
        })
    })
}


//askNoPath, 逐一送出請求目標不含路徑之請求, 其後再送正常請求與一次呼叫; 回傳各回覆與子行程是否已結束
export async function askNoPath(mode) {
    let cp = fork(fileURLToPath(import.meta.url), ['noPathServe', mode], { env: { ...process.env, NODE_OPTIONS: '' }, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true })
    let exited = false
    let closed = new Promise((resolve) => {
        cp.once('close', () => {
            exited = true
            resolve({ port: null })
        })
    })
    let killer = setTimeout(() => cp.kill(), 150000) //上限僅防懸置, 整機滿載時子行程單是載入即可能逾1分鐘
    try {
        let { port } = await Promise.race([new Promise((resolve) => cp.once('message', resolve)), closed])
        if (port === null) {
            throw new Error('server process ended before listening')
        }
        let replies = []
        for (let method of ['GET', 'HEAD', 'POST', 'PUT', 'OPTIONS']) {
            for (let target of ['x://h.test', 'x://h.test?a=1']) {
                replies.push(await rawHttp(port, method, target))
            }
        }
        let other = await rawHttp(port, 'GET', '/other')
        let output = null
        try {
            let r = await openRaw(`http://${HOST}:${port}`)
            output = (await r.rpc('ok', null, '*', 15000)).output
            r.close()
        }
        catch (err) {
            //伺服器已不可用者output維持null
        }
        return { replies, other, output, exited }
    }
    finally {
        clearTimeout(killer)
        cp.kill()
        await closed
    }
}


if (process.argv[2] === 'noPathServe') {
    serve(process.argv[3])
}
