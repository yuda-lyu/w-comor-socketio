import SocketIOClient from 'socket.io-client'
import attempt from 'lodash-es/attempt.js'
import get from 'lodash-es/get.js'
import has from 'lodash-es/has.js'
import isEqual from 'lodash-es/isEqual.js'
import isObject from 'lodash-es/isObject.js'
import isString from 'lodash-es/isString.js'
import some from 'lodash-es/some.js'
import sortBy from 'lodash-es/sortBy.js'
import toPath from 'lodash-es/toPath.js'
import genPm from 'wsemi/src/genPm.mjs'
import genID from 'wsemi/src/genID.mjs'
import genErr from 'wsemi/src/genErr.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import pmTimeout from 'wsemi/src/pmTimeout.mjs'
import chkOrmStr from 'wsemi/src/chkOrmStr.mjs'
import maskDiagErr from 'wsemi/src/maskDiagErr.mjs'
import Evem from 'wsemi/src/evem.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import getGlobal from 'wsemi/src/getGlobal.mjs'
import j2o from 'wsemi/src/j2o.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import isarr from 'wsemi/src/isarr.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isundefined from 'wsemi/src/isundefined.mjs'
import genClose from './util/genClose.mjs'
import isUrlPath from './util/isUrlPath.mjs'
import packField from './util/packField.mjs'


//isEncodable, 須為格式良好之非空字串(不含孤立之代理碼元): chkOrmStr名稱帶Orm而實為通用之字串良構檢核, NUL可編碼故不檢
function isEncodable(v) {
    return isestr(v) && chkOrmStr(v, { nul: false }) === null
}


//ERR_CONNECT, 網址無法使用或無法建立連線物件之固定訊息(不含傳入之值與原生錯誤之文字)
let ERR_CONNECT = 'invalid opt.url or opt.ioSettings: can not create a connection'


