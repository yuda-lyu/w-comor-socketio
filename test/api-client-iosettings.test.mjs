//使用者端opt.ioSettings中由本套件處理之鍵path、retries、autoConnect與forceNew: 以真實socket.io連線, 只連127.0.0.1
//規則帳本: sgud/rule/rulebook.md
import assert from 'assert/strict'
import SocketIOClient from 'socket.io-client'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import { mkSink, settle, wait } from './tools/comorSocketioTools.mjs'
import { tt, defer, lib, client, noNet } from './tools/caseHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


useNetGuard()


let ERR = 'invalid opt.url or opt.ioSettings: can not create a connection'
let RETRIES = '[w-comor-socketio WComorSocketioClient] invalid opt.ioSettings.retries: must be 0 (retries is not supported), using default 0'
let AUTO = '[w-comor-socketio WComorSocketioClient] invalid opt.ioSettings.autoConnect: must be true (a delayed connection is not supported), using default true'


//made, 以ioSettings建立使用者端而不發起連線, 回傳{ sock, active, err }: sock為socket.io-client之Socket(未建立者為undefined), active為關閉前是否已開始連線, err為建構之Promise之拒絕訊息(未拒絕者為null)
async function made(ioSettings, opt = {}) {
    let r = null
    await noNet(async function(spy) {
        let { pm } = client('http://127.0.0.1:1', { ioSettings, ...opt })
        let s = await settle(pm, 20)
        let sock = Array.from(spy.sockets)[0]
        r = { sock, active: sock?.active, err: s.state === 'rejected' ? s.e.message : null }
        await pm.close()
    })
    return r
}


