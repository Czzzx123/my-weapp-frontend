// 首页「上课日常」曝光埋点行为测试 —— 不开模拟器，用假 wx 跑真函数。
//
// 为什么要有这个文件
// ==================
// 2026-12-28 报过一个只出现在 console 的错误：
//
//   Error: MiniProgramError
//   "observe" call can be only called once in IntersectionObserver
//       at pages/index/index.js:270
//
// 根因：微信的 IntersectionObserver 在 observeAll 默认 false 时，
// **一个实例只能 observe 一次**。原代码是
//
//   var observer = wx.createIntersectionObserver(that, {...})
//   pending.forEach(function (x) {
//       observer.observe('.daily-card-' + x.id, ...)   // 第 2 张卡就抛
//   })
//
// 后果不是「少报几张」：异常把 forEach 打断，首屏 6 条时第 2 条起
// 连观察都没挂上 —— 曝光埋点等于只报了 1 条，界面上却完全正常。
// 这种错只有 console 里那一行红字会提示，页面看不出任何异常。
//
// 所以这里不写正则断言，而是**把页面里的 reportDailyExpose 原函数抽出来**，
// 喂一个会按微信语义「第二次 observe 就抛」的假 wx 跑一遍。
// 这样以后谁再把 observer 建到 forEach 外面，测试会当场炸。
//
// 断言覆盖：
//   ① 6 张卡 → 建 6 个 observer，每个只 observe 一次，不抛错
//   ② 每张卡回调里报一次曝光，pos 是全局位置 0..5
//   ③ 报完的 observer 会被 disconnect，且从账上划掉（数组不堆积）
//   ④ 同一批再调一次不会重复建 observer（_exposedIds 挡住了）
//   ⑤ 假 wx 本身自检：同一个 observer 确实 observe 第二次会抛 —— 否则
//      上面的「没抛」是假绿（说明 mock 太宽松，什么都没测到）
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

function ok(cond, label) {
    eq(!!cond, true, label)
}

function read(file) {
    return fs.readFileSync(path.join(ROOT, file), 'utf8')
}

