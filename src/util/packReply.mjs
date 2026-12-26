import packField from './packField.mjs'


//packReply, 組出一則回覆之JSON, 永不拋錯: rep為{ output, reject }, reject只在函數沒有正常完成時為true, 其output為固定訊息或cvErr之結果
//函數正常完成而其結果經序列化後消失或無法序列化者, 改以can not serialize output失敗; 請求之_id本身無法再序列化(巢狀過深)者改為不帶_id, 使每則請求皆有回覆
function packReply(_id, rep) {
    let fail = { output: { err: 'can not serialize output' }, reject: true }
    if (rep.reject !== true) {
        let s = packField({ _id }, 'output', rep.output)
        if (s !== null) {
            return s
        }
        rep = fail
    }
    try {
        return JSON.stringify({ _id, ...rep })
    }
    catch (err) {
        return JSON.stringify(fail)
    }
}


export default packReply
