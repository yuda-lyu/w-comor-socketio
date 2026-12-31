//使用者端之opt.url: 只解析一次, 所檢查之主機與實際連線之主機為同一個; Node.js與瀏覽器建置檔皆驗, 只連本機位址
//規則帳本: sgud/rule/rulebook.md
import assert from 'assert/strict'
import net from 'net'
import Hapi from '@hapi/hapi'
import WComorSocketioServer from '../src/WComorSocketioServer.mjs'
import { yieldLoop, stopHapi, spyClientInternals } from './tools/comorSocketioTools.mjs'
import { tt, defer, fixture, client, assertRefused } from './tools/caseHelper.mjs'
import { runChild } from './tools/runChild.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


useNetGuard()


let ERR = 'invalid opt.url or opt.ioSettings: can not create a connection'


//hasIpv6, 本機是否有IPv6迴路
let hasIpv6 = await new Promise((resolve) => {
    let s = net.createServer()
    s.once('error', () => resolve(false))
    s.listen(0, '::1', () => s.close(() => resolve(true)))
})


//watchConnect, 執行fn(connects)期間攔下全部TCP連線而不真的連出, connects為各次連線之[主機, 埠]
async function watchConnect(fn) {
    let connects = []
    let orig = net.Socket.prototype.connect
    net.Socket.prototype.connect = function(...args) {
        let a = Array.isArray(args[0]) ? args[0][0] : args[0]
        connects.push([a.host, Number(a.port)])
        process.nextTick(() => {
            this.destroy(new Error('blocked by the test'))
        })
        return this
    }
    try {
        await fn(connects)
    }
    finally {
        net.Socket.prototype.connect = orig
    }
}


//targets, 以url建立使用者端, 回傳{ uri, nsp, hosts }: uri為交給socket.io-client之網址, nsp為其命名空間, hosts為以各傳輸實際連線之[主機, 埠]; 被拒者為null
async function targets(url, connects, transports = ['polling', 'websocket']) {
    let hosts = []
    let uri = null
    let nsp = null
    for (let transport of transports) {
        connects.length = 0
        let spy = spyClientInternals()
        let ends = []
        let { pm, c } = client(url, { ioSettings: { reconnection: false, transports: [transport] } })
        spy.restore()
        pm.catch((e) => ends.push(e))
        for (let i = 0; ends.length === 0 && i < 10000; i++) { //連線被攔下者經opt.error通知後reject(不自動重連而連不上); 全程不經計時器與網路, 故只讓出事件迴圈
            await yieldLoop()
        }
        assert.equal(ends.length, 1, url)
        let refused = ends[0].message === ERR
        assert.deepEqual([ends[0].code, c.errors.length], refused ? [undefined, 0] : ['W_COMOR_DISCONNECTED', 1], url)
        await pm.close()
        if (refused) {
            return null
        }
        let sock = Array.from(spy.sockets)[0]
        uri = sock.io.uri
        nsp = sock.nsp
        hosts.push(...connects)
    }
    return { uri, nsp, hosts }
}


//wrap, 於主機之起首、中段、結尾各放入字元v
function wrap(v) {
    return [`${v}srv`, `s${v}rv`, `srv${v}`]
}


//BAD_CHARS, 主機不收之字元
let BAD_CHARS = ['!', '$', '&', '(', ')', '*', ',', '=', '~', '+', ';', '{', '}', '"', '\'', '`']


//SPACES, 不收之空白、控制字元與看不見之格式字元(頭尾者已先去除, 不在此限)
let SPACES = [' ', '\t', '\n', '\r', '\v', '\f', '\u00a0', '\u2028', '\u3000', '\ufeff', '\0', '\x01', '\x1f', '\x7f', '\x85', '\x9f', '\u200b', '\u00ad', '\u2060', '\u200d', '\u202e']


