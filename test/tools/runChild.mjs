import { fork } from 'child_process'
import { fileURLToPath } from 'url'


/**
 * 執行同資料夾之一支子行程進入檔, 回傳其以process.send送出之第一則回報後結束之; 未回報即結束者拋錯(訊息含其錯誤輸出之開頭)
 */
export async function runChild(name, args) {
    let cp = fork(fileURLToPath(new URL(name, import.meta.url)), args, { env: { ...process.env, NODE_OPTIONS: '' }, execArgv: [], stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true })
    let text = ''
    cp.stderr.on('data', (b) => {
        text += b.toString('utf8')
    })
    let closed = new Promise((resolve) => cp.once('close', () => resolve(null)))
    let killer = setTimeout(() => cp.kill(), 150000) //上限僅防懸置, 整機滿載時子行程單是載入即可能逾1分鐘
    try {
        let r = await Promise.race([new Promise((resolve) => cp.once('message', resolve)), closed])
        if (r === null) {
            throw new Error(`the child ended without a result: ${text.slice(0, 500)}`)
        }
        return r
    }
    finally {
        clearTimeout(killer)
        cp.kill()
        await closed
    }
}
