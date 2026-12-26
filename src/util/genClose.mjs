//genClose, 產生關閉函數: 重複呼叫與重入(執行關閉動作途中, 使用者之回呼再呼叫)皆回傳同一個Promise, 關閉動作只執行一次
//故須先建立並記下Promise, 才執行關閉動作; closeCore為關閉動作, 須為async函數(其拋錯成為所回傳Promise之reject), 於首次呼叫當下即開始執行
function genClose(closeCore) {
    let pm = null
    return function() {
        if (pm === null) {
            let settle = null
            pm = new Promise(function(resolve) {
                settle = resolve
            })
            settle(closeCore())
        }
        return pm
    }
}


export default genClose
