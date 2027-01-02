import Hapi from '@hapi/hapi'
import { Server } from 'socket.io'
import get from 'lodash-es/get.js'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import isobj from 'wsemi/src/isobj.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import { SERVER_OPT_KEYS, MSG_TOO_MANY, readServerOpt, createServerKit, genClose } from 'w-comor-core/src/WComorCore.mjs'
import isUrlPath from './util/isUrlPath.mjs'


let SocketIO = Server


/**
 * 建立socket.io伺服器
 *
 * 給定opt於建立時讀取一次，未給(undefined與null)視為{}而各鍵取預設。各鍵之處置: port、host、serverHapi、pathPolling、authenticate、filterFuncs、getUserIdByToken給了而無效者拒絕(不取預設，避免靜默放行、改綁他埠、他址或他路徑)，funcs無法讀取者亦拒絕，其餘各鍵無效者取預設。opt無效與啟動失敗(埠被占用、host無法解析、外部hapi伺服器之start拒絕等)皆以回傳之Promise reject回應，不同步拋錯；啟動失敗者為原錯誤(保留其code)，並先卸下已掛上之服務。未接住者會成為未處理之rejection而使行程結束，故須await或.catch
 *
 * 身份驗證: opt.authenticate之結果(直接回傳或Promise之resolve值)恰為true才通過，其餘一律不通過(含1、'true'、{ err }、使用者物件等)，且須於opt.checkTimeoutMs內完成；連線時驗證一次，其後每則請求各驗證一次。連線時不通過者不建立連線: 使用者端得訊息為'can not authenticate token'之連線錯誤，所送之訊息皆不處理，亦不列入opt.onClientChange之連線；token取自交握之auth.token，沒有者為空字串。請求不通過者該次呼叫回覆'can not authenticate token'，連線不中斷。連線時之驗證須由使用者端於連線時帶token，故兩端須為同一版，且皆晚於1.0.113。要表達不通過請回傳false；拋錯、reject、逾時與非布林之結果代表檢查本身失敗，每次各回報一筆(見下)。同步函數執行中無法中斷，時限對其無效；逾時之非同步函數仍會跑完，其結果捨棄；尚未到期之檢查會使行程多存活至該時限。未給opt.authenticate者任何連得上者皆可使用，於開始監聽(或掛入外部hapi伺服器)前固定提示一次，不受opt.debug影響
 *
 * 只收文字訊息，收到二進位者中斷該連線。使用者端傳來之訊息須為JSON物件，非物件者(如null、數字、字串、陣列)與無法解析者不處理亦不回覆，其餘每則請求皆有回覆。回覆只含_id、output與reject，不含請求之token、func、input與其他鍵；函數正常完成者無reject，其餘情形reject一律為true，使用者端之該次呼叫以W_COMOR_REMOTE_ERROR失敗。每則請求依序: 驗證token、取得該token可用之函數名稱、判定函數名稱(須為非空字串且同時為opt.funcs之函數與該token可用者)、取得呼叫者(有opt.getUserIdByToken者)、執行。函數reject或拋錯之值以wsemi cvErr轉為{ err, name?, code? }: 連線字串等憑證先遮蔽，err恆為非空字串(得不到文字時為'unknown error')，name與有效之code(有限數字或非空字串)只在錯誤物件時才有鍵，函數為'[Function]'(不輸出原始碼)，不含stack；函數自己resolve含err之資料者仍為正常完成；函數回傳undefined時回覆不帶output，使用者端得undefined
 *
 * 伺服器端自身之失敗以固定訊息回覆且皆帶reject旗標: 'can not authenticate token'(驗證不通過)、'can not filter functions'(opt.filterFuncs拋錯、reject、逾時或結果非陣列)、'can not find function'(函數不存在或該token不可用)、'can not serialize output'(函數之結果無法傳輸: 函數、Symbol、toJSON回傳undefined者，以及含BigInt、循環參照、toJSON拋錯者；結果只序列化一次，送出者即所判定者)、'can not identify user'(opt.getUserIdByToken拋錯、reject、逾時或結果不是非空字串，函數不執行)、'too many elements in message'(元素數超過opt.maxNodes，見下)，不含使用者端傳入之token與函數名稱，亦不含原生錯誤訊息
 *
 * 大小上限: 使用者端送來之單則訊息至多opt.maxMessageBytes位元組，以實際傳輸之位元組計，JSON內之引號與反斜線因跳脫而各多算；超過者該則不解析、不驗證、不執行，他連線不受影響: WebSocket由伺服器中斷該連線；長輪詢由伺服器回413，本套件之使用者端隨之中斷並依設定重連。兩者於使用者端同連線已送出之呼叫皆以W_COMOR_DISCONNECTED失敗，自動重連後其後之呼叫正常。伺服器之回覆不受此限
 *
 * 元素數上限: 使用者端送來之單則訊息之元素數(字串以外之「{」「[」「,」之個數)至多opt.maxNodes；超過者該則不解析、不驗證、不執行，該次呼叫回覆'too many elements in message'，連線與其他呼叫不受影響，並回報一筆；看不出是哪一次呼叫者不回覆，同無法解析之訊息。深度不另設限，只由位元組數間接限制
 *
 * HTTP路由: 不加入任何路由，不提供任何檔案(含socket.io自帶之使用者端檔案)，自建之hapi伺服器對socket.io以外之路徑皆回404；要由同一個port提供網頁者，自建hapi伺服器加入路由後以opt.serverHapi給予。請求目標不含路徑之請求，自建與外部之hapi伺服器皆回400(請求目標為「http://主機」形式者視為路徑/，不在此列)
 *
 * 執行期失敗之回報: opt.authenticate、opt.filterFuncs與opt.getUserIdByToken之檢查本身失敗(見上)、元素數超過上限、opt.onClientChange拋錯或回傳之Promise被拒絕、請求之處理與回覆之送出失敗，皆不使行程結束(亦不影響其他連線與請求)，改交opt.funLog(msg, { fn, reason, errType, errCode }, err)回報，未給函數則用console.warn(msg, { fn, reason, errType, errCode })；msg為固定詞彙，如'[w-comor-socketio WComorSocketioServer] onClientChange failed'；reason為'authenticate'、'filterFuncs'、'getUserIdByToken'、'onClientChange'、'execFunction'或'send'；errType為錯誤類別，errCode只在代碼為wsemi允許者(系統錯誤代碼與逾時之'TIMEOUT'等)時才有此鍵；err為遮蔽憑證後之錯誤。前二個引數不含錯誤訊息、stack與請求內容，err則含錯誤訊息。檢查失敗之msg依情形為'authenticate failed'、'authenticate (timeout) failed'、'authenticate (result is not a boolean) failed'，filterFuncs與getUserIdByToken者同式(結果不符者為'filterFuncs (result is not an array) failed'、'getUserIdByToken (result is not a non-empty string) failed')，「(timeout)」只用於逾opt.checkTimeoutMs者；元素數超過上限者為'execFunction (too many elements in message) failed'。啟動失敗以回傳之Promise reject，不另回報
 *
 * @param {Object} [opt={}] 輸入設定參數物件，未給(undefined與null)視為{}而各鍵取預設，給了而非一般物件(陣列、函數、數字、字串、類別實例、Map等)或無法讀取者拒絕invalid opt: must be a readable object
 * @param {Object} [opt.serverHapi={}] 輸入hapi伺服器物件，須有start與ext函數，且其listener須有listen與listeners函數，給了而無效者(含讀取即拋錯者)拒絕invalid opt.serverHapi: must be a hapi server(假值視為未給)。給予時本服務於建構當下即將socket.io掛於其listener，並於該伺服器尚未啟動時代為呼叫server.start()(已啟動者不受影響)，故呼叫端若自行啟動，須先於建立本服務完成start，否則其start會因伺服器已在啟動而失敗；此時不使用port與host(仍檢查，無效即拒絕)，亦不加入route。使用外部hapi伺服器時，需開啟跨域功能，或是使用nginx反向代理轉入api請求
 * @param {Integer} [opt.port=8080] 輸入hapi與socket.io伺服器所在port，為hapi與socket.io共用，須為0~65535之整數(字串型整數亦可)，未給取8080，0為由系統配發(實際埠見回傳之port)，給了而無效者(如-1、70000、Infinity、'0x10'、1.5)拒絕而不取預設
 * @param {String} [opt.host] 輸入監聽位址(主機名稱或IP)，須為非空字串，未給(undefined與null)則監聽全部網路介面，只供本機使用者應給'127.0.0.1'，給了而無效者拒絕invalid opt.host: must be a non-empty string，不改為監聽全部介面
 * @param {String} [opt.pathPolling=undefined] 輸入socket.io所在之路徑字串，長輪詢與WebSocket皆於此路徑，須為以/起首而可直接用於網址之路徑(與以網址解析後之路徑逐字相同：不含?、#、\、空白、非ASCII字元與.、..之路徑段，要用其他文字者以百分比編碼書寫)，例如'/my-path/'，使用者端以opt.ioSettings.path給同一文字，未給(undefined、null)與空字串取預設'/socket.io'，其餘以invalid opt.pathPolling: must be a percent-encoded URL path starting with /拒絕
 * @param {Function} [opt.authenticate] 輸入使用者身份認證函數，供伺服器端驗證之用，於連線時與每則請求各執行一次，函數會傳入使用者端連線之token參數，回傳布林值或Promise，結果恰為true才通過，其餘一律不通過，判定與時限見上。未給(undefined與null)則不驗證(全部通過)並於啟動時提示一次，給了而非函數者拒絕invalid opt.authenticate: must be a function(訊息固定、不含傳入之值，不改為不驗證)
 * @param {Function} [opt.filterFuncs] 輸入依token過濾可用函數名稱之函數，傳入(token, funcs)，funcs為全部函數名稱之複本，回傳陣列或Promise，結果為該token可用之函數名稱陣列，宜逐一列出允許者，使日後新增之函數維持不開放；每次呼叫皆依該呼叫之token計算，過濾結果只對該token有效，且呼叫函數時亦以該結果驗證；拋錯、reject、逾opt.checkTimeoutMs或結果非陣列時，該次呼叫以固定訊息'can not filter functions'失敗，函數不執行；未給(undefined與null)則全部函數皆可用，給了而非函數者拒絕invalid opt.filterFuncs: must be a function(訊息固定、不含傳入之值，不改為全部可用)
 * @param {Function} [opt.getUserIdByToken] 輸入由token取得使用者識別碼之函數，傳入(token)，回傳非空字串或Promise；於opt.authenticate與opt.filterFuncs通過之後、執行函數之前，每次呼叫各執行一次，不快取，取得函數名稱清單時不執行。取得者函數以第2引數{ userId }收到，每次為新物件，不含token，使用者端於input自報者不影響之；結果不是非空字串、拋錯、reject或逾opt.checkTimeoutMs者函數不執行，該次呼叫以固定訊息'can not identify user'失敗並回報一筆。本項只回答「是誰」，能動哪些資料仍由各函數自行判定。未給opt.authenticate者亦可使用(未設驗證之提示照常)。未給(undefined與null)則函數只收到input，給了而非函數者拒絕invalid opt.getUserIdByToken: must be a function(訊息固定、不含傳入之值)
 * @param {Integer} [opt.checkTimeoutMs=10000] 輸入opt.authenticate、opt.filterFuncs與opt.getUserIdByToken每次執行之時限(毫秒，各別計時)，須為1~2147483647之整數(字串型整數亦可)，未給或給了而無效者取預設10000，逾時視為不通過
 * @param {Object} [opt.funcs={}] 輸入伺服器端供使用者端呼叫之函數物件，各key為函數名稱，對應value為函數本體(非函數者略過)，須為一般物件(含Object.create(null)與import * as之模組命名空間)，類別實例、陣列等非一般物件視為未給，無法讀取者(讀取opt.funcs或其成員即拋錯、已撤銷之Proxy)拒絕invalid opt.funcs: must be a readable object。名稱getFuncs為保留名稱(使用者端以此取得函數名稱清單)，不列入名單，有此函數者於啟動時提示一次，不受opt.debug影響，其餘函數照常。名單與各函數於建立時取一次，其後增加、刪除或改寫opt.funcs之成員者不影響本服務，函數內之this為所給之opt.funcs。名稱為空字串者不列入；名稱為then或toJSON者(含["then"]、["toJSON"]等同一路徑之寫法)使用者端不提供(then.x、toJSON.x、a.then、a.toJSON不受限)，使用者端另略過之名稱見WComorSocketioClient。各函數之輸入需為單一物件，而各函數回傳皆為Promise，可通過resolve與reject回傳結果，執行不設時限。函數收到input，有opt.getUserIdByToken者另收到第2引數{ userId }；input內自報之身分不可當成授權依據，要知道呼叫者是誰須給opt.getUserIdByToken；opt.filterFuncs限制的是能呼叫哪些函數，不是能動哪些資料。預設{}
 * @param {Integer} [opt.maxMessageBytes=1000000] 輸入使用者端送來之單則訊息之位元組數上限，須為1~2147483647之整數(字串型整數亦可)，未給或給了而無效者取預設1000000而不取不限，超過時之處置見上
 * @param {Integer} [opt.maxNodes=5000000] 輸入使用者端送來之單則訊息之元素數上限，元素數為字串以外之「{」「[」「,」之個數(呼叫本身占4個)，須為正整數(字串型整數亦可)，未給或給了而無效者取預設5000000而不取不限，超過時之處置見上
 * @param {Function} [opt.onClientChange] 輸入使用者端連線數變更時之回呼函數，傳入(clients, opt)，clients為各連線識別碼陣列之複本，opt為呼叫端所給之原物件(port給0者其值仍為0，實際埠取自回傳之port)，其拋錯或回傳被拒絕之Promise時不影響連線與請求，改交funLog回報(reason為'onClientChange')
 * @param {Boolean} [opt.debug=false] 輸入是否於opt出現非預期輸入(含未宣告之鍵)時輸出警告，debug、funLog、logDetail三鍵本身無效者除外(取預設而不警告)，每個行程對同一選項各一次，須恰為true才生效，預設false
 * @param {Function} [opt.funLog] 輸入警告、提示與執行期失敗之輸出函數，其拋錯與回傳之rejection皆忽略，未給或非函數則用console.warn。引數有兩種形狀: 執行期失敗為(msg, { fn, reason, errType, errCode }, err)，啟動時之提示為(msg, { fn, reason })且reason為'noAuthenticate'(未設驗證)或'reservedName'(opt.funcs含保留名稱getFuncs)；opt無效之警告為(msg, { fn, reason, key })，須opt.debug為true才輸出。前兩者不受opt.debug影響
 * @param {Boolean} [opt.logDetail=false] 輸入未給opt.funLog時是否改以錯誤本身(遮蔽憑證後，含錯誤訊息)作為console.warn之第2引數，供除錯用，須恰為true才生效，預設false
 * @returns {Promise} 回傳Promise，於開始監聽後resolve為伺服器控制物件{ port, close }，port為實際監聽之埠，close為async函數，會拒絕其後之連線、結束全部連線(等待中之呼叫於使用者端以W_COMOR_DISCONNECTED失敗，使用者端照其設定自動重連；執行中之函數會跑完，仍在等候opt.authenticate、opt.filterFuncs、opt.getUserIdByToken之請求於通過後仍會執行，結果皆不送出)並停止自建之hapi伺服器，外部之opt.serverHapi不停止，其他路由照常，本服務掛於其上之upgrade、close、listening監聽移除(request監聽與onRequest擴充留在原處)，其後連往本服務之長輪詢得403、WebSocket得400；關閉時尚在交握之連線於建立時即中斷，不執行任何函數；重複呼叫(含於onClientChange內呼叫者)回傳同一個Promise，關閉動作恰一次，於onClientChange內關閉者最後一次通知為空陣列；opt無效或啟動失敗則reject，須await或.catch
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
 *     authenticate: async (token) => {
 *         //只有true才通過, 其餘一律拒絕
 *         return ['token-of-user', 'token-of-admin'].includes(token)
 *     },
 *     filterFuncs: async (token, funcs) => {
 *         //逐一列出各使用者可呼叫之函數, 未列者(含日後新增之函數)維持不開放
 *         let allow = ['group.plus', 'group.div', 'add', 'minu']
 *         if (token === 'token-of-admin') {
 *             allow = [...allow, 'reset']
 *         }
 *         return funcs.filter((v) => allow.includes(v))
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
 *         'reset': function({ p1, p2 }) {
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
 *     .then(function(srv) {
 *         //srv.port為實際監聽之埠, srv.close()可關閉伺服器
 *     })
 *     .catch(function(err) {
 *         console.log(err)
 *     })
 *
 */
