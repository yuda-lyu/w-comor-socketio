//packField, 組出一則訊息之JSON: 於base之後加上鍵key與其值v; v只序列化一次(其toJSON只執行一次), 故所判定者即所送出者
//v經序列化後消失(函數、Symbol、toJSON回傳undefined者)或無法序列化(BigInt、循環參照、toJSON拋錯者)皆回傳null, 永不拋錯
function packField(base, key, v) {
    try {
        let s = JSON.stringify({ [key]: v })
        if (s !== '{}') {
            let b = JSON.stringify(base)
            return b === '{}' ? s : `${b.slice(0, -1)},${s.slice(1)}`
        }
    }
    catch (err) {
        //視同消失
    }
    return null
}


export default packField
