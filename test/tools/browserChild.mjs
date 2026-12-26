import { registerHooks } from 'module'


//子行程之進入檔(由runChild.mjs執行): 以socket.io-client之瀏覽器建置檔與替身XMLHttpRequest、WebSocket建立使用者端, 回報各網址以兩種傳輸實際開啟之網址
//引數為清單之JSON, 每項為網址或[網址, ioSettings.path], 回報為各項之{ url, polling, websocket }: 各為實際開啟之網址(去除查詢參數)之陣列, 建構之Promise被reject者為其訊息; 替身不連線, 不需真瀏覽器
//被測物須於掛妥下列替身之後才載入, 故不可匯入同資料夾之其他檔(皆會先行載入被測物)


//socket.io-client改用其瀏覽器建置檔
registerHooks({
    resolve: function(specifier, context, nextResolve) {
        if (specifier === 'socket.io-client') {
            return { ...nextResolve('socket.io-client/dist/socket.io.js', context), format: 'commonjs' }
        }
        return nextResolve(specifier, context)
    },
})


//頁面之主機與各網址者皆不同, 使改連頁面主機者看得出; 相對網址由瀏覽器以頁面網址補全, 無法解析者拋錯
let page = new URL('http://page.example:3000/app/i.html?q=1')
globalThis.window = globalThis
globalThis.location = page
globalThis.document = { URL: page.href, baseURI: page.href, cookie: '' }
let opened = []
function open(url) {
    let u = new URL(url, page)
    opened.push(`${u.origin}${u.pathname}`)
}


globalThis.XMLHttpRequest = class {
    constructor() {
        this.withCredentials = false
        this.readyState = 0
    }

    open(method, url) {
        open(url)
    }

    setRequestHeader() {}
    send() {}
    abort() {}
}


globalThis.WebSocket = class {
    constructor(url) {
        open(url)
        this.readyState = 0
    }

    send() {}
    close() {}
}


async function main() {
    let WComorSocketioClient = (await import('../../src/WComorSocketioClient.mjs')).default
    let rows = []
    for (let item of JSON.parse(process.argv[2])) {
        let [url, path] = [item].flat()
        let row = { url }
        for (let transport of ['polling', 'websocket']) {
            opened = []
            let err = null
            let pm = new WComorSocketioClient({ url, ioSettings: { transports: [transport], reconnection: false, path } })
            pm.catch((e) => {
                err = e.message
            })
            await new Promise((resolve) => setImmediate(resolve))
            await pm.close()
            row[transport] = err === null ? opened : err
        }
        rows.push(row)
    }
    process.send(rows)
}
main()