function WComorSocketioServer(opt) {
    return core(opt)
}


//core, 建立伺服器之主體: async函數不可用new呼叫故另立; 於第一個await之前為同步執行, 故外部hapi伺服器於建構當下即完成掛載; 其內之拋錯皆成為所回傳Promise之reject
async function core(opt) {


    //tag, 診斷標籤與警告之前綴
    let tag = 'w-comor-socketio WComorSocketioServer'


    //rd, opt於建立時讀取一次; opt給了而非一般物件者, 由第一個嚴格讀取之鍵拋錯
    let rd = getOptReader(tag, opt, {
        known: [...SERVER_OPT_KEYS, 'port', 'host', 'serverHapi', 'pathPolling'],
    })


    //port與host, 給了而無效者拒絕, 不取預設(會綁到非預期之位址); 給了serverHapi時仍檢查, 只是不使用
    let port = rd.strictInt('port', 8080, { use: 'listenPort' }, 'an integer from 0 to 65535')
    let host = rd.strict('host', null, isestr, 'a non-empty string')


    //isHapiServer, 只檢查本服務會用到者: start與ext函數, 以及listener之listen(socket.io據以判定是否為http伺服器, 沒有者不掛上亦不拋錯)與listeners
    function isHapiServer(v) {
        return isobj(v) && isfun(v.start) && isfun(v.ext) && isfun(get(v, 'listener.listen')) && isfun(get(v, 'listener.listeners'))
    }


    //serverHapi, 給了而無效者拒絕(含讀取即拋錯者), 不改為自建伺服器而綁到他埠; 假值視為未給
    let serverHapi = rd.strict('serverHapi', null, (v) => !v || isHapiServer(v), 'a hapi server') || null


    //pathPolling, 決定本服務掛於何處, 給了而無效者拒絕; 不以/起首者與須經改寫才能送出者, 與任何請求皆不相符, 服務啟動而無人能連上. 空字串視為未給, 同使用者端之ioSettings.path
    let pathPolling = rd.strict('pathPolling', null, (v) => v === '' || isUrlPath(v), 'a percent-encoded URL path starting with /')


    //so, 其餘之鍵; maxMessageBytes之有效範圍止於2147483647, 因下層ws以32位元整數處理, 超出者會變成不限或極小
    let so = readServerOpt(rd, { maxMessageBytes: 1000000 })


    //kit, 請求之解析、驗證、過濾、執行與回覆, 以及診斷
    let { notices, parseRequest, verify, execute, packReply, changeClients, report } = createServerKit({ tag, opt, ...so })


    //notices, 未設驗證與opt.funcs含保留名稱之提示: 全部選項檢查通過後、開始監聽或掛入外部hapi伺服器之前輸出一次
    notices()


    //server
    let server = serverHapi
    if (serverHapi === null) {

        //cfg, 未給host者不傳給hapi, 監聽全部介面
        let cfg = {
            port,
            routes: {
                cors: true
            },
        }
        if (host !== null) {
            cfg.host = host
        }

        //create server
        server = Hapi.server(cfg)

    }


    //refuseNoPath, 請求目標不含路徑者(path為空字串)不屬任何路由, 回400而不交給hapi查路由; 其餘一律放行, 故外部hapi伺服器之其他路由不受影響
    function refuseNoPath(req, h) {
        return isestr(req.path) ? h.continue : h.response({ output: { err: 'bad request' }, reject: true }).code(400).takeover()
    }
    server.ext('onRequest', refuseNoPath)


    //closed, 是否已關閉(呼叫close, 或啟動失敗而卸下), 其後之交握一律拒絕
    let closed = false


    //io
    let io = null
    let ioOpt = {
        serveClient: false, //不於/socket.io/之下供應socket.io自帶之使用者端檔案: 本套件之使用者端已自行打包, 且該供應於關閉後仍留在外部hapi伺服器
        maxHttpBufferSize: so.maxMessageBytes,
        connectTimeout: Math.min(Math.max(45000, so.checkTimeoutMs + 5000), 2147483647), //底層連線至加入命名空間之時限, 預設45秒; 須長於連線時驗證之時限, 否則先被中斷而使用者端得不到拒絕
        allowRequest: function(req, callback) {
            callback(null, !closed)
        },
    }
    if (isestr(pathPolling)) {
        ioOpt.path = pathPolling
    }


    //connect
    let clients = []


    //verifyConn, 連線時驗證token, 未通過者socket.io以connect_error拒絕, 不觸發connect, 故不進入任何訊息處理; 每則請求另各驗證一次
    function verifyConn(client, next) {
        verify(get(client, 'handshake.auth.token', '')).then(function(r) {
            next(r === 'pass' ? undefined : new Error('can not authenticate token'))
        })
    }


    //onConnect
    function onConnect(client) {
        //console.log('connect', client.id)


        //send, 送出一則回覆; 本函數永不拋錯
        function send(payload) {
            try {
                client.send(payload)
            }
            catch (err) {
                report('send', 'send output', err)
            }
        }


        //message
        client.on('message', function(msg) {
            //console.log('message', client.id, msg)

            //check, 請求須為可解析之JSON物件; 元素數超過上限者以失敗回覆該次呼叫, 其餘與不知是哪一次呼叫者不處理亦不回覆
            let r = parseRequest(msg)
            if (r.state === 'tooMany' && r._id !== null) {
                send(packReply(r._id, { output: { err: MSG_TOO_MANY }, reject: true }))
            }
            if (r.state !== 'ok') {
                return
            }

            //execute, 其內已逐段攔截, 此處之catch為最後一道: 任何未料之拋錯只回報, 不成為未處理rejection而使行程結束
            execute(r.data)
                .then(function(reply) {
                    send(packReply(get(r.data, '_id'), reply))
                })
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
            changeClients(clients)

        })


        //push, 須於上列監聽皆掛妥之後才通知: 使用端可於onClientChange內關閉服務, 其時此連線即中斷, 須由上方之disconnect監聽再通知一次
        clients.push(client.id)
        changeClients(clients)


    }


    //onEngine, 每條底層連線建立時, 早於加入命名空間
    function onEngine(conn) {

        //check, 交握途中服務已關閉者立即中斷: 交握通過初檢後另有非同步之步驟才建立連線, 其間關閉者不在io.engine.close所結束之列
        if (closed) {
            conn.close(true)
            return
        }

        //refuseBinary, 兩端只以文字訊息溝通, 故只收文字訊息, 收到二進位者中斷該連線; 宣告帶有二進位附件之文字(socket.io之封包類型5與6)視同二進位
        //於engine.io之packet事件判定, 早於socket.io之解析, 中斷後該則與其後者皆不再交給socket.io
        conn.on('packet', function(packet) {
            if (packet.type === 'message' && (!isestr(packet.data) || /^[56]/.test(packet.data))) {
                conn.close(true)
            }
        })

    }


    //mounts, 本服務掛在listener而可逐一移除之監聽, 各為{ name, fn }; request監聽不在此列: engine.io以自己者取代原有者, 移除後其他路由即無人處理, 故留在原處而由allowRequest拒絕
    let mounts = []


    //mount, 掛上socket.io: 以掛上前後之差集取得本服務所加之監聽, 中途拋錯者亦然, 供unmount卸下
    function mount() {
        let names = ['upgrade', 'close', 'listening']
        let before = names.map((name) => server.listener.listeners(name))
        try {
            io = new SocketIO(server.listener, ioOpt)
        }
        finally {
            mounts = names.flatMap((name, i) => server.listener.listeners(name)
                .filter((fn) => !before[i].includes(fn))
                .map((fn) => ({ name, fn })))
        }
        io.engine.on('connection', onEngine)
        if (so.authenticate !== null) {
            io.use(verifyConn)
        }
        io.on('connect', onConnect)
    }


    //unmount, 卸下本服務: 其後之交握一律拒絕, 並結束全部連線; 所掛之監聽須移除, 否則於同一個外部hapi伺服器重建同路徑之服務時, WebSocket連線會被舊服務拒絕, 監聽數亦逐次增加
    //不用io.close(會關閉使用方之http伺服器)與io.disconnectSockets(使用者端會視為伺服器端主動中斷而不再重連)
    function unmount() {
        closed = true
        mounts.forEach(function({ name, fn }) {
            server.listener.removeListener(name, fn)
        })
        if (io !== null) {
            io.engine.close()
        }
    }


    //close, 關閉服務: 自建之hapi伺服器停止監聽, 外部者不是本套件所有故不停止; 重複呼叫與於onClientChange內重入者皆回傳同一個Promise
    let close = genClose(async function() {
        unmount()
        if (serverHapi === null) {
            await server.stop({ timeout: 1000 })
        }
    })


    //start, 開始監聽(外部hapi伺服器尚未啟動者代為啟動)
    async function start() {
        await server.start()

        //uri, hapi所給者之IPv6位址沒有方括號(如http://::1:8080), 補上使其為可用之網址
        let addr = get(server, 'info.host')
        let uri = server.info.uri
        if (isestr(addr) && addr.includes(':')) {
            uri = uri.replace(`//${addr}:`, `//[${addr}]:`)
        }

        console.log(`Server running at: ${uri}`)

    }


    //掛上後之任何失敗, 先卸下再以原錯誤reject, 不留下使用方無從關閉之服務
    try {
        mount()
        await start()
    }
    catch (err) {
        unmount()
        throw err
    }


    return { port: server.info.port, close }
}


export default WComorSocketioServer
