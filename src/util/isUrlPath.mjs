

/**
 * 是否為可直接用於網址之路徑: 以/起首，且與以網址解析後之路徑逐字相同
 *
 * 不含?、#、空白、控制字元、反斜線、非ASCII字元，亦無.與..之路徑段：此等文字於送出時會被改寫或截斷，使用者端所請求者與伺服器端所比對者即為不同之路徑而連不上。要用其他文字者以百分比編碼書寫
 *
 * @param {*} v 輸入任意值
 * @returns {Boolean} 回傳是否符合之布林值
 */
function isUrlPath(v) {
    return typeof v === 'string' && v.startsWith('/') && new URL(`http://localhost${v}`).pathname === v
}


export default isUrlPath
