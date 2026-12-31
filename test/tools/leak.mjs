import { inspect } from 'util'


//walk, 逐層走訪v之全部自有屬性(含Symbol與不可列舉者, 存取器取其值)與Map、Set之內容, 遇含secret之字串或位元組即回傳其路徑, 皆無者為null
function walk(v, secret) {
    let seen = new Set()
    let queue = [[v, 'err']]
    let has = (s) => s.includes(secret)
    for (let i = 0; i < queue.length && i < 200000; i++) {
        let [o, at] = queue[i]
        if (typeof o === 'string') {
            if (has(o)) {
                return at
            }
            continue
        }
        if (o === null || !['object', 'function'].includes(typeof o) || seen.has(o)) {
            continue
        }
        seen.add(o)
        if (ArrayBuffer.isView(o)) {
            if (has(Buffer.from(o.buffer, o.byteOffset, o.byteLength).toString('latin1'))) {
                return at
            }
            continue
        }
        if (o instanceof Map || o instanceof Set) {
            queue.push([Array.from(o).flat(), at])
        }
        for (let k of Reflect.ownKeys(o)) {
            let p = `${at}.${String(k)}`
            if (has(p)) {
                return p
            }
            try {
                queue.push([o[k], p])
            }
            catch (err) {}
        }
    }
    return null
}


/**
 * 以三種方式(util.inspect深度不限、JSON.stringify、逐層屬性走訪)查v是否含secret, 回傳查得者之說明, 皆無者為[]
 */
export function leaks(v, secret) {
    let r = []
    if (inspect(v, { depth: Infinity, maxArrayLength: Infinity, maxStringLength: Infinity }).includes(secret)) {
        r.push('inspect')
    }
    let json = ''
    try {
        json = String(JSON.stringify(v))
    }
    catch (err) {
        //循環參照者無法序列化, 其內容由逐層走訪查
    }
    if (json.includes(secret)) {
        r.push('json')
    }
    let at = walk(v, secret)
    if (at !== null) {
        r.push(`walk ${at}`)
    }
    return r
}
