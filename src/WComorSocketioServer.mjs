import Hapi from '@hapi/hapi'
import Inert from '@hapi/inert' //提供靜態檔案
import { Server } from 'socket.io'
import keys from 'lodash-es/keys.js'
import get from 'lodash-es/get.js'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import getDiagBriefErr from 'wsemi/src/getDiagBriefErr.mjs'
import cvErr from 'wsemi/src/cvErr.mjs'
import j2o from 'wsemi/src/j2o.mjs'
import isobj from 'wsemi/src/isobj.mjs'
import isarr from 'wsemi/src/isarr.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isundefined from 'wsemi/src/isundefined.mjs'


let SocketIO = Server


/**
 * 建立socket.io伺服器
 *
 * 給定opt於建立時讀取一次，未給(undefined與null)視為{}而各鍵取預設，給了而非一般物件(陣列、函數、數字、字串、類別實例、Map等)或無法讀取者拋錯invalid opt: must be a readable object；各鍵之處置: port與serverHapi、authenticate、filterFuncs給了而無效者拋錯(不取預設，避免靜默放行或改綁他埠)，其餘各鍵無效者取預設
 *
 * 使用者端傳來之訊息須為JSON物件，非物件者(如null、數字、字串、陣列)與無法解析者不處理；函數名稱須為字串且同時為opt.funcs之函數與該token可用者；函數(與opt.filterFuncs)reject或拋錯時，以wsemi cvErr之結果{ err, name?, code? }與reject旗標回覆，使用者端之該次呼叫以該錯誤reject: 連線字串等憑證先遮蔽，err恆為非空字串(得不到文字時為'unknown error')，name與有效之code(有限數字或非空字串)只在錯誤物件時才有鍵，函數為'[Function]'(不輸出原始碼)，不含stack；回覆之reject旗標只由本服務設定，不沿用請求所帶者
 *
 * 函數之回傳值無法傳輸時(函數、Symbol、toJSON回傳undefined者，以及含BigInt、循環參照、toJSON拋錯者)，以{ err: 'can not serialize output' }與reject旗標回覆；函數回傳undefined時回覆之output為null
 *
 * 伺服器端回覆之驗證失敗、找不到函數與輸出無法序列化之錯誤訊息為固定詞彙('can not authenticate token'、'can not find function'、'can not serialize output')，不含使用者端傳入之token與函數名稱，亦不含原生錯誤訊息
 *
 * 執行期失敗之回報：伺服器啟動失敗(埠被占用等，含opt.serverHapi之start拒絕)，以及opt.onClientChange拋錯或回傳之Promise被拒絕時，皆不拋出(不成為unhandled rejection、不使行程結束，亦不影響連線與請求)，改交opt.funLog(msg, { fn, reason })回報，未給函數則用console.warn；reason為'start'(啟動失敗)或'onClientChange'；msg為固定詞彙加錯誤之安全摘要，如'[w-comor-socketio WComorSocketioServer] server start failed (Error EADDRINUSE)'，只含錯誤類別與代碼，不含錯誤訊息、stack與請求內容；啟動失敗後該伺服器不會服務，須由使用端依回報處理。建構時之同步錯誤(opt無效)仍以拋錯回應
 *
 * @param {Object} [opt={}] 輸入設定參數物件，未給(undefined與null)視為{}
 * @param {Object} [opt.serverHapi={}] 輸入hapi伺服器物件，須有start函數與listener屬性，給了而無效者拋錯。給予時本服務將socket.io掛於其listener，並於該伺服器尚未啟動時代為呼叫server.start()(已啟動者不受影響)，故呼叫端若自行啟動，須先於建立本服務完成start，否則其start會因伺服器已在啟動而失敗；此時port無效，亦不加入route。使用外部hapi伺服器時，需開啟跨域功能，或是使用nginx反向代理轉入api請求
 * @param {Integer} [opt.port=8080] 輸入hapi與socket.io伺服器所在port，為hapi與socket.io共用，須為1~65535之整數(字串型整數亦可)，未給取8080，給了而無效者(如0、70000、Infinity、'0x10'、1.5)拋錯而不取預設
 * @param {String} [opt.pathPolling=undefined] 輸入socket.io伺服器無法使用WebSocket連線自動降級成為輪詢(polling)所在子目錄字串，預設undefined，代表使用'/socket.io'
 * @param {Function} [opt.authenticate] 輸入使用者身份認證函數，供伺服器端驗證之用，函數會傳入使用者端連線之token參數，回傳為Promise，resolve(true)為驗證通過，resolve(false)為驗證不通過，reject或拋錯視為驗證不通過；未給(undefined與null)則不驗證(全部通過)，給了而非函數者於建構時拋錯invalid opt.authenticate: must be a function(訊息固定、不含傳入之值，不改為不驗證)
 * @param {Function} [opt.filterFuncs] 輸入依token過濾可用函數名稱之函數，傳入(token, funcs)，funcs為全部函數名稱之複本，回傳為Promise，resolve為該token可用之函數名稱陣列；每次呼叫皆依該呼叫之token計算，過濾結果只對該token有效，且呼叫函數時亦以該結果驗證；reject、拋錯或回傳非陣列時，該次呼叫以錯誤回覆；未給(undefined與null)則全部函數皆可用，給了而非函數者於建構時拋錯invalid opt.filterFuncs: must be a function(訊息固定、不含傳入之值，不改為全部可用)
 * @param {Object} [opt.funcs={}] 輸入伺服器端供使用者端呼叫之函數物件，各key為函數名稱，對應value為函數本體(非函數者略過)。各函數之輸入需為單一物件，而各函數回傳皆為Promise，可通過resolve與reject回傳結果，預設{}
 * @param {Function} [opt.onClientChange] 輸入使用者端連線數變更時之回呼函數，傳入(clients, opt)，其拋錯或回傳被拒絕之Promise時不影響連線與請求，改交funLog回報(reason為'onClientChange')
 * @param {Boolean} [opt.debug=false] 輸入是否於opt出現非預期輸入時輸出警告，須恰為true才生效，預設false
 * @param {Function} [opt.funLog] 輸入警告與執行期失敗之輸出函數，格式為(msg, { fn, reason, key })=>{}(執行期失敗之回報無key，見上)，其拋錯與回傳之rejection皆忽略，未給則用console.warn。opt無效之警告須opt.debug為true才輸出，執行期失敗之回報不受opt.debug影響
 * @example
 *
 * import WComorSocketioServer from 'w-comor-socketio/dist/w-comor-socketio-server.umd.js'
 *
 * function random(min, max) {
 *     return Math.floor(Math.random() * max) + min
 * }
 *
 * let opt = {
 *     port: 8080,
 *     authenticate: function(token) {
 *         //使用token驗證使用者身份
 *         return new Promise(function(resolve, reject) {
 *             setTimeout(function() {
 *                 resolve(true)
 *             }, 1000)
 *         })
 *     },
 *     filterFuncs: function(token, funcs) {
 *         //使用token驗證使用者身份與過濾可用funcs
 *         return new Promise(function(resolve, reject) {
 *             funcs = funcs.filter(function(v) {
 *                 return v.indexOf('Hide') < 0
 *             })
 *             resolve(funcs)
 *         })
 *     },
 *     onClientChange: function(clients, opt) {
 *         console.log(`Server[port:${opt.port}] now clients: ${clients.length}`)
 *     },
 *     funcs: {
 *         'group.plus': function({ p1, p2 }) {
 *             return new Promise(function(resolve, reject) {
 *                 setTimeout(function() {
 *                     resolve(p1 * p2)
 *                 }, random(100, 3000))
 *             })
 *         },
 *         'group.div': function({ p1, p2 }) {
 *             return new Promise(function(resolve, reject) {
 *                 setTimeout(function() {
 *                     resolve(p1 / p2)
 *                 }, random(100, 3000))
 *             })
 *         },
 *         'add': function({ p1, p2 }) {
 *             return new Promise(function(resolve, reject) {
 *                 setTimeout(function() {
 *                     resolve(p1 + p2)
 *                 }, random(100, 3000))
 *             })
 *         },
 *         'addHide': function({ p1, p2 }) {
 *             return new Promise(function(resolve, reject) {
 *                 setTimeout(function() {
 *                     resolve(p1 + p2)
 *                 }, random(100, 3000))
 *             })
 *         },
 *         'minu': function({ p1, p2 }) {
 *             return new Promise(function(resolve, reject) {
 *                 setTimeout(function() {
 *                     resolve(p1 - p2)
 *                 }, random(100, 3000))
 *             })
 *         },
 *     },
 * }
 *
 * new WComorSocketioServer(opt)
 *
 */
