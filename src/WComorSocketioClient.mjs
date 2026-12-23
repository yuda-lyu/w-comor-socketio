import SocketIOClient from 'socket.io-client'
import get from 'lodash-es/get.js'
import set from 'lodash-es/set.js'
import genPm from 'wsemi/src/genPm.mjs'
import genID from 'wsemi/src/genID.mjs'
import Evem from 'wsemi/src/evem.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import j2o from 'wsemi/src/j2o.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import isarr from 'wsemi/src/isarr.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isundefined from 'wsemi/src/isundefined.mjs'


//isEncodable, 須為格式良好之非空字串(不含孤立之代理碼元): 以encodeURIComponent是否拋URIError判定, 各執行環境皆可用; 判定式同w-comor-websocket
function isEncodable(v) {
    if (!isestr(v)) {
        return false
    }
    try {
        encodeURIComponent(v)
        return true
    }
    catch (err) {
        return false
    }
}


/**
 * 建立SocketIO使用者(Node.js與Browser)端物件
 *
 * 給定opt於建立時讀取一次且不寫回(opt為一般物件，除token外各鍵無效者取預設)。opt.token為識別使用者之安全相關鍵，未給(undefined、null)取預設'*'，給了而無效(非字串、空字串、含孤立代理碼元、讀取拋錯)時，建構所回傳之Promise以Error('invalid opt.token: must be a non-empty well-formed string')reject(訊息為固定詞彙不含傳入之值，不另加code)，此時不讀其餘之鍵、不建立任何連線、不起計時器；opt給了而非一般物件(陣列、函數、數字、字串、類別實例、Map等)或無法讀取者同樣以Error('invalid opt: must be a readable object')reject。呼叫伺服器端函數之Promise於下列情形reject，錯誤物件之code供程式判斷:
 * 'W_COMOR_INVALID_INPUT': 輸入無法序列化(如BigInt、循環參照)，或socket.io送出時拋錯，不送出；
 * 'W_COMOR_DISCONNECTED': 已送出而等待回覆時連線中斷；或連線已永久終止(重連已放棄即ioSettings.reconnectionAttempts用盡、ioSettings.reconnection為false之中斷、伺服器端主動中斷連線)，此時尚未送出之呼叫與其後發出之呼叫亦同；
 * 'W_COMOR_REMOTE_ERROR': 伺服器端函數reject或拋錯，錯誤訊息為伺服器端回傳之err，伺服器端之錯誤名稱與code分別為remoteName與remoteCode。
 * 連線中斷而仍會自動重連期間才發出之呼叫，由socket.io緩衝至重連後送出。
 *
 * @param {Object} opt 輸入設定參數物件
 * @param {String} [opt.url='http://localhost:8080'] 輸入SocketIO伺服器網址，預設為'http://localhost:8080'
 * @param {String} [opt.token='*'] 輸入使用者認證用token，須為格式良好之非空字串(含中文、空白、表情符號)，未給(undefined、null)取預設'*'，給了而無效則建構所回傳之Promise reject
 * @param {Object} [opt.ioSettings={}] 輸入SocketIO初始化設定物件，須為一般物件，預設為{}。若伺服器有反向代理，得設定{ path: '反向代理子路徑' }，例如'/HLW/SSO/'
 * @param {Function} opt.open 輸入監聽open函數
 * @param {Function} opt.close 輸入監聽close函數
 * @param {Function} opt.error 輸入監聽error函數，於連線失敗(伺服器不存在、伺服器端拒絕連線，含自動重連時每次嘗試之失敗，傳入socket.io-client之connect_error錯誤)與取得伺服器端函數名稱失敗時呼叫
 * @param {Function} opt.reconn 輸入監聽reconn函數，於斷線後重新連線成功時呼叫
 * @param {Boolean} [opt.debug=false] 輸入是否於opt出現非預期輸入時輸出警告，須恰為true才生效，預設false
 * @param {Function} [opt.funLog] 輸入警告輸出函數，格式為(msg, { fn, reason, key })=>{}，未給則用console.warn
 * @returns {Promise} 回傳Promise，resolve為映射伺服器端可用函數之物件，各函數輸入皆為單一物件，各函數回傳皆為Promise，用resolve與reject處理回傳結果；opt.token或opt無效時以Error reject(見上)
 * @example
 *
 * import WComorSocketioClient from 'w-comor-socketio/dist/w-comor-socketio-client.umd.js'
 *
 * //opt
 * let opt = {
 *     url: 'http://localhost:8080',
 *     token: '*',
 *     open: function() {
 *         console.log('client nodejs: open')
 *     },
 *     close: function() {
 *         console.log('client nodejs: close')
 *     },
 *     error: function(err) {
 *         console.log('client nodejs: error:', err)
 *     },
 *     reconn: function() {
 *         console.log('client nodejs: reconn')
 *     },
 * }
 *
 * //WComorSocketioClient
 * new WComorSocketioClient(opt)
 *     .then(function(wo) {
 *         console.log('client: funcs: ', wo)
 *
 *         function core(ps) {
 *             wo.group.plus(ps)
 *                 .then(function(r) {
 *                     console.log('client: plus(' + JSON.stringify(ps) + ')=' + r)
 *                 })
 *                 .catch(function(err) {
 *                     console.log('client: plus: catch: ', err)
 *                 })
 *             wo.group.div(ps)
 *                 .then(function(r) {
 *                     console.log('client: div(' + JSON.stringify(ps) + ')=' + r)
 *                 })
 *                 .catch(function(err) {
 *                     console.log('client: div: catch: ', err)
 *                 })
 *             wo.add(ps)
 *                 .then(function(r) {
 *                     console.log(`client: add(${JSON.stringify(ps)})=${r}`)
 *                 })
 *                 .catch(function(err) {
 *                     console.log('client: add: catch: ', err)
 *                 })
 *             wo.minu(ps)
 *                 .then(function(r) {
 *                     console.log(`client: minu(${JSON.stringify(ps)})=${r}`)
 *                 })
 *                 .catch(function(err) {
 *                     console.log('client: minu: catch: ', err)
 *                 })
 *         }
 *
 *         let i = 100
 *         setInterval(function() {
 *             i += 1
 *             core({
 *                 p1: i,
 *                 p2: 10,
 *             })
 *         }, 1000)
 *
 *     })
 *     .catch(function(err) {
 *         console.log('client: catch', err)
 *     })
 *
 */