//BAD_URL_PATHS, 網址之主機與埠之後不收之路徑: 判定以所寫者為準, 解析後為/者(如/./)亦不收
let BAD_URL_PATHS = ['/ns', '/ns/', '/a/b', '/[x]', '/]x[', '/@other:2', '/$a,;{}"\'`', '/a\nb', '/中文', '//', '//x', '/.', '/./', '/..', '/%2f', '/%2e', '/\\', '/ /']


//BAD_PATHS, 不以/起首之ioSettings.path
let BAD_PATHS = ['HLW/SSO/', '.test/x', '@other/x', ':2/x', '\\x', ' /x', '?x']


describe('api-client-url', function() {


    describe('不可用之網址: 以固定訊息(不含該網址)reject, 不建立連線物件、不讀其餘之鍵', function() {

        let groups = [
            ['漏寫協定', ['srv', 'srv:1', 'localhost:8080', '127.0.0.1:1', '127.0.0.1', 'not a url', ' ']],
            ['協定不在所列四種(含只差起首、結尾者)', ['ftp', 'mqtt', 'file', 'httpx', 'httpss', 'xhttp', 'htt', 'wsx', 'wsss', 'xws', 'w', 'http+unix'].map((v) => `${v}://srv:1`)],
            ['斜線數不對, 或以反斜線、定位字元充當或隔開斜線', ['http:srv:1', 'http:/srv:1', 'http:///srv:1', 'http:////srv:1', 'ws:/srv:1', 'http:\\\\srv:1', 'http:/\\srv:1', 'http://\\srv:1', 'http:/\t/srv:1', 'http://\t/srv:1']],
            ['主機後為反斜線', ['http://srv\\', 'http://srv:1\\', 'http://srv\\?x=1', 'http://srv\\x', 'http://srv:1\\x', 'http://u\\x@srv:1']],
            ['沒有主機', ['http://', 'http://:1', 'http://u:p@', 'http:///', 'http://?x=1']],
            ['路徑不是空或/(socket.io當成命名空間而永遠連不上), 不論其後有無查詢參數與#', BAD_URL_PATHS.flatMap((v) => [`http://srv${v}`, `http://srv:1${v}`, `http://srv:1${v}?x=1#z`, `http://u:p@[::1]:1${v}#z`])],
            ['於Node.js不收相對網址', ['/', '/?x=1', '//srv:1', '//srv:1/', '/x']],
            ['主機含不收之字元', ['%73', ' ', ...BAD_CHARS].flatMap(wrap).map((v) => `http://${v}:1`)],
            ['主機含不收之字元之其他寫法', [`http://\${host}:1`, 'http://srv1,srv2:1', 'http://%31%32%37.0.0.1:1', 'http://127.0.0.1%2e:1', 'http://127.0.0.1;x', 'http://127.0.0.1;x:1/?@y', 'http://127.0.0.1;x:1?@y', 'http://127.0.0.1;x:1#@y', 'http://u:p@127.0.0.1;x:1', 'http://u:p/x@srv:1']],
            ['去頭尾空白後任何一處含空白、控制字元或格式字元(各處各一)', SPACES.flatMap((v) => [`ht${v}tp://srv:1`, `http:/${v}/srv:1`, `http://${v}srv:1`, `http://s${v}rv:1`, `http://srv${v}:1`, `http://srv:${v}1`, `http://srv:1${v}/`, `http://u${v}:p@srv:1`, `http://srv:1/?a${v}b`, `http://srv:1?${v}b`, `http://srv:1/#a${v}b`, `http://[::${v}1]:1`])],
            ['主機總長逾253或單段逾63', [`${'a'.repeat(63)}.`.repeat(3) + 'a'.repeat(62), 'a'.repeat(300), 'a'.repeat(64), `srv.${'a'.repeat(64)}.x`].map((v) => `http://${v}:1`)],
            ['埠為0、逾65535或不是數字', ['http://srv:0', 'http://srv:00/', 'ws://srv:0', 'http://srv:65536', 'http://srv:1x', 'http://srv:-1', 'http://srv:+1', 'http://srv:1:2']],
            ['方括號內不是IPv6, 或IPv6沒有方括號', ['http://[srv]:1', 'http://s[r]v:1', 'http://[::1]x:1', 'http://[::1', 'http://::1:1', 'http://[fe80::1%25eth0]:1', 'http://[1.2.3.4]:1']],
        ]
        for (let [name, urls] of groups) {
            tt(name, async function() {
                for (let url of urls) {
                    await assertRefused({ url: () => url }, 'url', ERR, url)
                }
            })
        }

    })


    describe('ioSettings.path: 須以/起首, 否則會接成另一個主機或無效之網址', function() {

        tt('不以/起首者以固定訊息reject而不連線; 以/起首者與空字串、未給者皆連往所寫之主機', async function() {
            await watchConnect(async function(connects) {
                for (let transport of ['polling', 'websocket']) {
                    for (let path of [...BAD_PATHS, new String('sub')]) { // eslint-disable-line no-new-wrappers
                        let { pm, c } = client('http://srv:1', { ioSettings: { reconnection: false, transports: [transport], path } })
                        let e = await pm.then(() => null, (e) => e)
                        assert.equal(e?.message, ERR, String(path))
                        assert.deepEqual([c, connects], [{ open: 0, close: 0, reconn: 0, errors: [] }, []], String(path))
                    }
                    for (let path of ['/HLW/SSO/', '/x', '/', '//other/x', '', undefined]) {
                        connects.length = 0
                        let { pm, c } = client('http://srv:1', { ioSettings: { reconnection: false, transports: [transport], path } })
                        await assert.rejects(pm, { code: 'W_COMOR_DISCONNECTED' }, String(path))
                        assert.deepEqual([c.errors.length, connects], [1, [['srv', 1]]], String(path))
                        await pm.close()
                    }
                    connects.length = 0
                }
            })
        })

    })


    describe('可用之網址: 以解析後之主機重新組出, 兩種傳輸皆連往該主機與埠', function() {

        let long = `${'a'.repeat(63)}.`.repeat(3) + 'a'.repeat(61) //總長253

        //列: [網址, 交給socket.io-client之網址, 主機, 埠]
        let table = [
            ['http://srv:1', 'http://srv:1', 'srv', 1],
            ['https://srv:1', 'https://srv:1', 'srv', 1],
            ['ws://srv:1', 'ws://srv:1', 'srv', 1],
            ['wss://srv:1', 'wss://srv:1', 'srv', 1],
            ['HTTP://srv:1', 'http://srv:1', 'srv', 1],
            ['Https://srv:1', 'https://srv:1', 'srv', 1],
            ['WS://srv:1', 'ws://srv:1', 'srv', 1],
            ['wSS://srv:1', 'wss://srv:1', 'srv', 1],
            [' http://srv:1\n', 'http://srv:1', 'srv', 1],
            ['\t\r\n\u3000\ufeffhttp://srv:1/?a=1 \t', 'http://srv:1/?a=1', 'srv', 1],
            ['http://srv:1/?a=%20%0a%00', 'http://srv:1/?a=%20%0a%00', 'srv', 1],
            ['http://srv', 'http://srv', 'srv', 80],
            ['https://srv', 'https://srv', 'srv', 443],
            ['http://srv:', 'http://srv', 'srv', 80],
            ['http://srv:0081', 'http://srv:81', 'srv', 81],
            ['http://srv:65535', 'http://srv:65535', 'srv', 65535],
            ['http://SRV:1', 'http://srv:1', 'srv', 1],
            ['http://ＳＲＶ:1', 'http://srv:1', 'srv', 1],
            ['http://中文.example:1', 'http://xn--fiq228c.example:1', 'xn--fiq228c.example', 1],
            ['http://s_r-v.example:1', 'http://s_r-v.example:1', 's_r-v.example', 1],
            [`http://${long}:1`, `http://${long}:1`, long, 1],
            ['http://0x7f.1:1', 'http://127.0.0.1:1', '127.0.0.1', 1],
            ['http://u:p@srv:1', 'http://srv:1', 'srv', 1],
            ['http://a:1@b:2@srv:1', 'http://srv:1', 'srv', 1],
            ['http://$u,;{:p%zz"\'`%@srv:1', 'http://srv:1', 'srv', 1],

            //主機與埠之後: 空或/, 其後之查詢參數與#不影響主機
            ['http://srv/', 'http://srv/', 'srv', 80],
            ['http://srv:1/', 'http://srv:1/', 'srv', 1],
            ['http://srv:1/?x=1&y=%20#z', 'http://srv:1/?x=1&y=%20#z', 'srv', 1],
            ['http://srv?x=1', 'http://srv?x=1', 'srv', 80],
            ['http://srv#z', 'http://srv#z', 'srv', 80],
            ['http://srv:1/#/ns', 'http://srv:1/#/ns', 'srv', 1],
            ['http://srv:1/?@other:2', 'http://srv:1/?@other:2', 'srv', 1],
            ['http://srv:1?u=http://other:2/@x', 'http://srv:1?u=http://other:2/@x', 'srv', 1],
            ['http://srv:1/?$a,;{}"\'`\\', 'http://srv:1/?$a,;{}"\'`\\', 'srv', 1],

            //查詢參數與#內之方括號
            ['http://srv:1/?a[0]=1', 'http://srv:1/?a%5B0%5D=1', 'srv', 1],
            ['http://srv:1?]x[', 'http://srv:1?%5Dx%5B', 'srv', 1],
            ['http://srv:1/#[x]', 'http://srv:1/#%5Bx%5D', 'srv', 1],

            //IPv6: 連線所用者不帶方括號
            ['http://[::1]:1', 'http://[::1]:1', '::1', 1],
            ['wss://[::1]', 'wss://[::1]', '::1', 443],
            ['http://u:p@[0:0:0:0:0:0:0:1]:1/?y=1', 'http://[::1]:1/?y=1', '::1', 1],
            ['http://[1::AB]:1', 'http://[1::ab]:1', '1::ab', 1],
            ['http://[::1]:1/?a[0]=1', 'http://[::1]:1/?a%5B0%5D=1', '::1', 1],
        ]

        tt('各種寫法', async function() {
            await watchConnect(async function(connects) {
                for (let [url, uri, host, port] of table) {
                    assert.deepEqual(await targets(url, connects), { uri, nsp: '/', hosts: [[host, port], [host, port]] }, url)
                }
            })
        })

        tt('隨機拼接之網址: 收下者所連之主機與埠, 與標準解析(URL)所得者相同, 且其路徑為空或/', async function() {
            let parts = ['srv', 'a', '1', '127.0.0.1', '.', ':', ':1', ':0', ':80', '@', '/', '//', '\\', '?', '#', '[', ']', '[::1]', '%', '%2e', '{', '}', '"', '\'', '`', ';', '$', '!', ',', '=', '&', '-', '_', ' ', '\t', '中', 'Ａ', '。', 'u:p@', 'x'.repeat(63), '?a[0]=1', 'SRV', '/?', '/#', '/.', '/%2f']
            let heads = ['http://', 'http://srv', 'https://a', 'ws://srv:1', 'WSS://', 'http:/', ' http://1']
            let seed = 7
            let rnd = () => { //固定種子之線性同餘, 使每次之網址相同; 乘積須小於2^53, 否則捨入後週期極短而網址大量重複
                seed = (seed * 48271) % 2147483647
                return seed / 2147483647
            }
            let pick = (list) => list[Math.floor(rnd() * list.length)]
            let n = { taken: 0, refused: 0 }
            await watchConnect(async function(connects) {
                for (let i = 0; i < 10000; i++) {
                    let url = pick(heads)
                    for (let k = Math.floor(rnd() * 5); k > 0; k--) {
                        url += pick(parts)
                    }
                    let r = await targets(url, connects, [i % 2 === 0 ? 'polling' : 'websocket'])
                    if (r === null) {
                        n.refused++
                        continue
                    }
                    n.taken++
                    let u = new URL(url.trim())
                    let port = u.port === '' ? (/^(https|wss):$/.test(u.protocol) ? 443 : 80) : Number(u.port)
                    assert.deepEqual(r.hosts, [[u.hostname.replace(/^\[|\]$/g, ''), port]], JSON.stringify(url))
                    let path = url.trim().split('//').slice(1).join('//').replace(/^[^/?#]*/, '').split(/[?#]/)[0] //取自所寫之網址, 不經解析
                    assert.ok(path === '' || path === '/', JSON.stringify(url))
                    assert.equal(r.nsp, '/', JSON.stringify(url)) //本套件之伺服器只有根命名空間
                }
            })
            assert.ok(n.taken > 2000 && n.refused > 2000, JSON.stringify(n)) //兩者皆有相當數量, 比對才有意義
        })

        tt('查詢參數(含名稱帶方括號與中文者)原樣送達伺服器端', async function() {
            let fx = await fixture((socket, req, f) => f.reply(socket, req, { sys: 'sys', funcs: ['f'] }))
            for (let slash of ['', '/']) {
                let wo = await client(`${fx.url}${slash}?a[0]=1&b=%5Bx%5D&c=[y]&中=文#z`).pm
                assert.deepEqual(Object.keys(wo), ['f'])
                let { 'a[0]': a0, b, c, 中: zh } = fx.sockets.at(-1).handshake.query
                assert.deepEqual({ a0, b, c, zh }, { a0: '1', b: '[x]', c: '[y]', zh: '文' })
            }
        })

    })


    describe('主機為IPv6之網址', function() {

        //沒有IPv6迴路者以固定理由略過(理由列於案名)
        let ttIpv6 = hasIpv6 ? tt : it.skip
        ttIpv6(`兩種傳輸皆可連線並呼叫${hasIpv6 ? '' : '[略過: 本機沒有IPv6迴路(::1)]'}`, async function() {
            let server = Hapi.server({ port: 0, host: '::1' })
            defer(() => stopHapi(server))
            let srv = await new WComorSocketioServer({ serverHapi: server, authenticate: () => true, funcs: { f: (v) => v + 1 } })
            await server.start()
            for (let url of [`http://[::1]:${server.info.port}`, `ws://u:p@[0:0:0:0:0:0:0:1]:${server.info.port}`]) {
                for (let transport of ['polling', 'websocket']) {
                    let { pm, c } = client(url, { ioSettings: { reconnection: false, transports: [transport] } })
                    let wo = await pm
                    assert.equal(await wo.f(1), 2, `${url} ${transport}`)
                    assert.deepEqual(c.errors, [], `${url} ${transport}`)
                    await pm.close()
                }
            }
            await srv.close()
        })

    })


    describe('瀏覽器(socket.io-client之瀏覽器建置檔加替身XMLHttpRequest與WebSocket)', function() {

        it('兩種傳輸皆開啟所寫之主機與埠, 相對網址以頁面補全; 不可用者以同一訊息拒絕而不開啟', async function() {

            //列: [網址, 協定(http者另以ws開啟, https者另以wss開啟), 主機與埠]
            let table = [
                ['http://srv:1', 'http', 'srv:1'],
                ['ws://srv:1', 'http', 'srv:1'],
                ['https://srv:1', 'https', 'srv:1'],
                ['wss://srv:1', 'https', 'srv:1'],
                ['HTTP://srv:1', 'http', 'srv:1'],
                ['Wss://srv:1', 'https', 'srv:1'],
                ['http://srv', 'http', 'srv'],
                ['https://srv', 'https', 'srv'],
                ['http://中文.example:1', 'http', 'xn--fiq228c.example:1'],
                ['http://ＳＲＶ:1', 'http', 'srv:1'],
                ['http://$u,:p%zz@srv:1/?x=1#z', 'http', 'srv:1'],
                ['http://a:1@b:2@srv:1', 'http', 'srv:1'],
                ['http://srv:1/?a[0]=1', 'http', 'srv:1'],
                ['http://srv:1/#[x]', 'http', 'srv:1'],
                ['http://[::1]:1', 'http', '[::1]:1'],
                ['wss://[::1]', 'https', '[::1]'],
                ['ws://u:p@[0:0:0:0:0:0:0:1]:1/?a[0]=1', 'http', '[::1]:1'],

                //相對網址: 頁面為http://page.example:3000/app/i.html
                ['/', 'http', 'page.example:3000'],
                ['/?x=1', 'http', 'page.example:3000'],
                ['/#/ns', 'http', 'page.example:3000'],
                ['/?x\\y', 'http', 'page.example:3000'],
                ['//srv', 'http', 'srv'],
                ['//srv:1', 'http', 'srv:1'],
                ['//srv:1/', 'http', 'srv:1'],
                ['//srv:1?x=1', 'http', 'srv:1'],
                ['//srv:1/?x=1', 'http', 'srv:1'],
            ]
            let refused = [
                ...BAD_CHARS.flatMap(wrap).map((v) => `http://${v}:1`),
                `http://\${host}:1`, 'http://srv1,srv2:1', `http://${'a'.repeat(300)}:1`, 'http://srv:0', 'http://s%72v:1',
                'srv', 'srv:1', 'localhost:8080', 'ftp://srv:1', 'mqtt://srv:1',
                'http:srv:1', 'http:/srv:1', 'http:///srv:1', 'http:\\\\srv:1', 'http://', 'http://:1', 'http://[srv]:1',
                '//', '///srv', '//srv,x/', '//srv:0', '//\\srv', '/\\srv', '/\t/srv', '/\n/srv', '/\r/srv',
                ...[' ', '\t', '\n', '\0'].flatMap((v) => [`http://s${v}rv:1`, `http://srv:1/?a${v}b`, `/?a${v}b`, `//s${v}rv:1`]),
                ...BAD_URL_PATHS.flatMap((v) => [`http://srv:1${v}`, `//srv:1${v}?x=1`]), '/ns', '/ns/', '/ns?x=1', '/ns#z', '/[x]', '/./', '/%2f',
            ]
            let rows = await runChild('browserChild.mjs', [JSON.stringify([...table.map(([url]) => url), ...refused])])
            assert.deepEqual(rows, [
                ...table.map(([url, protocol, host]) => ({ url, polling: [`${protocol}://${host}/socket.io/`], websocket: [`${protocol === 'http' ? 'ws' : 'wss'}://${host}/socket.io/`] })),
                ...refused.map((url) => ({ url, polling: ERR, websocket: ERR })),
            ])
        })

        it('ioSettings.path不以/起首者以同一訊息拒絕而不開啟, 以/起首者照用', async function() {
            let url = 'http://srv:1'
            let rows = await runChild('browserChild.mjs', [JSON.stringify([...BAD_PATHS.map((path) => [url, path]), [url, '/HLW/SSO/'], [url, '']])])
            assert.deepEqual(rows, [
                ...BAD_PATHS.map(() => ({ url, polling: ERR, websocket: ERR })),
                { url, polling: ['http://srv:1/HLW/SSO/'], websocket: ['ws://srv:1/HLW/SSO/'] },
                { url, polling: ['http://srv:1/socket.io/'], websocket: ['ws://srv:1/socket.io/'] },
            ])
        })

    })

})
