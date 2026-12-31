//規則帳本: sgud/rule/rulebook.md R31: src實際載入之外部套件與package.json之dependencies一致
import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { isBuiltin } from 'module'
import { fileURLToPath } from 'url'
import { parse } from 'acorn'


let ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')


//ALLOW, 列於dependencies而src不載入者, 各附理由
let ALLOW = {
    'engine.io': '下層傳輸由socket.io載入, 列出以定其最低版本(R29)',
    'ws': '下層傳輸由engine.io載入, 列出以定其最低版本(R29)',
}


//specsOf, 一段程式內全部載入之來源(import、export from、import()、require()); 來源不是字串常值者為null
function specsOf(text) {
    let rs = []
    let read = (o) => rs.push(o && o.type === 'Literal' && typeof o.value === 'string' ? o.value : null)
    let walk = (o) => {
        if (Array.isArray(o)) {
            o.forEach(walk)
            return
        }
        if (o === null || typeof o !== 'object') {
            return
        }
        if (['ImportDeclaration', 'ExportAllDeclaration', 'ImportExpression'].includes(o.type) || (o.type === 'ExportNamedDeclaration' && o.source)) {
            read(o.source)
        }
        if (o.type === 'CallExpression' && o.callee.type === 'Identifier' && o.callee.name === 'require') {
            read(o.arguments[0])
        }
        Object.values(o).forEach(walk)
    }
    walk(parse(text, { ecmaVersion: 'latest', sourceType: 'module' }))
    return rs
}


//pkgOf, 載入來源之套件名稱, 相對路徑與Node.js內建模組為null
function pkgOf(spec) {
    if (/^[./]/.test(spec) || isBuiltin(spec)) {
        return null
    }
    return spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/')
}


//readJson, 讀取套件之package.json
function readJson(...segs) {
    return JSON.parse(fs.readFileSync(path.join(ROOT, ...segs, 'package.json'), 'utf8'))
}


describe('unit-deps: src實際載入之套件與package.json之dependencies一致', function() {

    let files = fs.readdirSync(path.join(ROOT, 'src'), { recursive: true }).filter((f) => f.endsWith('.mjs'))
    let specs = files.flatMap((f) => specsOf(fs.readFileSync(path.join(ROOT, 'src', f), 'utf8')))
    let used = [...new Set(specs.map((v) => (v === null ? 'not a literal' : pkgOf(v))).filter((v) => v !== null))].sort()
    let deps = readJson().dependencies

    it('掃描看得到各種載入寫法, 不含註解與字串', function() {
        let text = [
            '//import x from "c1"', '/* import x from "c2" */', 'let s = "import x from \'c3\'"',
            'import a from "a1"', 'import "a2/x.js"', 'export * from "@s/a3/y.mjs"', 'export { b } from "a4"', 'export let c = 1',
            'let f = async () => [await import("a5"), require("a6"), import(s)]', 'import fs from "fs"', 'import n from "node:net"', 'import r from "./r.mjs"',
        ].join('\n')
        assert.deepEqual(specsOf(text), ['a1', 'a2/x.js', '@s/a3/y.mjs', 'a4', 'a5', 'a6', null, 'fs', 'node:net', './r.mjs'])
        assert.deepEqual(['a2/x.js', '@s/a3/y.mjs', 'fs', 'node:net', './r.mjs'].map(pkgOf), ['a2', '@s/a3', null, null, null])
        assert.ok(files.length >= 2 && used.includes('wsemi'))
    })

    it('src載入之外部套件皆列於dependencies, 或由所列之自有套件帶入', function() {
        let own = Object.keys(deps).filter((k) => k === 'wsemi' || k.startsWith('w-'))
        let brought = own.flatMap((k) => Object.keys(readJson('node_modules', k).dependencies))
        assert.deepEqual(used.filter((k) => !Object.hasOwn(deps, k) && !brought.includes(k)), [])
    })

    it('dependencies所列者皆由src載入, 下列各附理由者除外', function() {
        assert.deepEqual(Object.keys(deps).filter((k) => !used.includes(k)).sort(), Object.keys(ALLOW).sort())
    })

})