function WComorSocketioClient(opt) {
    let pm = genPm()
    let ioc = null //socket.io
    let wo = {} //回傳操作物件
    let pendings = new Map() //已發出而等待回覆之呼叫, key為呼叫_id, value為{ sent, reject }, sent為是否已送出(連線中斷期間發出者由socket.io緩衝, 重連後才送出)
    let dead = false //連線是否已永久終止(重連已放棄、不會自動重連之中斷), 其後發出之呼叫立即失敗


    //ev
    let ev = new Evem()


    //genErr, 產生可辨識之錯誤, code供程式判斷
    function genErr(code, message) {
        let err = new Error(message)
        err.code = code
        return err
    }


    //failPendings, 使等待回覆之呼叫失敗, onlySent為true時只處理已送出者(連線中斷時尚未送出者待重連後送出)
    function failPendings(onlySent, code, message) {
        pendings.forEach(function(p, _id) {
            if (!onlySent || p.sent) {
                pendings.delete(_id)
                ev.removeAllListeners(_id)
                p.reject(genErr(code, message))
            }
        })
    }


    //giveUp, 連線已永久終止時使全部等待之呼叫失敗, 並使其後發出之呼叫立即失敗(socket.io對不再連線之socket仍會緩衝呼叫而永不送出)
    function giveUp(message) {
        dead = true
        failPendings(false, 'W_COMOR_DISCONNECTED', message)
    }


    function core() {


        //rd, opt於建立時讀取一次, 不寫回呼叫端之opt
        let rd = getOptReader('w-comor-socketio WComorSocketioClient', opt)


        //token, 識別使用者之安全相關鍵以rd.strict先讀: 未給(undefined、null)取預設'*', 給了而無效(含opt本身非一般物件)則以其所拋之錯誤reject建構所回傳之Promise, 並於此結束(不讀其餘之鍵、不建立連線、不起計時器)
        let token = '*'
        try {
            token = rd.strict('token', '*', isEncodable, 'a non-empty well-formed string')
        }
        catch (err) {
            pm.reject(err)
            return null
        }


        //其餘之鍵無效者取預設
        let url = rd('url', 'http://localhost:8080', isestr, 'a non-empty string', 'http://localhost:8080')
        let ioSettings = rd('ioSettings', {}, isPlainObj, 'a plain object', '{}') //若伺服器有反向代理, 得設定{ path: '反向代理子路徑' }, 例如'/HLW/SSO/'
        let fOpen = rd('open', null, isfun, 'a function', 'none')
        let fClose = rd('close', null, isfun, 'a function', 'none')
        let fError = rd('error', null, isfun, 'a function', 'none')
        let fReconn = rd('reconn', null, isfun, 'a function', 'none')


        //socket.io-client, 傳入ioSettings之複本, socket.io會改寫所傳入之設定物件
        try {
            ioc = new SocketIOClient(url, Object.assign({}, ioSettings))
        }
        catch (err) {
            console.log('create SocketIOClient error', err)
            return null
        }


        //execFunction
        function execFunction(func, input = null) {
            let pmm = genPm()

            //check, 連線已永久終止, 立即失敗
            if (dead) {
                pmm.reject(genErr('W_COMOR_DISCONNECTED', `client is disconnected, can not call: ${func}`))
                return pmm
            }

            //_id
            let _id = genID()

            //msg
            let msg = {
                token,
                _id,
                func,
                input,
            }

            //payload, input無法序列化(如BigInt、循環參照)時不送出並以INVALID_INPUT拒絕
            let payload = ''
            try {
                payload = JSON.stringify(msg)
            }
            catch (err) {
                pmm.reject(genErr('W_COMOR_INVALID_INPUT', `can not send: ${func}, ${get(err, 'message', '')}`))
                return pmm
            }

            //pendings, 連線中斷或重連放棄時使其失敗
            pendings.set(_id, { sent: ioc.connected, reject: pmm.reject })

            //等待結果回傳
            ev.on(_id, function (r) {

                //delete
                pendings.delete(_id)

                //removeAllListeners
                ev.removeAllListeners(_id)

                //reject, 伺服器端函數拒絕或拋錯時以該錯誤reject
                if (r.reject) {
                    let err = genErr('W_COMOR_REMOTE_ERROR', String(get(r, 'output.err', '')))
                    if (get(r, 'output.name') !== undefined) {
                        err.remoteName = r.output.name
                    }
                    if (get(r, 'output.code') !== undefined) {
                        err.remoteCode = r.output.code
                    }
                    pmm.reject(err)
                    return
                }

                //resolve
                pmm.resolve(r.output)

            })

            //send, 不帶回呼(send之回呼會被socket.io當成ack登記而洩漏), 送出時拋錯則結束此次呼叫
            try {
                ioc.send(payload)
            }
            catch (err) {
                pendings.delete(_id)
                ev.removeAllListeners(_id)
                pmm.reject(genErr('W_COMOR_INVALID_INPUT', `can not send: ${func}, ${get(err, 'message', '')}`))
            }

            return pmm
        }


        //connect
        function onConnect() {

            //連線中斷期間發出而被緩衝者, 於連線後已由socket.io送出
            pendings.forEach(function(p) {
                p.sent = true
            })

            if (isfun(fOpen)) {
                fOpen()
            }

            //getFuncs, 失敗時(如伺服器端驗證失敗)通知error, 不成為未處理之rejection
            execFunction('getFuncs', null)
                .catch(function(err) {

                    //連線中斷已由close事件通知, 不重複回報
                    if (get(err, 'code') === 'W_COMOR_DISCONNECTED') {
                        return
                    }

                    if (isfun(fError)) {
                        fError(err)
                    }
                })

        }
        ioc.on('connect', onConnect)


        //fMessage
        function fMessage(message) {

            //data
            let data = j2o(message)

            //get sys funcs
            if (get(data, 'output.sys') === 'sys' && isarr(get(data, 'output.funcs'))) {

                //funcs
                let funcs = data['output']['funcs']

                //clear wo
                wo = {}

                //bind funcs
                for (let i = 0; i < funcs.length; i++) {

                    //func
                    let func = funcs[i]

                    //check, 函數名稱須為字串
                    if (!isestr(func)) {
                        continue
                    }

                    //add func
                    let f = function(input) {
                        return execFunction(func, input)
                    }
                    set(wo, func, f)

                }

                //resolve
                pm.resolve(wo)

            }

            //get result, output可能為0, false, ''或null, 須以是否為undefined判斷
            let _id = get(data, '_id')
            let output = get(data, 'output')
            if (_id && !isundefined(output)) {

                //reject, 伺服器端函數拒絕或拋錯
                let reject = get(data, 'reject') === true

                //emit
                ev.emit(_id, { output, reject })

            }

        }
        ioc.on('message', fMessage)


        //onDisconnect, 連線中斷後已送出之呼叫不會再有回覆, 使其失敗
        function onDisconnect() {
            failPendings(true, 'W_COMOR_DISCONNECTED', 'connection is closed before getting the reply')

            //永久終止, 伺服器端主動中斷連線(socket.io-client不再自動重連, active為false)或ioSettings.reconnection為false, 緩衝之呼叫不會再被送出
            if (ioc.active === false || ioSettings.reconnection === false) {
                giveUp('connection is closed and will not reconnect')
            }

            if (isfun(fClose)) {
                fClose()
            }
        }
        ioc.on('disconnect', onDisconnect)


        //fReconnect, socket.io-client v3起reconnect為Manager事件, Socket不會觸發
        function onReconnect() {
            if (isfun(fReconn)) {
                fReconn()
            }
        }
        ioc.io.on('reconnect', onReconnect)


        //onReconnectFailed, 重連已放棄(ioSettings.reconnectionAttempts用盡), 尚未送出而被緩衝之呼叫不會再被送出, 使其失敗
        function onReconnectFailed() {
            giveUp('reconnection failed before getting the reply')
        }
        ioc.io.on('reconnect_failed', onReconnectFailed)


        //onConnectError, 連線失敗(伺服器不存在、被拒絕、含每次自動重連之失敗)時socket.io-client觸發Socket之connect_error(Socket不會觸發error, 故不接error), 通知error
        function onConnectError(err) {
            if (isfun(fError)) {
                fError(err)
            }
        }
        ioc.on('connect_error', onConnectError)


    }


    //core
    core()


    return pm
}


export default WComorSocketioClient