function WComorSocketioServer(opt) {


    //tag, 警告與回報訊息之前綴
    let tag = 'w-comor-socketio WComorSocketioServer'


    //rd, opt於建立時讀取一次
    let rd = getOptReader(tag, opt)
    if (rd.opt === 'invalid' || rd.opt === 'unreadable') {
        throw new Error('invalid opt: must be a readable object')
    }


    //isHapiServer, 只檢查本服務會用到者: start函數與listener
    function isHapiServer(v) {
        return isobj(v) && isfun(v.start) && !isundefined(v.listener)
    }


    //serverHapi, 給了而無效者拋錯, 不改為自建伺服器而綁到他埠
    let serverHapi = null
    if (rd.read('serverHapi')) {
        serverHapi = rd.strict('serverHapi', null, isHapiServer, 'a hapi server')
    }


    //pathPolling
    let pathPolling = rd('pathPolling', null, isestr, 'a non-empty string', 'undefined')


    //authenticate與filterFuncs, 與存取控制相關, 給了而無效者拋錯, 不靜默放行
    let fnAuth = rd.strict('authenticate', null, isfun, 'a function')
    let fnFilter = rd.strict('filterFuncs', null, isfun, 'a function')


    //onClientChange
    let fnClientChange = rd('onClientChange', null, isfun, 'a function', 'none')


    //fnLog, 回報執行期失敗之出口: opt.funLog為函數則交之, 否則console.warn(與opt.debug之警告同一出口, 但不以debug為條件)
    let fnLog = rd.read('funLog')


    //funcs, 全部可用函數名稱, 僅於此處賦值, 之後不再改動(各token可用之函數另由getAllowedFuncs依token取得)
    let optFuncs = rd('funcs', null, isobj, 'an object', 'none')
    let funcs = []
    if (optFuncs !== null) {
        funcs = keys(optFuncs).filter(function(k) {
            return isfun(optFuncs[k])
        })
    }


    //getAllowedFuncs, 依token取得該token可用之函數名稱, 過濾結果只對該token有效, 傳入filterFuncs者為複本故其就地修改不影響共用之funcs
    async function getAllowedFuncs(token) {
        if (isfun(fnFilter)) {
            let r = await fnFilter(token, funcs.slice())
            if (!isarr(r)) {
                throw new Error('invalid filterFuncs result: must be an array')
            }
            return r.filter(function(v) {
                return funcs.includes(v)
            })
        }
        return funcs
    }


    //isOmitted, 輸出經JSON序列化後整個消失(函數、Symbol、toJSON回傳undefined者): 回覆將缺output鍵而使用者端無從結束該次呼叫, 故改以序列化失敗回覆; 無法判定(讀取或toJSON拋錯)者回false, 交send之序列化失敗處理
    function isOmitted(v) {
        try {
            let t = typeof v
            if (t === 'function' || t === 'symbol') {
                return true
            }
            if (v !== null && t === 'object' && isfun(v.toJSON)) {
                return JSON.stringify(v) === undefined
            }
        }
        catch (err) {
            //交send處理
        }
        return false
    }


    //report, 回報執行期失敗(伺服器啟動失敗、onClientChange失敗): 訊息只含固定詞彙與錯誤之安全摘要(類別與代碼, 不含錯誤訊息與stack), 交給opt.funLog(函數), 否則console.warn; 本函數永不拋錯, funLog之拋錯與回傳之rejection皆忽略
    function report(reason, what, err) {
        try {
            let msg = `[${tag}] ${what} failed ${getDiagBriefErr(err, { format: 'text' })}`
            if (isfun(fnLog)) {
                Promise.resolve(fnLog(msg, { fn: tag, reason })).catch(function() {})
            }
            else {
                console.warn(msg)
            }
        }
        catch (e) {
            //回報本身不得拋錯
        }
    }


    //authenticate, reject或拋錯視為驗證失敗, 不使請求永懸
    async function authenticate(token) {
        if (!isfun(fnAuth)) {
            return true
        }
        try {
            return await fnAuth(token)
        }
        catch (err) {
            return false
        }
    }


    //server
    let server
    if (serverHapi !== null) {

        //use serverHapi
        server = serverHapi

    }
    else {

        //port, 給了而無效者拋錯, 不取預設
        let port = rd.strictInt('port', 8080, { use: 'port' }, 'an integer from 1 to 65535')

        //create server
        server = Hapi.server({
            port,
            //host: 'localhost',
            routes: {
                cors: true
            },
        })

    }


    //io
    let io = null
    let ioOpt = {}
    if (isestr(pathPolling)) {
        ioOpt = { path: pathPolling }
    }
    try {
        io = new SocketIO(server.listener, ioOpt)
    }
    catch (err) {
        console.log(`create SocketIO catch:`, err)
        return null
    }


    //connect
    let clients = []


    //changeClients, 通知opt.onClientChange: 其為使用端函數, 拋錯或回傳之rejection不得影響連線與請求(也不得成為未處理rejection, 亦不得使其後之訊息監聽未註冊), 失敗交report回報
    function changeClients() {
        if (isfun(fnClientChange)) {
            try {
                Promise.resolve(fnClientChange(clients, opt)).catch(function(err) {
                    report('onClientChange', 'onClientChange', err)
                })
            }
            catch (err) {
                report('onClientChange', 'onClientChange', err)
            }
        }
    }


    io.on('connect', function(client) {
        //console.log('connect', client.id)


        //push
        clients.push(client.id)
        changeClients()


        //send, 輸出無法序列化(如BigInt、循環參照)時改回傳拒絕, 避免使用者端永遠等不到回覆; 本函數永不拋錯
        function send(data) {

            //payload
            let payload = ''
            try {
                payload = JSON.stringify(data)
            }
            catch (err) {
                try {
                    payload = JSON.stringify({
                        _id: data['_id'],
                        output: { err: 'can not serialize output' },
                        reject: true,
                    })
                }
                catch (e) {

                    //請求之_id本身無法再序列化(如極深之巢狀結構, JSON.parse可解析而JSON.stringify拋RangeError), 回覆不帶_id, 不使send拋錯而使行程結束
                    payload = JSON.stringify({
                        output: { err: 'can not serialize output' },
                        reject: true,
                    })
                }
            }

            //send
            try {
                client.send(payload)
            }
            catch (err) {
                console.log(`Server: send output catch:`, err)
            }

        }


        //execFunction
        async function execFunction(data) {
            //console.log('execFunction', client.id, data)

            //token
            let token = get(data, 'token', '')

            //func
            let func = get(data, 'func', '')

            //input
            let input = get(data, 'input')

            //delete reject, 回覆之reject旗標只由本服務設定, 不沿用請求所帶者
            delete data['reject']

            //vd
            let vd = await authenticate(token)

            //check
            if (vd) {

                //try, 取得可用函數與執行函數時之拒絕或拋錯, 以reject旗標回覆, 使用者端之呼叫以該錯誤reject, 不使其永遠等不到回覆
                try {

                    //allowed, 該token可用之函數, 不影響其他token
                    let allowed = await getAllowedFuncs(token)

                    //getFuncs
                    if (func === 'getFuncs') {

                        //add output
                        data['output'] = { sys: 'sys', funcs: allowed }

                    }
                    //call, 須同時為opt.funcs之函數名稱且為該token可用者
                    else if (isestr(func) && funcs.includes(func) && allowed.includes(func) && isfun(optFuncs[func])) {

                        //call func in opt.funcs
                        let output = await optFuncs[func](input)

                        //add output, 序列化後整個消失者改以序列化失敗回覆; undefined無法經JSON傳輸, 轉為null使回覆必含output鍵
                        if (isOmitted(output)) {
                            data['output'] = { err: 'can not serialize output' }
                            data['reject'] = true
                        }
                        else {
                            data['output'] = (output === undefined) ? null : output
                        }

                    }
                    else {

                        //add output
                        data['output'] = { err: 'can not find function' }

                    }

                }
                catch (err) {

                    //add output, cvErr: 憑證遮蔽、函數不輸出原始碼、err恆為非空字串且永不拋錯
                    data['output'] = cvErr(err)
                    data['reject'] = true

                }

            }
            else {

                //add output
                data['output'] = { err: 'can not authenticate token' }

            }

            //delete input, 因input可能很大故回傳數據不包含原input
            delete data['input']

            //send
            send(data)

        }


        //message
        client.on('message', function(msg) {
            //console.log('message', client.id, msg)

            //data
            let data = j2o(msg)

            //check, 請求須為物件, 非物件者不處理
            if (!isobj(data)) {
                return
            }

            //execFunction, 其內已逐段攔截, 此處為最後一道: 任何未料之拋錯只回報, 不成為未處理rejection而使行程結束
            execFunction(data)
                .catch(function(err) {
                    report('execFunction', 'execFunction', err)
                })

        })


        //disconnect, close
        client.on('disconnect', function(msg) {
            //console.log('disconnect', client.id, msg)

            //刪除client
            clients = clients.filter(function(id) {
                return id !== client.id
            })
            changeClients()

        })


    })


    async function createServer() {

        if (serverHapi === null) {

            //register inert
            await server.register(Inert)

            //api
            let api = [
                // {
                //     method: 'GET',
                //     path: '/{file*}',
                //     handler: {
                //         directory: {
                //             path: './'
                //         },
                //     },
                // },
                //預設僅提供測試之3檔案
                {
                    method: 'GET',
                    path: '/web.html',
                    handler: {
                        file: {
                            path: './web.html'
                        },
                    },
                },
                {
                    method: 'GET',
                    path: '/dist/w-comor-socketio-client.umd.js',
                    handler: {
                        file: {
                            path: './dist/w-comor-socketio-client.umd.js'
                        },
                    },
                },
                {
                    method: 'GET',
                    path: '/dist/w-comor-socketio-client.umd.js.map',
                    handler: {
                        file: {
                            path: './dist/w-comor-socketio-client.umd.js.map'
                        },
                    },
                },
            ]

            //route
            server.route(api)

        }

        //start
        await server.start()

        console.log(`Server running at: ${server.info.uri}`)

    }
    //createServer為非同步, 失敗(埠被占用、外部hapi伺服器之start拒絕等)交report回報, 不成為未處理rejection(Node預設會結束行程)
    createServer().catch(function(err) {
        report('start', 'server start', err)
    })


}


export default WComorSocketioServer