describe('api-client-iosettings', function() {


    describe('path', function() {

        tt('未給、undefined、null與空字串(含包裝物件)取預設; 以/起首之字串(含包裝物件)照用; 不改寫呼叫端之物件', async function() {
            let rows = [
                [{}, '/socket.io'],
                [{ path: undefined }, '/socket.io'],
                [{ path: null }, '/socket.io'],
                [{ path: '' }, '/socket.io'],
                [{ path: new String('') }, '/socket.io'], // eslint-disable-line no-new-wrappers
                [{ path: '/' }, '/'],
                [{ path: '/a/b' }, '/a/b'],
                [{ path: '/a/b/' }, '/a/b/'],
                [{ path: '/%E4%B8%AD%20a/%23%3F' }, '/%E4%B8%AD%20a/%23%3F'], //以百分比編碼書寫者
                [{ path: '/a:@!$&()*+,;=~._-' }, '/a:@!$&()*+,;=~._-'],
                [{ path: new String('/a') }, '/a'], // eslint-disable-line no-new-wrappers
            ]
            for (let [ioSettings, path] of rows) {
                let keep = { ...ioSettings }
                let { sock, err } = await made(ioSettings)
                assert.equal(err, null)
                assert.equal(sock.io.opts.path, path, String(ioSettings.path))
                assert.deepEqual(ioSettings, keep)
            }
        })

        tt('其餘非字串者、不以/起首者與解析後即不同於所寫者, 以固定訊息reject, 不建立連線物件, 不改用預設', async function() {
            let bads = [
                0, 1, NaN, false, true, 10n, Symbol('/a'), {}, [], ['/a'], () => '/a', Object(0), { toString: () => '/a' }, 'a', ' /a', new String('a'), // eslint-disable-line no-new-wrappers
                '/a?b=1', '/a?', '/a#b', '/a#', '/a b', '/a ', '/a\tb', '/a\n', '/中', '/é', '/a\u200b', '/.', '/./a', '/a/./b', '/..', '/../a', '/a/../b', '/a/..', '/%2e/a', '/a\\b', '/"a"', '/{a}', '/<a>', new String('/a b'), // eslint-disable-line no-new-wrappers
            ]
            for (let path of bads) {
                let { sock, err } = await made({ path })
                assert.deepEqual([err, sock], [ERR, undefined], `${Object.prototype.toString.call(path)} ${typeof path === 'string' ? path : ''}`)
            }
        })

        tt('建立連線物件時由socket.io-client拋錯者, 亦以同一訊息reject', async function() {
            assert.equal((await made({ parser: {} })).err, ERR)
        })

    })


    describe('retries', function() {

        tt('一律以0建立; 給了非0者於debug為true時提示恰一次, 未開debug者不提示; 不改寫呼叫端之物件', async function() {
            for (let [retries, warned] of [[1, true], [3, true], ['2', true], [Infinity, true], [true, true], [NaN, true], ['', true], [false, true], [0, false], [undefined, false], [null, false]]) {
                for (let debug of [undefined, true]) {
                    getOptReader.resetWarned()
                    let sink = mkSink()
                    let ioSettings = { retries, ackTimeout: 100 }
                    let { sock, err } = await made(ioSettings, { debug, funLog: sink.fn })
                    assert.equal(err, null)
                    assert.equal(sock._opts.retries, 0, String(retries))
                    assert.deepEqual(sink.msgs, warned && debug ? [RETRIES] : [], String(retries))
                    assert.deepEqual(ioSettings, { retries, ackTimeout: 100 })
                }
            }
        })

        for (let t of ['websocket', 'polling']) {
            tt(`${t}: 給了retries與ackTimeout者, 各次呼叫照常得到結果而恰執行一次`, async function() {
                let got = []
                let l = await lib({ funcs: { f: (v) => got.push(v) } })
                let wo = await client(l.url, { ioSettings: { reconnection: false, transports: [t], retries: 2, ackTimeout: 50 } }).pm
                assert.deepEqual(await Promise.all([wo.f('a'), wo.f('b')].map((p) => settle(p, 5000))), [{ state: 'resolved', v: 1 }, { state: 'resolved', v: 2 }])
                await wait(300) //已逾數次ackTimeout
                assert.deepEqual(got, ['a', 'b'])
            })
        }

    })


    describe('autoConnect', function() {

        tt('一律以true建立; 給了非true者於debug為true時提示恰一次, 未開debug者不提示; 不改寫呼叫端之物件', async function() {
            for (let [autoConnect, warned] of [[false, true], [0, true], ['', true], [NaN, true], ['true', true], [1, true], [{}, true], [true, false], [undefined, false], [null, false]]) {
                for (let debug of [undefined, true]) {
                    getOptReader.resetWarned()
                    let sink = mkSink()
                    let ioSettings = { autoConnect, reconnection: false }
                    let { sock, active, err } = await made(ioSettings, { debug, funLog: sink.fn })
                    assert.equal(err, null)
                    assert.deepEqual([sock.io.opts.autoConnect, active], [true, true], String(autoConnect))
                    assert.deepEqual(sink.msgs, warned && debug ? [AUTO] : [], String(autoConnect))
                    assert.deepEqual(ioSettings, { autoConnect, reconnection: false })
                }
            }
        })

        for (let t of ['websocket', 'polling']) {
            tt(`${t}: 給了false者照常連線、取得名單並可呼叫`, async function() {
                let l = await lib({ funcs: { f: (v) => v } })
                let { pm, c } = client(l.url, { ioSettings: { reconnection: false, transports: [t], autoConnect: false } })
                let s = await settle(pm, 5000)
                assert.equal(s.state, 'resolved')
                assert.deepEqual([await s.v.f('a'), c.open], ['a', 1])
            })
        }

        tt('給了false而連不上者照常通知並落定', async function() {
            let { pm, c } = client('http://127.0.0.1:1', { ioSettings: { reconnection: false, autoConnect: false } })
            assert.equal((await settle(pm, 5000)).e?.code, 'W_COMOR_DISCONNECTED')
            assert.equal(c.errors.length, 1)
        })

        for (let forceNew of [false, undefined]) {
            tt(`應用端先以autoConnect為false連往同主機之其他命名空間者, 照常連線, 不使該命名空間連線: forceNew為${forceNew}`, async function() {
                let l = await lib({ funcs: { f: (v) => v } })
                let other = SocketIOClient(`${l.url}/other`, { autoConnect: false })
                defer(() => other.disconnect())
                let { pm, c } = client(l.url, { ioSettings: { forceNew } })
                let s = await settle(pm, 5000)
                assert.equal(s.state, 'resolved')
                assert.deepEqual([await s.v.f('a'), c.open, other.active], ['a', 1, false])
            })
        }

    })


    describe('forceNew', function() {

        //列: [案名, ioSettings, 與應用端自己之連線共用與否]
        for (let [name, given, shared] of [
            ['未給', {}, false],
            ['undefined', { forceNew: undefined }, false],
            ['null', { forceNew: null }, false],
            ['true', { forceNew: true }, false],
            ['false', { forceNew: false }, true],
        ]) {
            tt(`${name}: ${shared ? '與同主機之應用端連線共用一條' : '自己一條連線, 應用端中斷其連線者不受影響'}; 不改寫呼叫端之物件`, async function() {
                let ioSettings = { reconnection: false, transports: ['websocket'], ...given }
                let keep = { ...ioSettings }

                //只看連線物件之歸屬, 不發起連線: 兩個使用者端恆為各自一條, 與forceNew無關; 主機名稱各案相異, 因socket.io-client於行程內依主機記住連線物件
                await noNet(async function(spy) {
                    let host = `http://force-new-${name}.invalid`
                    let other = SocketIOClient(`${host}/other`, { reconnection: false })
                    client(host, { ioSettings })
                    client(host, { ioSettings })
                    let conns = Array.from(spy.sockets, (sock) => sock.io)
                    assert.equal(new Set(conns).size, 2)
                    assert.deepEqual(conns.map((io) => io === other.io), [shared, false])
                })

                let l = await lib({ funcs: { f: (v) => v } })
                let other = SocketIOClient(`${l.url}/other`, { reconnection: false, transports: ['websocket'] })
                defer(() => other.disconnect())
                let { pm, c } = client(l.url, { ioSettings })
                let wo = (await settle(pm, 5000)).v
                assert.equal(await wo.f('a'), 'a')
                other.io.engine.close()
                await wait(100)
                assert.equal(c.close, shared ? 1 : 0)
                assert.equal((await settle(wo.f('b'), 5000)).state, shared ? 'rejected' : 'resolved')
                assert.deepEqual(ioSettings, keep)
            })
        }

    })

})
