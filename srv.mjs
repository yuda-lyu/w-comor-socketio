import Hapi from '@hapi/hapi'
import Inert from '@hapi/inert' //提供靜態檔案
import WComorSocketioServer from './src/WComorSocketioServer.mjs'
//import WComorSocketioServer from './dist/w-comor-socketio-server.umd.js'

//genServer, 本套件不提供任何檔案, 瀏覽器示範頁(web.html)由本例自建之hapi伺服器提供
async function genServer(port) {
    let server = Hapi.server({ port })
    await server.register(Inert)
    let files = ['web.html', 'dist/w-comor-socketio-client.umd.js', 'dist/w-comor-socketio-client.umd.js.map']
    server.route(files.map((file) => ({ method: 'GET', path: `/${file}`, handler: { file } })))
    return server
}

function random(min, max) {
    return Math.floor(Math.random() * max) + min
}

function getOpt(port, serverHapi) {
    return {
        port,
        serverHapi, //port改由此伺服器決定, 上列僅供onClientChange顯示
        authenticate: async (token) => {
            //只有true才通過, 其餘一律拒絕
            return ['token-of-user', 'token-of-admin'].includes(token)
        },
        filterFuncs: async (token, funcs) => {
            //逐一列出各使用者可呼叫之函數, 未列者(含日後新增之函數)維持不開放
            let allow = ['group.plus', 'group.div', 'add', 'minu']
            if (token === 'token-of-admin') {
                allow = [...allow, 'reset']
            }
            return funcs.filter((v) => allow.includes(v))
        },
        onClientChange: function(clients, opt) {
            console.log(`Server[port:${opt.port}] now clients: ${clients.length}`)
        },
        funcs: {
            'group.plus': function({ p1, p2 }) {
                return new Promise(function(resolve, reject) {
                    setTimeout(function() {
                        resolve(p1 * p2)
                    }, random(100, 3000))
                })
            },
            'group.div': function({ p1, p2 }) {
                return new Promise(function(resolve, reject) {
                    setTimeout(function() {
                        resolve(p1 / p2)
                    }, random(100, 3000))
                })
            },
            'add': function({ p1, p2 }) {
                return new Promise(function(resolve, reject) {
                    setTimeout(function() {
                        resolve(p1 + p2)
                    }, random(100, 3000))
                })
            },
            'reset': function({ p1, p2 }) {
                return new Promise(function(resolve, reject) {
                    setTimeout(function() {
                        resolve(p1 + p2)
                    }, random(100, 3000))
                })
            },
            'minu': function({ p1, p2 }) {
                return new Promise(function(resolve, reject) {
                    setTimeout(function() {
                        resolve(p1 - p2)
                    }, random(100, 3000))
                })
            },
        },
    }
}


for (let port of [8080, 8081]) {
    genServer(port)
        .then(function(serverHapi) {
            return new WComorSocketioServer(getOpt(port, serverHapi)) //由其代為啟動
        })
        .then(function(srv) {
            console.log(`Server[port:${srv.port}] started`)
        })
        .catch(function(err) {
            console.log(`Server[port:${port}] can not start`, err)
        })
}

//node srv.mjs