function stripComments(src) {
    return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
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

// 把页面里的 reportDailyExpose(list, mode, startIndex) {...} 抽成独立函数。
// 页面里是对象方法简写，前面补个 function 才能单独跑。
//
// 函数体里用到的两个外部依赖 —— wx（IntersectionObserver 等）与 track（埋点）——
// 在页面里是模块级 / 全局，new Function 编出来的函数没有那个作用域，
// 所以显式当参数传进去，由 makeReportDailyExpose(wx, track) 绑定。
function loadReportDailyExpose() {
    const src = stripComments(read('pages/index/index.js'))
    const fn = sliceFn(src, /reportDailyExpose\(list, mode, startIndex\)\s*\{/)
    const converted = fn.replace(/^reportDailyExpose/, 'function reportDailyExpose')
    return new Function('wx', 'track',
        `${converted}\nreturn function (list, mode, startIndex) {
            return reportDailyExpose.call(this, list, mode, startIndex)
        }`)
}

const makeReportDailyExpose = loadReportDailyExpose()

// 按微信文档复刻的假 IntersectionObserver：
//   * observeAll 默认 false → 一个实例只能 observe 一次，第二次抛同样的错
//   * observe(targetSelector, cb) 记下回调，测试里手动喂 intersectionRatio
//   * disconnect 会 mark，方便断言「报完就断开」
function makeFakeWx() {
    const state = { observers: [], pendingDispatch: [] }
    function createIntersectionObserver(component, options) {
        const opts = options || {}
        const inst = {
            observeAll: !!opts.observeAll,
            thresholds: opts.thresholds,
            relatives: [],
            observes: [],
            disconnected: false
        }
        inst.relativeToViewport = function (margins) {
            inst.relatives.push(margins)
            return inst
        }
        inst.observe = function (selector, cb) {
            if (!inst.observeAll && inst.observes.length >= 1) {
                // 微信原始报错就是这句
                throw new Error('"observe" call can be only called once in IntersectionObserver')
            }
            inst.observes.push({ selector: selector, cb: cb })
        }
        inst.disconnect = function () {
            inst.disconnected = true
        }
        state.observers.push(inst)
        return inst
    }
    return { state, createIntersectionObserver }
}

function runReport(list, mode, startIndex) {
    const fake = makeFakeWx()
    const events = []
    const wx = {
        createIntersectionObserver: fake.createIntersectionObserver,
        // 页面里等渲染完成用的是 wx.nextTick；测试里直接同步执行，
        // 不然断言要挂在异步回调上。
        nextTick: function (cb) { cb() }
    }
    const track = function (name, payload) { events.push({ name: name, payload: payload }) }
    const report = makeReportDailyExpose(wx, track)
    const page = { _exposedIds: {}, _exposeObservers: [] }
    let error = null
    try {
        report.call(page, list, mode, startIndex)
    } catch (e) {
        error = e
    }
    return { fake, events, page, error, wx, track, report }
}

const LIST = [1, 2, 3, 4, 5, 6].map(function (id) {
    return { id: id, title: '动态 ' + id }
})

// ------------------------------------------------------------ ① 不再抛错
console.log('\n① 6 张卡一次观察：不抛错、每个 observer 只 observe 一次')
{
    const r = runReport(LIST, 'api', 0)

    eq(r.error, null, 'reportDailyExpose 不抛错（原来第 2 张卡就抛 observe 只能调一次）')
    eq(r.fake.state.observers.length, 6, '6 张卡建了 6 个 observer（一张一个）')
    eq(r.fake.state.observers.map(function (o) { return o.observes.length }),
        [1, 1, 1, 1, 1, 1], '每个 observer 只 observe 了一次')
    eq(r.fake.state.observers.map(function (o) { return o.observes[0].selector }),
        LIST.map(function (d) { return '.daily-card-' + d.id }),
        '选择器按卡片 id 一一对应')
    ok(r.fake.state.observers.every(function (o) { return o.thresholds[0] === 0 }),
        '阈值仍是 0（露出一像素就算看见）')
    ok(r.fake.state.observers.every(function (o) { return o.relatives.length === 1 }),
        '相对视口设了一次（relativeToViewport）')
}

// ------------------------------------------------------------ ② 曝光上报
console.log('\n② 回调触发后按「真进屏幕」上报')
{
    const r = runReport(LIST, 'api', 0)

    // 先喂一个「没相交」的回调：不该报，也不该断开
    r.fake.state.observers[0].observes[0].cb({ intersectionRatio: 0 })
    eq(r.events.length, 0, 'intersectionRatio <= 0 不上报（页面底部之外的卡不算看见）')
    eq(r.fake.state.observers[0].disconnected, false,
        '没真正曝光时不断开（等它滑进屏幕）')

    // 再喂 6 次「已相交」
    r.fake.state.observers.forEach(function (o) {
        o.observes[0].cb({ intersectionRatio: 0.2 })
    })

    eq(r.events.length, 6, '6 张卡各上报一次曝光')
    eq(r.events.map(function (e) { return e.name }),
        Array(6).fill('daily_card_expose'), '事件名都是 daily_card_expose')
    eq(r.events.map(function (e) { return e.payload.pos }), [0, 1, 2, 3, 4, 5],
        'pos 是全局位置 0..5（漏斗里能看出第几条曝光多）')
    eq(r.events.map(function (e) { return e.payload.mode }),
        Array(6).fill('api'), 'mode 原样透传（api / fallback 归因分开）')

    // 已报过的卡再来一次回调：不能重复报
    r.fake.state.observers.forEach(function (o) { o.observes[0].cb({ intersectionRatio: 0.8 }) })
    eq(r.events.length, 6, '同一张卡不会重复上报（_exposedIds 去重）')
}

// --------------------------------------------------- ③ 报完就断开 + 清理
console.log('\n③ 报完的 observer 断开并从账上划掉（长列表不堆积）')
{
    const r = runReport(LIST, 'api', 0)
    r.fake.state.observers.forEach(function (o) {
        o.observes[0].cb({ intersectionRatio: 0.5 })
    })

    ok(r.fake.state.observers.every(function (o) { return o.disconnected === true }),
        '6 个 observer 全部 disconnect（省资源，但只在真报完后才断）')
    eq(r.page._exposeObservers.length, 0,
        '_exposeObservers 清空：一张一个后不划掉的话会随翻页堆到几百个')
    eq(Object.keys(r.page._exposedIds).sort(), ['1', '2', '3', '4', '5', '6'],
        '_exposedIds 记下全部 6 个 id（翻回来不再报）')
}

// ------------------------------------------------------------ ④ 幂等
console.log('\n④ 同一批数据再跑一次：不重复建 observer')
{
    const r = runReport(LIST, 'api', 0)
    r.fake.state.observers.forEach(function (o) {
        o.observes[0].cb({ intersectionRatio: 0.5 })
    })
    const before = r.fake.state.observers.length
    const eventsBefore = r.events.length

    // 直接再调一次（模拟同一条列表又触发了一次 reportDailyExpose）
    r.report.call(r.page, LIST, 'api', 0)

    eq(r.fake.state.observers.length, before,
        '全部已曝光时直接 return，不新建 observer')
    eq(r.events.length, eventsBefore, '不重复上报')
}

// ------------------------------------------------- ⑤ 翻页只观察新来的卡
console.log('\n⑤ 触底追加：只观察新增的那几条')
{
    const r = runReport(LIST, 'api', 0)
    r.fake.state.observers.forEach(function (o) {
        o.observes[0].cb({ intersectionRatio: 0.5 })
    })
    const before = r.fake.state.observers.length

    const merged = LIST.concat([7, 8].map(function (id) {
        return { id: id, title: '动态 ' + id }
    }))
    r.report.call(r.page, merged, 'api', 6)

    const added = r.fake.state.observers.slice(before)
    eq(added.length, 2, '只给新加的 2 张卡建 observer（旧卡不再观察）')
    eq(added.map(function (o) { return o.observes[0].selector }),
        ['.daily-card-7', '.daily-card-8'], '选择器是新增的两张卡')

    // pos 是回调触发时才算的，所以先让新增两张「进入屏幕」
    added.forEach(function (o) {
        o.observes[0].cb({ intersectionRatio: 0.3 })
    })
    eq(r.events.map(function (e) { return e.payload.pos }).slice(-2), [6, 7],
        '新增卡的 pos 接着全局位置 6、7')
}

// -------------------------------------------- ⑥ 假 wx 自检（防假绿）
console.log('\n⑥ 假 wx 自检：同一个 observer observe 两次确实会抛')
{
    const fake = makeFakeWx()
    const o = fake.createIntersectionObserver({}, { thresholds: [0] })
    o.observe('.a', function () { })
    let threw = ''
    try {
        o.observe('.b', function () { })
    } catch (e) {
        threw = e.message
    }
    ok(/"observe" call can be only called once/.test(threw),
        '假 wx 按微信语义抛同样的错（说明上面「没抛」不是假绿）')

    // observeAll: true 时允许 observe 多次 —— 那就是另一条合法路子
    const o2 = fake.createIntersectionObserver({}, { observeAll: true })
    o2.observe('.a', function () { })
    let threw2 = ''
    try { o2.observe('.b', function () { }) } catch (e) { threw2 = e.message }
    eq(threw2, '', 'observeAll: true 时允许多次 observe（合法替代方案）')
}

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`)
process.exit(fail ? 1 : 0)