//RE_URL, 網址須為〔協定://帳密@主機:埠〕加其餘部分, 各組依序為協定、主機、埠、其餘部分; 帳密(主機前至最後一個@)不取用, 其內之/、\、?、#須以百分比編碼, 未編碼者即為主機段之結束(如http://u:p/x@主機不符)
//協定只收socket.io-client支援之四種(不分大小寫, 交出時轉為小寫, 其只認小寫), 其餘之協定與漏寫協定者, 其解析所得之主機不是所寫者, 故不收
//其餘部分之路徑只收空或/, 其後可接查詢參數與#: socket.io把路徑當成命名空間, 而本套件之伺服器只有根命名空間, 帶其他路徑者永遠連不上; 反向代理之子路徑用ioSettings.path
let RE_URL = /^(https?|wss?):\/\/(?:[^/\\?#]*@)?(\[[^/\\?#@]+\]|[^/\\?#@:%]+)(?::(\d*))?(\/?(?:[?#].*)?)$/is


//RE_HOST, 解析後之主機須為英數、-、_、.(其他語文之名稱已轉為xn--形式), 或方括號內之IPv6位址
let RE_HOST = /^(?:[a-z0-9._-]+|\[[0-9a-f:]+\])$/


//readUrl, 讀取網址, 回傳以解析後之主機重新組出而交socket.io-client連線之網址, 不可用者回傳null
//須重新組出: socket.io-client自行解析網址, 於Node.js其長輪詢與WebSocket又各用一份網址解析, 會截斷含特殊字元或過長之主機, 故檢查者與連線者須為同一個主機
function readUrl(v) {
    let s = v.trim()

    //check, 去頭尾空白後任何一處含空白、控制字元或看不見之格式字元(如U+200B、U+00AD)者不收: 網址之解析會默默移除其中之定位、換行與主機內之格式字元, 所連者即為另一個名稱, 故須先判定
    if (/[\s\p{Cc}\p{Cf}]/u.test(s)) {
        return null
    }

    //相對網址, 以頁面之協定與主機補全後, 與其他網址同一規則; Node.js沒有頁面網址, 補全後不符RE_URL
    if (s.startsWith('/')) {
        let { protocol, host } = get(getGlobal(), 'location') || {}
        s = `${protocol}${s.startsWith('//') ? '' : `//${host}`}${s}`
    }

    let m = RE_URL.exec(s)
    if (m === null) {
        return null
    }
    let [, protocol, name, port = '', rest] = m
    let host = ''
    try {
        host = new URL(`http://${name}/`).hostname
    }
    catch (err) {
        return null
    }

    //check, 名稱總長與各段之上限為DNS所定
    if (!RE_HOST.test(host) || host.length > 253 || host.split('.').some((s) => s.length > 63)) {
        return null
    }

    //check, 埠0無法連線
    if (port !== '' && (Number(port) < 1 || Number(port) > 65535)) {
        return null
    }

    //rest, 其內之方括號須編碼, 否則socket.io-client會當成IPv6主機之方括號而截斷主機; 查詢參數由其解碼, 故伺服器端收到者不變
    rest = rest.replace(/[[\]]/g, (c) => encodeURIComponent(c))

    return `${protocol.toLowerCase()}://${host}${port === '' ? '' : `:${Number(port)}`}${rest}`
}


//bindFuncs, 由函數名單建立操作物件, genFunc(name)須回傳呼叫該名稱之函數; 結果與名單次序無關, 無法綁定之名稱略過, 不拋錯
//同族套件用同一份, 故只用lodash-es與傳入之genFunc
function bindFuncs(funcs, genFunc) {
    let wo = {}

    //items, 名稱依lodash之路徑規則解讀(a.b與a["b"]為同一處), 其後一律以路徑判斷; 不是字串者不取, 空字串與過長而使toPath拋錯者(attempt回傳Error)沒有任何一段, 於下方不會綁定
    let items = funcs
        .filter((name) => typeof name === 'string')
        .map((name) => ({ name, path: attempt(toPath, name) }))

    //sortBy, 段數少者先, 使上層名稱(如user)先於其下層(如user.group)綁定, 兩者皆可呼叫; 其後依名稱長度與名稱, 使同一處有多種寫法時取用固定者
    items = sortBy(items, ['path.length', 'name.length', 'name'])

    items.forEach(function({ name, path }) {

        //check, 整條路徑只有then或toJSON一段者不綁定, then.x與a.then等多段者不受限: 操作物件由Promise交出, 有名為then之函數者會被當成thenable, 使建構永不落定且該函數被自動呼叫; 有名為toJSON之函數者, 對操作物件執行JSON.stringify即送出一次呼叫
        if (isEqual(path, ['then']) || isEqual(path, ['toJSON'])) {
            return
        }

        //check, 任一段為不可用之名稱(同lodash之set)者整個略過; 須於建立任何一層之前判定, 否則留下空的上層
        if (some(path, (key) => ['__proto__', 'constructor', 'prototype'].includes(key))) {
            return
        }

        //o, 沿路徑逐段往下, 只走自有屬性, 故各段恆為本函數所建立之物件或已綁定之函數
        let o = wo
        for (let i = 0; i < path.length; i++) {
            let key = path[i]

            //check, 上一段為函數本身之屬性(如user.name)則無法再往下; 其時各層皆為原有, 尚未建立任何一層
            if (!isObject(o)) {
                return
            }

            //已有自有屬性者保留, 沒有者於此建立: 最後一段為函數, 其餘為普通物件(下一段為數字者亦同, 不建立陣列); 用defineProperty則同名之繼承屬性為唯讀或存取器時仍可建立
            if (!has(o, [key])) {
                let value = i === path.length - 1 ? genFunc(name) : {}
                Object.defineProperty(o, key, { value, writable: true, enumerable: true, configurable: true })
            }

            o = o[key]
        }

    })

    return wo
}


//maskConnErr, 連線失敗之錯誤交給使用者之前移除憑證, name、message、type等照舊可讀, secrets為須移除之文字
//以WebSocket連線者, 其description為事件物件, 該物件另持有整個連線(完整網址與標頭), 故只取其type、message與error(內含狀態碼或系統錯誤代碼)而另組錯誤; 不改寫原錯誤, 共用連線時該物件亦交給他人
function maskConnErr(err, secrets) {
    let d = get(err, 'description')
    if (isObject(d)) {
        let { type, message, error } = d
        err = Object.assign(Reflect.construct(Error, [err.message], err.constructor), err, { description: { type, message, error } })
    }
    return maskDiagErr(err, secrets)
}


//callUser, 呼叫使用者之回呼: 拋錯者於下一輪事件迴圈原樣拋出(Node.js預設仍結束行程), 不打斷本套件之重連、取名單與各呼叫之落定
function callUser(fn, ...args) {
    if (!isfun(fn)) {
        return
    }
    try {
        fn(...args)
    }
    catch (err) {
        setTimeout(() => {
            throw err
        }, 0)
    }
}


/**
 * 建立SocketIO使用者(Node.js與Browser)端物件
 *
 * 給定opt於建立時讀取一次且不寫回。opt.token識別使用者、opt.url與opt.ioSettings決定連往何處，三者依序讀取，先於三者讀取者只有opt.debug(為true時另讀opt.funLog，並先就未宣告之鍵輸出警告): 給了而無效(含opt本身給了而非一般物件)時，建構所回傳之Promise以固定訊息之錯誤reject(不含傳入之值，不另加code)，此時不讀其餘之鍵、不建立任何連線、不起計時器、不呼叫任何回呼；其餘各鍵無效者取預設。呼叫伺服器端函數之Promise於下列情形reject(函數沒有正常完成者一律reject，不以resolve之內容表示失敗)，錯誤物件之code供程式判斷:
 * 'W_COMOR_INVALID_INPUT': 不送出。輸入無法傳輸，訊息為'can not serialize input': 無法序列化(如BigInt、循環參照)，或序列化後消失(函數、Symbol、toJSON回傳undefined者；undefined與未給者以null送出，不在此列)；或socket.io送出時拋錯；
 * 'W_COMOR_DISCONNECTED': 已送出而等待回覆時連線中斷；或連線已永久終止(重連已放棄即ioSettings.reconnectionAttempts用盡、ioSettings.reconnection為false而連不上或中斷、伺服器端主動中斷連線、被伺服器端拒絕而socket.io-client不再重連)，此時尚未送出之呼叫與其後發出之呼叫亦同，尚未取得函數名稱清單者建構所回傳之Promise亦以此code失敗(訊息為固定詞彙，不含網址與token；opt.close與opt.error照常通知)，須另行建立才能再連線，其時已離開連線而不再送出任何訊息、不再觸發任何回呼。是否自動重連以建立時之ioSettings.reconnection為準，其後改寫沒有作用；
 * 'W_COMOR_CLOSED': 等待回覆時呼叫close、輸入序列化途中(其toJSON或存取器)呼叫close，或close之後才呼叫；
 * 'W_COMOR_REMOTE_ERROR': 伺服器端回覆失敗，含伺服器端函數reject或拋錯、token驗證不通過('can not authenticate token')、找不到函數或該token不可用('can not find function')、取得該token可用之函數失敗('can not filter functions')、結果無法傳輸('can not serialize output')、回覆既無output亦無reject('invalid reply')，錯誤訊息為伺服器端回傳之err之文字，無文字時為'unknown error'；伺服器端函數之錯誤名稱與code有給者分別為remoteName與remoteCode。
 * 伺服器端函數自己resolve含err之資料者仍為resolve。連線中斷而仍會自動重連期間才發出之呼叫，由socket.io緩衝至重連後送出，心跳已逾期而尚未通知中斷時所發出者(如電腦休眠後喚醒)亦同。
 *
 * 回呼(opt.open、opt.close、opt.error、opt.reconn)拋錯時，該錯誤於下一輪事件迴圈原樣拋出(Node.js預設仍結束行程)，不影響本套件之重連、取得函數名稱清單與各呼叫之結果。
 *
 * 每次連線(首次與每次自動重連)後向伺服器端取得函數名稱清單。名稱以路徑解讀(a.b與a["b"]為同一處，只提供其一；各層皆為一般物件)，結果與清單之次序無關，一名稱可為另一名稱之前段(如user與user.group)而兩者皆可呼叫。下列者略過，其餘函數照常可用: 清單內非字串或空字串之元素、與函數本身之屬性同名之下層名稱(如有user時之user.name)、任一段為constructor、prototype或__proto__者(整個略過，不留下空的上層)、名稱為then或toJSON者(操作物件由Promise交出，含名為then之函數者會被當成Promise；含名為toJSON之函數者，以JSON.stringify處理該物件即送出一次呼叫；then.x、a.then與a.toJSON可用)。取得清單失敗(驗證不通過、取得可用函數失敗、回覆非清單)時，opt.error每條連線恰收到一次code為'W_COMOR_REMOTE_ERROR'之錯誤，連線不中斷、不自行重試，回傳之Promise不落定，其後某次重連而取得者才resolve，其後連線永久終止者reject(見上)；失敗之原因只經opt.error通知，沒有可用之opt.error(未給或非函數)者，opt.debug為true時輸出一次固定訊息之警告(每個行程一次，不含原因)，未給opt.error又未開opt.debug者看不出原因；尚未取得過清單時之連線失敗亦依此警告，已取得後之重連失敗只通知opt.error。
 *
 * @param {Object} opt 輸入設定參數物件，給了而非一般物件(陣列、函數、數字、字串、類別實例、Map等)或無法讀取者，回傳之Promise以Error('invalid opt: must be a readable object')reject
 * @param {String} [opt.url='http://localhost:8080'] 輸入SocketIO伺服器網址，未給(undefined、null)取預設'http://localhost:8080'，給了須為非空字串，否則(含讀取拋錯)回傳之Promise以Error('invalid opt.url: must be a non-empty string')reject，不改連預設網址。須為〔協定://主機:埠〕之形式，其後只可接/、查詢參數與#: 協定為http、https、ws或wss(不分大小寫)，主機只含英數、-、_、.(其他語文之名稱先轉為xn--形式)或為方括號內之IPv6位址，總長不逾253、各段不逾63，埠不寫或為1至65535；去頭尾空白後任何一處含空白、控制字元或格式字元(如零寬空格)者亦不符，須以百分比編碼；不符者(底層會改寫或截斷主機，或把路徑當成命名空間而永遠連不上，故拒絕)回傳之Promise以Error('invalid opt.url or opt.ioSettings: can not create a connection')reject。反向代理之子路徑不寫於網址，用opt.ioSettings.path。於瀏覽器另可用相對網址(/、/?a=1、//主機:埠)，未寫之協定與主機取自頁面，其餘規則相同。網址內之使用者名稱與密碼不使用，其內之/、\、?、#須以百分比編碼，未編碼者即為主機段之結束，網址因而無效或指向另一個主機。可用而連不上者經opt.error通知並依opt.ioSettings重連
 * @param {String} [opt.token='*'] 輸入使用者認證用token，須為格式良好之非空字串(含中文、空白、表情符號)，未給(undefined、null)取預設'*'，給了而無效者回傳之Promise以Error('invalid opt.token: must be a non-empty well-formed string')reject
 * @param {Object} [opt.ioSettings={}] 輸入SocketIO初始化設定物件，未給(undefined、null)取預設{}，給了須為一般物件，否則回傳之Promise以Error('invalid opt.ioSettings: must be a plain object')reject，不改用預設之端點；其內之鍵由socket.io-client解讀，本套件只處理path、retries、autoConnect與forceNew。extraHeaders於Node以輪詢連線時，伺服器若把請求轉址至另一來源，這些標頭會一併送去，憑證請以opt.token給，不放標頭。path: 未給(undefined、null、空字串)取socket.io之預設，給了須為以/起首而可直接用於網址之路徑(與以網址解析後之路徑逐字相同：不含?、#、\、空白、非ASCII字元與.、..之路徑段，要用其他文字者以百分比編碼書寫；於Node以輪詢連線者|與'亦須編碼)，因底層直接接於主機與埠之後，不以/起首者會變成另一個主機或無效之網址，須改寫才能送出者與伺服器端之路徑不同；不符者與建立連線物件時即拋錯者，回傳之Promise以Error('invalid opt.url or opt.ioSettings: can not create a connection')reject。retries: 不支援(與本套件之回覆方式不相容)，一律以0建立，給了0以外之值者於opt.debug為true時警告一次；ackTimeout因此沒有作用。autoConnect: 不支援延後連線，一律以true建立，給了其他值者於opt.debug為true時警告一次(undefined、null視為未給)，要延後連線者請延後建立本物件。forceNew: 未給(undefined、null)取true，各使用者端各自一條連線；給false者與以socket.io-client連往同一主機者共用一條，重連等設定由先建立者決定。maxPayload: 於Node以WebSocket連線時接收單則訊息之位元組上限，下層ws之預設為104857600，超過者連線中斷；以輪詢連線者與瀏覽器內無作用。若伺服器有反向代理，得設定{ path: '反向代理子路徑' }，例如'/HLW/SSO/'
 * @param {Function} [opt.open] 輸入監聽open函數
 * @param {Function} [opt.close] 輸入監聽close函數
 * @param {Function} [opt.error] 輸入監聽error函數，於連線失敗(伺服器不存在、伺服器端拒絕連線，含自動重連時每次嘗試之失敗，傳入socket.io-client之connect_error錯誤遮蔽憑證後之複本，可讀name、message、type與description(輪詢者為HTTP狀態碼；WebSocket者為{ type, message, error })，不含請求物件、完整網址與標頭)與取得伺服器端函數名稱清單失敗(傳入code為'W_COMOR_REMOTE_ERROR'之Error，見上)時呼叫
 * @param {Function} [opt.reconn] 輸入監聽reconn函數，於斷線後重新連線成功時呼叫
 * @param {Boolean} [opt.debug=false] 輸入是否輸出警告: opt出現非預期輸入(含未宣告之鍵；debug、funLog兩鍵本身無效者除外，取預設而不警告)，與沒有可用之opt.error而取得函數名稱清單失敗(含尚未取得時之連線失敗)，每個行程對同一選項各一次，須恰為true才生效，預設false
 * @param {Function} [opt.funLog] 輸入警告輸出函數，格式為(msg, { fn, reason, key })=>{}，未給則用console.warn
 * @returns {Promise} 回傳Promise，resolve為映射伺服器端可用函數之物件，各函數輸入皆為單一物件，各函數回傳皆為Promise，用resolve與reject處理回傳結果，每次呼叫皆須接住reject；opt、opt.token、opt.url、opt.ioSettings無效時，與連線已永久終止而尚未取得函數名稱清單時，以Error reject(見上)，故此Promise亦須接住reject。此Promise另帶close函數(async)，呼叫後停止自動重連、使等待回覆之呼叫以'W_COMOR_CLOSED'失敗並結束連線，重複呼叫(含關閉途中呼叫者)回傳同一個Promise，close後不再觸發open/close/error/reconn回調，尚在緩衝而未送出之呼叫亦捨棄，尚未取得函數名稱清單者回傳之Promise不落定；.then()所回傳之新Promise不帶close，請先保留此Promise之參考再接.then
 * @example
 *
 * import WComorSocketioClient from 'w-comor-socketio/src/WComorSocketioClient.mjs'
 *
 * //opt
 * let opt = {
 *     url: 'http://localhost:8080',
 *     token: 'token-of-user',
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
 * //WComorSocketioClient, 保留Promise之參考則可呼叫client.close()關閉使用者端
 * let client = new WComorSocketioClient(opt)
 * client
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
    let pendings = new Map() //已發出而等待回覆之呼叫, key為呼叫_id, value為{ sent, reject }, sent為是否已送出(連線中斷期間發出者由socket.io緩衝, 重連後才送出)
    let dead = false //連線是否已永久終止(重連已放棄、不會自動重連之中斷或連不上、被伺服器端拒絕), 其後發出之呼叫立即失敗
    let gotFuncs = false //是否已取得過函數名單
    let closed = false //是否已呼叫close, 其後不再觸發任何回呼, 發出之呼叫立即失敗
    let detach = null //移除本使用者端所掛之全部監聽, 建立連線物件後才有


    //ev
    let ev = new Evem()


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


    //leave, 離開連線: 移除自己所掛之監聽, 中斷並停止自動重連, 清空尚未送出之訊息(其呼叫須已由failPendings使其失敗); 其後同一條連線由他人重新開啟時, 本使用者端不送出任何訊息, 不觸發任何回呼
    function leave() {
        detach()
        ioc.disconnect()
        ioc.sendBuffer = []
    }


    //giveUp, 連線已永久終止之唯一出口: 使全部等待之呼叫失敗, 使其後發出之呼叫立即失敗, 離開連線, 並使尚未取得函數名單之建構Promise失敗(已落定者無作用)
    function giveUp(message) {
        dead = true
        failPendings(false, 'W_COMOR_DISCONNECTED', message)

        //延後一個微任務: 名單與中斷可於同一批封包先後送達, 其時名單之後續步驟尚未執行, 須先由其落定; 其間(含隨後之opt.close、opt.error內)已呼叫close者維持不落定
        //離開連線亦延後: 底層連上後隨即中斷者, connect_error與disconnect於同一輪先後觸發, 立即移除監聽會漏掉後者之通知; 此微任務早於任何網路事件, 故其間不會送出訊息
        Promise.resolve().then(function() {
            leave()
            if (!closed) {
                pm.reject(genErr('W_COMOR_DISCONNECTED', message))
            }
        })
    }


    //notify, 通知使用者之回呼, 已關閉者不通知; 每一處通知皆經此, 不逐處各判以免漏判
    function notify(fn, ...args) {
        if (!closed) {
            callUser(fn, ...args)
        }
    }


    //close, 關閉使用者端, 掛於所回傳之Promise, 重複呼叫與重入皆回傳同一個Promise; 須早於core之任何提早返回
    //停止自動重連並結束連線: 先移除監聽再中斷, 故其後不觸發任何回呼
    pm.close = genClose(async function() {
        closed = true
        failPendings(false, 'W_COMOR_CLOSED', 'client is closed before getting the reply')
        if (ioc === null) {
            return
        }
        leave()

        //底層連線正在關閉者才等其close事件, 至多1秒而逾時者移除所掛之監聽: ioSettings.forceNew為false而與他人共用同一條連線者, 底層連線不會關閉
        let engine = get(ioc, 'io.engine')
        if (get(engine, 'readyState') === 'closing') {
            let pmEnd = genPm()
            engine.once('close', pmEnd.resolve)
            await pmTimeout(pmEnd, 1000).catch(function() {})
            engine.off('close', pmEnd.resolve)
        }

    })


    function core() {


        //rd, opt於建立時讀取一次, 不寫回呼叫端之opt
        let rd = getOptReader('w-comor-socketio WComorSocketioClient', opt, {
            known: ['url', 'token', 'ioSettings', 'open', 'close', 'error', 'reconn', 'debug', 'funLog'],
        })


        //token、url與ioSettings, 識別使用者與決定連往何處(token隨之送往該處), 以rd.strict先讀: 未給(undefined、null)取預設, 給了而無效(含opt本身非一般物件)則以其所拋之錯誤reject建構所回傳之Promise, 並於此結束(不讀其餘之鍵、不建立連線、不起計時器)
        let token = '*'
        let url = ''
        let ioSettings = {}
        try {
            token = rd.strict('token', '*', isEncodable, 'a non-empty well-formed string')
            url = readUrl(rd.strict('url', 'http://localhost:8080', isestr, 'a non-empty string'))
            if (url === null) {
                throw new Error(ERR_CONNECT)
            }
            ioSettings = rd.strict('ioSettings', {}, isPlainObj, 'a plain object') //若伺服器有反向代理, 得設定{ path: '反向代理子路徑' }, 例如'/HLW/SSO/'
        }
        catch (err) {
            pm.reject(err)
            return null
        }


        //其餘之鍵無效者取預設
        let fOpen = rd('open', null, isfun, 'a function', 'none')
        let fClose = rd('close', null, isfun, 'a function', 'none')
        let fError = rd('error', null, isfun, 'a function', 'none')
        let fReconn = rd('reconn', null, isfun, 'a function', 'none')


        //socket.io-client, 傳入ioSettings之複本, socket.io會改寫所傳入之設定物件
        try {
            let settings = Object.assign({}, ioSettings)

            //path, 未給(undefined、null)與空字串取socket.io-client之預設, 字串之包裝物件先取其字串
            let path = isString(settings.path) ? `${settings.path}` : settings.path
            delete settings.path
            if (path !== undefined && path !== null && path !== '') {

                //check, path由socket.io-client直接接於主機與埠之後, 不以/起首者會變成另一個主機或無效之網址, 須經改寫才能送出者與伺服器端之路徑不符; 非字串者不改用預設
                if (!isUrlPath(path)) {
                    throw new Error(ERR_CONNECT)
                }

                settings.path = path
            }

            //retries, 固定為0: 不支援socket.io-client之重送, 其以伺服器端之ack為準, 而本套件之回覆不是ack
            if (settings.retries !== undefined && settings.retries !== null && settings.retries !== 0) {
                rd.warn('ioSettings.retries', '0 (retries is not supported)', '0')
            }
            settings.retries = 0

            //autoConnect, 固定為true: 本套件沒有另行開始連線之方法, 給false者永不連線
            if (settings.autoConnect !== undefined && settings.autoConnect !== null && settings.autoConnect !== true) {
                rd.warn('ioSettings.autoConnect', 'true (a delayed connection is not supported)', 'true')
            }
            settings.autoConnect = true

            //forceNew, 未給(undefined、null)取true, 各使用者端自己一條連線: socket.io-client之預設為同主機共用一條, 由他人所建立者之重連等設定取代此處所給者, 他人中斷或重新開啟時亦連帶影響
            if (settings.forceNew === undefined || settings.forceNew === null) {
                settings.forceNew = true
            }

            ioc = new SocketIOClient(url, settings)

            //forceNew為false而與應用端另以socket.io-client所建立者共用同一個Manager, 其autoConnect為false時不自動連線, 故於此開始
            if (!ioc.active) {
                ioc.connect()
            }
        }
        catch (err) {
            //以固定訊息reject並停止, 不含傳入之值與原生錯誤訊息
            pm.reject(new Error(ERR_CONNECT))
            return null
        }


        //execFunction
        function execFunction(func, input = null) {
            let pmm = genPm()

            //_id
            let _id = genID()

            //payload, 已關閉與連線已永久終止者不序列化; input無法傳輸者為null, 於下方判定
            let payload = null
            if (!closed && !dead) {
                payload = packField({ token, _id, func }, 'input', input)
            }

            //check, 已關閉, 立即失敗; 須於序列化之後判定, 因input之toJSON或存取器可能於序列化途中呼叫close
            if (closed) {
                pmm.reject(genErr('W_COMOR_CLOSED', `client is closed, can not call: ${func}`))
                return pmm
            }

            //check, 連線已永久終止, 立即失敗
            if (dead) {
                pmm.reject(genErr('W_COMOR_DISCONNECTED', `client is disconnected, can not call: ${func}`))
                return pmm
            }

            //check, input無法傳輸: 無法序列化(如BigInt、循環參照)或序列化後消失(函數、Symbol、toJSON回傳undefined者), 不送出
            if (payload === null) {
                pmm.reject(genErr('W_COMOR_INVALID_INPUT', 'can not serialize input'))
                return pmm
            }

            //pendings, 連線中斷或重連放棄時使其失敗; sent於下方送出後更正
            let pending = { sent: true, reject: pmm.reject }
            pendings.set(_id, pending)

            //等待結果回傳
            ev.on(_id, function (r) {

                //delete
                pendings.delete(_id)

                //removeAllListeners
                ev.removeAllListeners(_id)

                //reject, 伺服器端函數沒有正常完成(含驗證不通過、找不到函數)時以該錯誤reject; 訊息恆為非空字串(genErr遇空字串會拋錯而使此次呼叫永不落定)
                if (r.reject) {
                    let extra = {}
                    if (!isundefined(get(r, 'output.name'))) {
                        extra.remoteName = r.output.name
                    }
                    if (!isundefined(get(r, 'output.code'))) {
                        extra.remoteCode = r.output.code
                    }
                    pmm.reject(genErr('W_COMOR_REMOTE_ERROR', getErrorMessage(get(r, 'output.err')) || 'unknown error', extra))
                    return
                }

                //resolve
                pmm.resolve(r.output)

            })

            //send, 不帶回呼(send之回呼會被socket.io當成ack登記而洩漏), 送出時拋錯則結束此次呼叫
            //sent, 是否已送出以其緩衝有無增加判定, 不看ioc.connected: 心跳已逾期而尚未觸發disconnect時(如電腦休眠後喚醒), connected仍為true而該則已進入緩衝, 重連後才送出
            try {
                let n = ioc.sendBuffer.length
                ioc.send(payload)
                pending.sent = ioc.sendBuffer.length === n
            }
            catch (err) {
                pendings.delete(_id)
                ev.removeAllListeners(_id)
                pmm.reject(genErr('W_COMOR_INVALID_INPUT', `can not send: ${func}`))
            }

            return pmm
        }


        //genFunc, 建立呼叫伺服器端函數func之函數
        function genFunc(func) {
            return function(input) {
                return execFunction(func, input)
            }
        }


        //notifyNoFuncs, 取得函數名單失敗之唯一出口: 通知opt.error, 沒有可用者則於opt.debug為true時警告, 每個行程一次(由rd.warn去除重複), 訊息為固定詞彙; 已關閉者皆不做
        function notifyNoFuncs(err) {
            if (closed) {
                return
            }
            if (fError === null) {
                rd.warn('error', 'a function to receive why the function list can not be obtained', 'none')
            }
            notify(fError, err)
        }


        //notifyError, 連線失敗之通知: 名單尚未取得者亦為取得名單失敗, 經notifyNoFuncs; 已取得者只通知opt.error
        function notifyError(err) {
            if (gotFuncs) {
                notify(fError, err)
            }
            else {
                notifyNoFuncs(err)
            }
        }


        //connect
        function onConnect() {

            //連線中斷期間發出而被緩衝者, 於連線後已由socket.io送出
            pendings.forEach(function(p) {
                p.sent = true
            })

            notify(fOpen)

            //getFuncs, 每次連線各取一次函數名稱清單; 失敗時(如伺服器端驗證不通過)只於鏈尾通知error一次, 不成為未處理之rejection; 於opt.open內已關閉者由execFunction拒絕, 不送出
            execFunction('getFuncs', null)
                .then(function(output) {

                    //check, 伺服器端回覆而內容不是清單者視為失敗, 於鏈尾通知
                    if (get(output, 'sys') !== 'sys' || !isarr(get(output, 'funcs'))) {
                        throw genErr('W_COMOR_REMOTE_ERROR', getErrorMessage(get(output, 'err')) || 'unknown error')
                    }

                    //resolve; 取得清單之同時已關閉者, 建構所回傳之Promise維持不落定
                    if (!closed) {
                        gotFuncs = true
                        pm.resolve(bindFuncs(output.funcs, genFunc))
                    }

                })
                .catch(function(err) {

                    //連線中斷已由close事件通知
                    if (get(err, 'code') === 'W_COMOR_DISCONNECTED') {
                        return
                    }

                    notifyNoFuncs(err)
                })

        }
        ioc.on('connect', onConnect)


        //fMessage
        function fMessage(message) {

            //data
            let data = j2o(message)

            //check, 只處理等待回覆中之呼叫
            let _id = get(data, '_id')
            if (!pendings.has(_id)) {
                return
            }

            //output, 可能為0, false, ''或null, 須以是否為undefined判斷
            let output = get(data, 'output')

            //reject, 伺服器端回覆失敗
            let reject = get(data, 'reject') === true

            //check, 兩者皆無者不是有效之回覆, 使該次呼叫失敗而不永遠等待
            if (!reject && isundefined(output)) {
                output = { err: 'invalid reply' }
                reject = true
            }

            //emit
            ev.emit(_id, { output, reject })

        }
        ioc.on('message', fMessage)


        //onDisconnect, 連線中斷後已送出之呼叫不會再有回覆, 使其失敗
        function onDisconnect() {
            failPendings(true, 'W_COMOR_DISCONNECTED', 'connection is closed before getting the reply')

            //永久終止, 伺服器端主動中斷連線(socket.io-client不再自動重連, active為false)或設定為不自動重連, 緩衝之呼叫不會再被送出; 設定取自Manager, 不讀呼叫端之ioSettings(建立後可能已被改寫)
            if (ioc.active === false || ioc.io.reconnection() === false) {
                giveUp('connection is closed and will not reconnect')
            }

            notify(fClose)
        }
        ioc.on('disconnect', onDisconnect)


        //fReconnect, socket.io-client v3起reconnect為Manager事件, Socket不會觸發
        function onReconnect() {
            notify(fReconn)
        }
        ioc.io.on('reconnect', onReconnect)


        //onReconnectFailed, 重連已放棄(ioSettings.reconnectionAttempts用盡), 尚未送出而被緩衝之呼叫不會再被送出, 使其失敗
        function onReconnectFailed() {
            giveUp('reconnection failed before getting the reply')
        }
        ioc.io.on('reconnect_failed', onReconnectFailed)


        //onConnectError, 連線失敗(伺服器不存在、被拒絕、含每次自動重連之失敗)時socket.io-client觸發Socket之connect_error(Socket不會觸發error, 故不接error), 通知error
        function onConnectError(err) {

            //永久終止, 被伺服器端拒絕者socket.io-client不再自動重連(active為false), 設定為不自動重連者連線失敗後不再嘗試, 緩衝之呼叫不會再被送出
            if (ioc.active === false) {
                giveUp('connection is refused and will not reconnect')
            }
            else if (ioc.io.reconnection() === false) {
                giveUp('connection failed and will not reconnect')
            }

            notifyError(maskConnErr(err, [token]))
        }
        ioc.on('connect_error', onConnectError)


        //detach, Manager於forceNew為false時可能與直接使用socket.io-client者共用, 故只移除本使用者端所掛者
        detach = function() {
            ioc.off()
            ioc.io.off('reconnect', onReconnect)
            ioc.io.off('reconnect_failed', onReconnectFailed)
        }


    }


    //core
    core()


    return pm
}


export default WComorSocketioClient
