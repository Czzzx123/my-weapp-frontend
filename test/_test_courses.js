// 课程页纯函数测试 —— 不开模拟器，只跑算法。
//
// 覆盖四件事：
//   ① toneOf / initialOf：无封面时的兜底取值是否稳定
//   ② toParagraphs：后台正文的分段规则
//   ③ 三处（首页 / 列表 / 详情）的配色规则必须一致
//   ④ 现有 6 门课不能撞色 —— 这条是回归测试：
//      第一版按 id 取模，6 门课只落到 3 种颜色且有两对撞色
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')

let pass = 0
let fail = 0

function eq(actual, expect, label) {
    const a = JSON.stringify(actual)
    const e = JSON.stringify(expect)
    if (a === e) {
        pass++
        console.log(`  ok   ${label}`)
    } else {
        fail++
        console.log(`  FAIL ${label}\n       实际 ${a}\n       期望 ${e}`)
    }
}

// 从源码里切出「从 startPattern 开始、到括号配对结束」的一段
function sliceFn(src, startPattern) {
    const m = src.match(startPattern)
    if (!m) throw new Error('未找到 ' + startPattern)
    let i = src.indexOf('{', m.index)
    let depth = 0
    for (let p = i; p < src.length; p++) {
        if (src[p] === '{') depth++
        else if (src[p] === '}') {
            depth--
            if (depth === 0) return src.slice(m.index, p + 1)
        }
    }
    throw new Error('括号不配对: ' + startPattern)
}

function read(file) {
    return fs.readFileSync(path.join(ROOT, file), 'utf8')
}

