//載入本檔即擋下非本機之連線、對預設網址(localhost:8080)之連線, 以及非本機位址之監聽: 測試一律連自建之伺服器(port 0)且只監聽本機位址, 走到預設值者即為錯誤
//被擋者以ENETGUARD錯誤結束並記錄; 各測試檔於頂層呼叫useNetGuard(), 有被擋者而未經takeBlocked取走, 該案轉紅
import net from 'net'


let blocked = []
let connect0 = net.Socket.prototype.connect
let listen0 = net.Server.prototype.listen


//isLocal, 是否為本機位址
function isLocal(host) {
    return /^(127(\.\d+){3}|::1|localhost)$/.test(host)
}


//getTarget, 由connect與listen之各種引數形式取得位址與埠, 具名管道回傳null
function getTarget(args) {
    let a = Array.isArray(args[0]) ? args[0][0] : args[0]
    if (a === null || typeof a !== 'object') {
        a = { port: a, host: typeof args[1] === 'string' ? args[1] : undefined }
    }
    return a.path ? null : { host: a.host, port: Number(a.port) }
}


function genGuardErr() {
    return Object.assign(new Error('blocked by the test net guard'), { code: 'ENETGUARD' })
}


net.Socket.prototype.connect = function(...args) {
    let t = getTarget(args)
    if (t === null || (isLocal(t.host || 'localhost') && t.port !== 8080)) {
        return connect0.apply(this, args)
    }
    blocked.push(`connect ${t.host}:${t.port}`)
    process.nextTick(() => {
        this.destroy(genGuardErr())
    })
    return this
}


net.Server.prototype.listen = function(...args) {
    let t = getTarget(args)
    if (t === null || isLocal(t.host || '')) {
        return listen0.apply(this, args)
    }
    blocked.push(`listen ${t.host}:${t.port}`)
    process.nextTick(() => {
        this.emit('error', genGuardErr())
    })
    return this
}


//takeBlocked, 取走並清空被擋之紀錄(供刻意走到預設值之案驗證守門有效)
export function takeBlocked() {
    return blocked.splice(0)
}


//useNetGuard, 於測試檔頂層呼叫, 該檔任一案有被擋之紀錄即轉紅
export function useNetGuard() {
    afterEach(function() {
        let bs = takeBlocked()
        if (bs.length > 0) {
            throw new Error(`blocked by the test net guard: ${bs.join(', ')}`)
        }
    })
}
