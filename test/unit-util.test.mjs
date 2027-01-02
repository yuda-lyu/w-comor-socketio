//兩端共用之函數(src/util): 網址路徑之檢查, 不起任何連線
//規則帳本: sgud/rule/rulebook.md
import assert from 'assert/strict'
import isUrlPath from '../src/util/isUrlPath.mjs'


describe('unit-util', function() {


    describe('isUrlPath', function() {

        it('以/起首且與解析後之路徑逐字相同者為true', function() {
            for (let v of ['/', '/a', '/a/', '/a/b/', '//a', '/a//b', '/a.b', '/...', '/a%20b', '/%E4%B8%AD', '/a-_~!$&()*+,;=:@b', '/a|b', '/a\'b', '/a[b]']) {
                assert.equal(isUrlPath(v), true, v)
            }
        })

        it('不是字串、不以/起首、含?、#、空白、控制字元、反斜線、非ASCII字元、其他須編碼之字元、.與..之路徑段(含其百分比編碼)者為false', function() {
            for (let v of [undefined, null, 1, ['/a'], '', 'a', ' /a', '/a ', '/a b', '/a?b', '/a#b', '/a\tb', '/a\nb', '/a\0b', '/a\\b', '/中', '/é', '/a"b', '/a<b', '/a{b', '/a`b', '/./a', '/a/.', '/../a', '/a/..', '/%2e/a', '/a/%2E%2e']) {
                assert.equal(isUrlPath(v), false, String(v))
            }
        })

    })

})