// 把某个文件的「配色三件套」（COVER_TONES + hashOf + toneOf）取出来
function loadTone(file) {
    const src = read(file)
    const tones = src.match(/var COVER_TONES = \[[\s\S]*?\]/)[0]
    const hash = src.includes('function hashOf')
        ? sliceFn(src, /function hashOf\(text\)\s*\{/)
        : ''
    const tone = sliceFn(src, /function toneOf\(name\)\s*\{/)
    return new Function(
        `${tones}\n${hash}\n${tone}\nreturn {toneOf, COVER_TONES}`
    )()
}

const REAL_COURSES = [
    'Python编程', 'Scratch创意', '无人机基础',
    '机器人搭建', 'C++信息学奥赛', '科学实验'
]

// ---------------------------------------------------------------- ① 兜底取值
console.log('\n① toneOf / initialOf')
{
    const src = read('subpackages/course/courses/courses.js')
    const tones = src.match(/var COVER_TONES = \[[\s\S]*?\]/)[0]
    const hash = sliceFn(src, /function hashOf\(text\)\s*\{/)
    const tone = sliceFn(src, /function toneOf\(name\)\s*\{/)
    const init = sliceFn(src, /function initialOf\(name\)\s*\{/)
    const ctx = new Function(
        `${tones}\n${hash}\n${tone}\n${init}
         return {toneOf, initialOf}`
    )()
    const { toneOf, initialOf } = ctx

    eq(toneOf('Python编程'), toneOf('Python编程'), 'toneOf 稳定（同名同色）')
    eq(toneOf(''), 'tone-blue', 'toneOf 空名退回第一种配色')
    eq(toneOf(null), 'tone-blue', 'toneOf null 不抛错')
    eq(toneOf(undefined), 'tone-blue', 'toneOf undefined 不抛错')
    // 负数下标的经典陷阱：hash 做了 >>> 0，结果必在 [0,3]
    REAL_COURSES.forEach((n) => {
        const t = toneOf(n)
        if (!t || t.indexOf('tone-') !== 0) {
            fail++
            console.log(`  FAIL toneOf(${n}) 得到了非法类名 ${JSON.stringify(t)}`)
        }
    })
    eq(REAL_COURSES.every((n) => toneOf(n).indexOf('tone-') === 0), true,
        'toneOf 对 6 门真实课名都返回合法类名')

    eq(initialOf('Python编程'), 'P', 'initialOf 取首字符')
    eq(initialOf('无人机基础'), '无', 'initialOf 取首个汉字')
    eq(initialOf('  Scratch创意  '), 'S', 'initialOf 先去空白')
    eq(initialOf(''), '?', 'initialOf 空串给 ?')
    eq(initialOf(null), '?', 'initialOf null 给 ?')
}

// ---------------------------------------------------------------- ② 分段
console.log('\n② toParagraphs')
{
    // 2026-12-03 这个函数从 courses/detail.js 抽到了 utils/text.js（公告详情也要用）。
    // 2026-12-28 按分包下沉：主包那份删掉，两个分包各一份（text.js）——
    // 主包零引用会被微信「代码质量」判成「主包未使用的 JS 文件」。
    // 这里从课程分包那份读来测逻辑，引用关系与两份一致性在
    // _test_subpackage.js 里钉。
    const utilSrc = read('subpackages/course/courses/text.js')
    const toParagraphs = new Function(
        sliceFn(utilSrc, /function toParagraphs\(text\)\s*\{/) +
        '\nreturn toParagraphs'
    )()

    eq(toParagraphs(''), [], '空串 -> 无段落')
    eq(toParagraphs('   \n  \n '), [], '全空白 -> 无段落')
    eq(toParagraphs(null), [], 'null -> 无段落')
    eq(toParagraphs('只有一段'), ['只有一段'], '单段')
    eq(toParagraphs('第一段\n\n第二段'), ['第一段', '第二段'], '空行分段')
    eq(toParagraphs('第一段\n\n\n第二段'), ['第一段', '第二段'],
        '多个连续空行也只分一段')
    eq(toParagraphs('第一段\r\n\r\n第二段'), ['第一段', '第二段'],
        'Windows 换行符也能分')
    eq(toParagraphs('第一行\n第二行'), ['第一行 第二行'], '段内单换行变空格')
    eq(toParagraphs('  前后有空格  '), ['前后有空格'], '段首尾空白去掉')

    // —— 引用关系：两个详情页都走各自分包的 text.js（不再从主包 utils 引）
    const coursesDetail = read('subpackages/course/courses/detail.js')
    const noticeDetail = read('subpackages/notice/detail.js')
    eq(/require\('\.\/text'\)/.test(coursesDetail), true,
        '课程详情页从本分包 ./text 引用 toParagraphs')
    eq(/require\('\.\/text'\)/.test(noticeDetail), true,
        '公告详情页从本分包 ./text 引用 toParagraphs')
    eq(/utils\/text/.test(coursesDetail), false,
        '课程详情页不再引用主包 utils/text（已下沉）')
    eq(/utils\/text/.test(noticeDetail), false,
        '公告详情页不再引用主包 utils/text（已下沉）')
    eq(/function toParagraphs/.test(coursesDetail), false,
        '课程详情页里没有第二份 toParagraphs 定义')
}

// ------------------------------------------------------- ③ 三处规则一致
console.log('\n③ 首页 / 列表 / 详情 的配色规则一致')
{
    const a = loadTone('pages/index/index.js')
    const b = loadTone('subpackages/course/courses/courses.js')
    const c = loadTone('subpackages/course/courses/detail.js')

    eq(a.COVER_TONES, b.COVER_TONES, '首页与列表的配色表相同')
    eq(b.COVER_TONES, c.COVER_TONES, '列表与详情的配色表相同')

    const probe = REAL_COURSES.concat(['', 'x', '测试课程名字很长很长'])
    eq(
        probe.map((n) => a.toneOf(n)),
        probe.map((n) => b.toneOf(n)),
        '首页与列表 toneOf 输出一致'
    )
    eq(
        probe.map((n) => b.toneOf(n)),
        probe.map((n) => c.toneOf(n)),
        '列表与详情 toneOf 输出一致'
    )
}

// --------------------------------------------------- ④ 真实课名不撞色
console.log('\n④ 现有 6 门课不撞色（按 id 取模时会撞，这条防回归）')
{
    const { toneOf, COVER_TONES } = loadTone('subpackages/course/courses/courses.js')
    const used = REAL_COURSES.map((n) => toneOf(n))
    const distinct = new Set(used).size

    console.log('       分配:', REAL_COURSES.map(
        (n, i) => `${n}=${used[i].replace('tone-', '')}`).join('  '))
    // 4 种颜色、6 门课，按抽屉原理必然有 2 对撞色；但只要不是
    // 「6 门只用到 3 种」就不算退化。这里要求至少用满全部 4 种。
    eq(distinct, COVER_TONES.length,
        `6 门课用满全部 ${COVER_TONES.length} 种配色（实际 ${distinct} 种）`)
}


// ------------------------------------------- ⑤ 首页课程区的 slice 窗口
console.log('\n⑤ 首页「课程」区块：slice 窗口不依赖回调里的 this')
{
    // 踩过的认知错误记在这里，防止再犯：
    //   `[1,2,3].slice(0, undefined)` 返回的是**整个数组**，不是空数组。
    //   （undefined 在这里被当成「不限制」，只有 0 / null / 负数才截断。）
    // 所以「回调里写 this.COURSE_SHOWCASE 拿到 undefined」不会导致空列表，
    // 只是让「最多 6 条」这个上限悄悄失效。
    // 首页当时课程不显示的真实原因是编译缓存 —— 别把两件事混在一起。
    eq([1, 2, 3].slice(0, undefined), [1, 2, 3],
        '（认知纠正）slice(0, undefined) 得到全部，不是空数组')
    eq([1, 2, 3].slice(0, 0), [], 'slice(0, 0) 才是空数组')
    eq([1, 2, 3, 4, 5, 6, 7].slice(0, 6), [1, 2, 3, 4, 5, 6], 'slice(0, 6) 截断到 6 条')

    const src = read('pages/index/index.js')
    const fnBody = sliceFn(src, /fetchCourses\(\)\s*\{/)

    // 去掉注释再断言，否则解释这段坑的注释本身会被正则命中
    const codeOnly = fnBody
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '')

    eq(/var\s+limit\s*=\s*this\.COURSE_SHOWCASE/.test(codeOnly), true,
        '代码里在回调外就把窗口大小取到 limit')
    eq(/slice\(0,\s*limit\)/.test(codeOnly), true,
        'slice 用的是 limit')
    eq(/slice\(0,\s*this\./.test(codeOnly), false,
        '回调里没有直接用 this.xxx 做 slice 参数')
}

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`)
process.exit(fail ? 1 : 0)
