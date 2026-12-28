// 分包结构测试 —— 不开模拟器，纯读源码 + 磁盘校验。
//
// 为什么要有这个文件
// ==================
// 分包这件事的坑全部属于「配错了不报错，只在运行时某个页面白屏」：
//
//   1. 页面没下沉（还留在主包 pages 里）-> 分包白做，主包体积一点没降
//   2. 相对路径层级没跟着目录深度改 -> 运行时 `can not find module : , require args is ../../../config/settings`
//      注意报错里模块名是**空**的，只看报错完全看不出是层级写错
//   3. 绝对路径没改（还是 /pages/xxx）-> 点进去「页面不存在」
//   4. tabBar 页被下沉 -> 启动直接报错
//   5. 分享 path 忘了改 -> 自己手机点得通，**别人点分享卡片进来是白的**，
//      而且只在真机上暴露，模拟器测不出来
//
// 2026-12-04 这一轮真踩了第 2 条：把 `subpackages/notice/notice/` 压平成
// `subpackages/notice/`，深度从 3 层变 2 层，但批量替换时按 3 层写了 `../../../`，
// 于是公告列表页打开是纯白 + tabBar 正常，控制台报 `require args is ../../../config/settings`。
//
// 第 5 条是本文件最重要的价值：模拟器永远发现不了，只能靠静态断言。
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

function exists(file) {
    try {
        return fs.statSync(path.join(ROOT, file)).isFile()
    } catch (e) {
        return false
    }
}

// 去掉注释再断言：注释里会解释「为什么不能写成 /pages/xxx」，
// 直接正则整段源码会把解释本身命中，得到假阳性。
function stripComments(src) {
    return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
}

function walkJs(dir, out) {
    out = out || []
    const abs = path.join(ROOT, dir)
    if (!fs.existsSync(abs)) return out
    fs.readdirSync(abs, { withFileTypes: true }).forEach((e) => {
        const rel = path.posix.join(dir, e.name)
        if (e.isDirectory()) walkJs(rel, out)
        else if (e.name.endsWith('.js')) out.push(rel)
    })
    return out
}

const APP = JSON.parse(read('app.json'))
const SUBS = APP.subPackages || APP.subpackages || []

// 主包必须保留的页面：tabBar 三页 + login（所有页都会跳它）
const MAIN_KEEP = [
    'pages/index/index',
    'pages/my/my',
    'pages/activity/activity',
    'pages/login/login'
]

// ================================================== ① 主包只剩该留的
console.log('\n① 主包 pages 只保留 tabBar 三页 + login')
{
    MAIN_KEEP.forEach((p) => {
        ok(APP.pages.indexOf(p) >= 0, `主包保留 ${p}`)
    })

    const extra = APP.pages.filter((p) => MAIN_KEEP.indexOf(p) < 0)
    eq(extra, [], '主包里没有多余页面（多一条就少省一点体积）')

    // tabBar 的 pagePath 必须在主包 pages 里，否则启动就崩
    APP.tabBar.list.forEach((t) => {
        ok(APP.pages.indexOf(t.pagePath) >= 0,
            `tabBar 的 ${t.text}（${t.pagePath}）在主包 pages 里`)
    })
}

// ================================================== ② 分包配置与磁盘一致
console.log('\n② 每个分包声明的页面，磁盘上四件套齐全')
{
    ok(SUBS.length > 0, '有 subPackages 配置')

    SUBS.forEach((s) => {
        ok(!!s.root, `分包 root 非空：${s.name || '?'}`)
        ok(!!s.name, `分包有 name（preloadRule 要用）：${s.root}`)
        ok(s.pages && s.pages.length > 0, `分包 ${s.root} 有页面`)

        s.pages.forEach((p) => {
            const full = path.posix.join(s.root, p)
            // 四件套：js/json 必须，wxml 必须；wxss 允许缺（页面可以没样式）
            ;['.js', '.json', '.wxml'].forEach((ext) => {
                ok(exists(full + ext), `存在 ${full}${ext}`)
            })
        })
    })

    // 反向：磁盘上有 .js 但没注册 -> 不会被编译进任何包（看着能用其实是死的）
    //
    // 只把「页面」算进来：页面有四件套（有同名 .wxml），而分包里的
    // 纯工具文件（如 subpackages/notice/text.js）本来就**不该**注册 —
    // 它是被 require 的模块，不是页面。2026-12-28 把 utils/text.js 下沉成
    // 两个分包各自的 text.js 后，这里曾把它误报成孤儿页面。
    const registered = new Set(APP.pages)
    SUBS.forEach((s) => s.pages.forEach((p) => registered.add(path.posix.join(s.root, p))))

    const diskPages = walkJs('pages')
        .concat(walkJs('subpackages'))
        .filter((f) => exists(f.replace(/\.js$/, '.wxml')))
        .map((f) => f.replace(/\.js$/, ''))

    // 分包内的自定义组件与页面都有 WXML。组件必须由页面引用，不能注册成页面。
    const referenced = new Set()
    for (const page of registered) {
        const components = JSON.parse(read(page + '.json')).usingComponents || {}
        for (const ref of Object.values(components)) {
            if (ref.startsWith('.')) referenced.add(path.posix.join(path.posix.dirname(page), ref))
        }
    }
    const unregistered = diskPages.filter((p) => {
        if (registered.has(p)) return false
        return !referenced.has(p) || !exists(p + '.json') || JSON.parse(read(p + '.json')).component !== true
    })
    eq(unregistered, [], '磁盘上每个页面 js 都已注册（没有漏注册的孤儿页面）')
}

// ================================================== ③ 相对路径层级正确
console.log('\n③ 相对引用能真实解析到文件（本轮的坑）')
{
    // 这条是本轮踩坑的直接产物。
    // 报错长这样：`can not find module : , require args is ../../../config/settings`
    // 模块名是空的，堆栈里全是 WASubContext，肉眼完全看不出是层级写错。
    // 静态算一遍「从该文件往上几层能到项目根」，比运行时排查快得多。
    const files = walkJs('pages')
        .concat(walkJs('subpackages'))
        .concat(walkJs('utils'))
        .concat(walkJs('components'))
        .concat(walkJs('config'))

    const bad = []
    files.forEach((f) => {
        const src = stripComments(read(f))
        const dir = path.posix.dirname(f)
        const re = /(?:from\s+|require\(\s*)['"](\.[^'"]+)['"]/g
        let m
        while ((m = re.exec(src))) {
            const spec = m[1]
            const target = path.posix.normalize(path.posix.join(dir, spec))
            const cands = [
                target,
                target + '.js',
                target + '.json',
                target + '/index.js'
            ]
            const hit = cands.some((c) => exists(c))
            if (!hit) bad.push(f + '  ->  ' + spec)
        }
    })

    eq(bad, [], '所有相对引用都能解析（解析不了的在运行时白屏）')

    // 单独钉住公告两页：压平目录后它们是 2 层深度
    ;['subpackages/notice/list.js', 'subpackages/notice/detail.js'].forEach((f) => {
        const src = stripComments(read(f))
        ok(/from '\.\.\/\.\.\//.test(src),
            `${f} 用 ../../ 引用（它在 subpackages/notice/ 下，只有 2 层）`)
        ok(/from '\.\.\/\.\.\/\.\.\//.test(src) === false,
            `${f} 没有多写一层 ../（写 3 层会跳出项目根）`)
    })

    // 教务/课程分包是 3 层
    ;['subpackages/teach/schedule/schedule.js',
      'subpackages/course/courses/courses.js'].forEach((f) => {
        const src = stripComments(read(f))
        ok(/from '\.\.\/\.\.\/\.\.\//.test(src),
            `${f} 用 ../../../ 引用（它在 subpackages/xxx/yyy/ 下，是 3 层）`)
    })
}

// ================================================== ④ 绝对路径全部指向新位置
console.log('\n④ 跳转与分享的绝对路径都用分包路径')
{
    const files = walkJs('pages')
        .concat(walkJs('subpackages'))
        .concat(walkJs('utils'))
        .concat(walkJs('config'))

    // 旧路径 -> 新路径的映射。左边任何一个出现在源码里都是错的。
    const MOVED = [
        ['/pages/schedule/schedule', '/subpackages/teach/schedule/schedule'],
        ['/pages/hours/hours', '/subpackages/teach/hours/hours'],
        ['/pages/records/records', '/subpackages/teach/records/records'],
        ['/pages/leave/leave', '/subpackages/teach/leave/leave'],
        ['/pages/leave/records', '/subpackages/teach/leave/records'],
        ['/pages/courses/courses', '/subpackages/course/courses/courses'],
        ['/pages/courses/detail', '/subpackages/course/courses/detail'],
        ['/pages/notice/list', '/subpackages/notice/list'],
        ['/pages/notice/detail', '/subpackages/notice/detail']
    ]

    const stale = []
    files.forEach((f) => {
        const src = stripComments(read(f))
        MOVED.forEach((pair) => {
            // 右边界不能只写 \b：`/pages/leave/leave` 是 `/pages/leave/records` 的前缀，
            // 不限制右边界会互相误判。
            const re = new RegExp(pair[0].replace(/\//g, '\\/') + "(?=['\"?\\s]|$)", 'g')
            if (re.test(src)) stale.push(f + ' 残留 ' + pair[0])
        })
    })

    eq(stale, [], '没有任何地方还引用旧的 /pages/xxx 分包路径')

    // 反向：新路径必须真的出现过，否则「全改成新的」这条可能因为替换没执行而假绿
    const all = files.map((f) => stripComments(read(f))).join('\n')
    MOVED.forEach((pair) => {
        ok(all.indexOf(pair[1]) >= 0, `源码里确实在用 ${pair[1]}`)
    })
}

// ================================================== ⑤ 分享 path 必须是分包路径
console.log('\n⑤ 分享 path 与真实路径一致（模拟器测不出来）')
{
    // 分享 path 写错的后果：自己手机点得通（因为在页面里 navigate），
    // 但别人点分享卡片进来是空白页 —— 而且只在真机上暴露。
    // 只列真的有分享函数、且 path 指向分包页的地方。
    // 列表页（courses.js / notice/list.js）本身不带 onShareAppMessage ——
    // 分享入口在详情页，别把它们也列进来（列表页的 path 只作为「返回/分享到列表」出现）。
    const SHARE = [
        ['subpackages/course/courses/detail.js', '/subpackages/course/courses/detail?id='],
        ['subpackages/course/courses/detail.js', '/subpackages/course/courses/courses'],
        ['subpackages/notice/detail.js', '/subpackages/notice/detail?id='],
        ['subpackages/notice/detail.js', '/subpackages/notice/list'],
        ['pages/activity/activity.js', '/subpackages/teach/schedule/schedule?from=menu'],
        ['pages/activity/activity.js', '/subpackages/teach/records/records?from=menu'],
        ['pages/activity/activity.js', '/subpackages/teach/leave/records?from=menu'],
        ['pages/activity/activity.js', '/subpackages/teach/hours/hours?from=menu']
    ]

    SHARE.forEach((pair) => {
        const src = stripComments(read(pair[0]))
        ok(src.indexOf(pair[1]) >= 0, `${pair[0]} 里出现 ${pair[1]}`)
    })

    // 所有 onShareAppMessage 的 path 都必须以 / 开头（相对路径在小程序里不合法）
    walkJs('pages').concat(walkJs('subpackages')).forEach((f) => {
        const src = stripComments(read(f))
        if (src.indexOf('onShareAppMessage') < 0) return
        const re = /path:\s*'([^']+)'/g
        let m
        while ((m = re.exec(src))) {
            ok(m[1].charAt(0) === '/', `${f} 的分享 path 以 / 开头：${m[1].slice(0, 40)}`)
        }
    })
}

// ================================================== ⑥ 组件声明精简了
console.log('\n⑥ tdesign 只声明真正用到的组件')
{
    // 声明了但没用到的组件，在 ignoreUploadUnusedFiles 下虽然不占体积，
    // 但会触发「全局自定义组件影响按需注入」的性能告警，
    // 而且让人误以为项目在用 t-cell / t-grid 这些。
    const declared = Object.keys(APP.usingComponents || {})

    // 全项目（页面 + 组件）里真实出现的 t-xxx 标签
    const used = new Set()
    walkJs('pages').concat(walkJs('subpackages')).forEach((f) => {
        const wxml = f.replace(/\.js$/, '.wxml')
        if (!exists(wxml)) return
        const src = read(wxml)
        const re = /<(t-[a-z-]+)/g
        let m
        while ((m = re.exec(src))) used.add(m[1])
    })

    declared.forEach((c) => {
        ok(used.has(c), `声明的 ${c} 确实在用（不用就该删）`)
    })

    // 反向：WXML 里用到的 t-xxx 必须已声明，否则渲染成空白（不报错）
    Array.from(used).forEach((tag) => {
        const everywhere = declared.indexOf(tag) >= 0 ||
            walkJs('pages').concat(walkJs('subpackages')).some((f) => {
                const json = f.replace(/\.js$/, '.json')
                if (!exists(json)) return false
                const cfg = JSON.parse(read(json))
                return !!(cfg.usingComponents && cfg.usingComponents[tag])
            })
        ok(everywhere, `WXML 用到的 ${tag} 在 app.json 或页面 json 里声明了`)
    })
}

// ================================================== ⑦ preloadRule 合法
console.log('\n⑦ preloadRule 只引用存在的分包名')
{
    const rule = APP.preloadRule || {}
    const names = SUBS.map((s) => s.name)

    // 必须先断言「规则真的存在」。
    // 2026-12-04 踩过：写整块 app.json 时把 preloadRule 弄丢了，
    // 而这个测试当时是遍历 Object.keys(rule) —— 空对象遍历 0 次，
    // 于是「一条都没检查」却显示全绿。测试漏检比没测试更危险。
    ok(Object.keys(rule).length > 0,
        'preloadRule 不是空对象（丢了的话下面一圈断言会假绿）')

    Object.keys(rule).forEach((trigger) => {
        // 触发页必须在主包（分包页配 preloadRule 没意义）
        ok(APP.pages.indexOf(trigger) >= 0,
            `preloadRule 的触发页 ${trigger} 在主包`)

        const packs = rule[trigger].packages || []
        packs.forEach((p) => {
            ok(names.indexOf(p) >= 0,
                `${trigger} 预载的 ${p} 是已声明的分包名`)
        })

        const net = rule[trigger].network
        ok(net === 'all' || net === 'wifi',
            `${trigger} 的 network 是 all 或 wifi（实际 ${net}）`)
    })
}

// ================================================== ⑧ 主包没有「只被分包用」的 JS
console.log('\n⑧ 主包内不存在仅被分包使用的 JS（微信代码质量规则）')
{
    // 2026-12-28：开发者工具「代码质量」报
    //   「主包内不应存在主包未使用的 JS 文件：utils/text.js」
    // 原因是 utils/text.js 只有课程详情和公告详情两个分包页在 require，
    // 主包自己一处都没引用。它明明只占 1.5KB，但规则不管体积大小。
    //
    // 微信官方给的处理方式：把这类 JS 拆到对应的分包里。
    // 分包之间不能互相引用，所以两个分包各放一份（见 ⑧-b 的两份一致）。
    //
    // 这里把这条规则静态复现出来：算「主包 JS 只被分包引用、主包零引用」的集合，
    // 必须为空 —— 以后再把什么工具随手放进主包，这里会直接报。

    // 主包 JS：app.js + pages/ + components/ + utils/ + config/
    // （miniprogram_npm 是组件库，不算 —— 它由 usingComponents 引用）
    const mainJs = ['app.js']
        .concat(walkJs('pages'))
        .concat(walkJs('components'))
        .concat(walkJs('utils'))
        .concat(walkJs('config'))

    const subJs = walkJs('subpackages')

    // 收集「谁 require 了谁」。相对路径按各自目录解析成仓库相对路径。
    function collectRefs(fromFiles) {
        const map = {}   // target -> [from...]
        fromFiles.forEach((f) => {
            const src = stripComments(read(f))
            const dir = path.posix.dirname(f)
            const re = /(?:from\s+|require\(\s*)['"](\.[^'"]+)['"]/g
            let m
            while ((m = re.exec(src))) {
                const t = path.posix.normalize(path.posix.join(dir, m[1]))
                const cands = [t, t + '.js', t + '/index.js']
                const hit = cands.find((c) => exists(c))
                if (!hit) continue
                ;(map[hit] = map[hit] || []).push(f)
            }
        })
        return map
    }

    const refsBySub = collectRefs(subJs)
    const refsByMain = collectRefs(mainJs)

    // 主包 JS 里：被分包引用、但主包内没有任何引用的
    const onlyUsedBySub = mainJs.filter((f) =>
        (refsBySub[f] && refsBySub[f].length > 0) &&
        !(refsByMain[f] && refsByMain[f].length > 0)
    )

    // 先断言「确实扫到了东西」—— 防止 walkJs 或正则写错导致空集假绿
    ok(mainJs.length > 10, `扫到主包 JS ${mainJs.length} 个（> 10）`)
    ok(subJs.length > 5, `扫到分包 JS ${subJs.length} 个（> 5）`)

    eq(onlyUsedBySub, [],
        '主包里没有「只被分包引用、主包零引用」的 JS（会被代码质量判未通过）')

    // 反向：确认上面这套检测真能抓到问题 —— 若 utils/text.js 还在主包，必须被列出
    // （这条用「假设它还在」的方式验证：utils/text.js 现在应该不存在了）
    ok(!exists('utils/text.js'),
        'utils/text.js 已从主包删除（下沉到两个分包）')

    // ---- ⑧-b 两个分包里的副本必须逐字一致 ----
    //
    // 分包之间不能互相引用，所以课程详情和公告详情各自带一份 toParagraphs。
    // 改了一份忘了另一份 → 两个页面同一段文案分段不同，而且测试若只测一份
    // 照样全绿。所以直接比对两文件字节，必须完全相同。
    const courseText = read('subpackages/course/courses/text.js')
    const noticeText = read('subpackages/notice/text.js')
    eq(courseText, noticeText,
        'subpackages/course/courses/text.js 与 subpackages/notice/text.js 逐字相同')

    // 两份都要有真正的函数与导出（防止有人把其中一份改成空文件而比对仍相等）
    ;['subpackages/course/courses/text.js', 'subpackages/notice/text.js'].forEach((f) => {
        const src = read(f)
        ok(/function toParagraphs\(text\)\s*\{/.test(src), `${f} 定义了 toParagraphs`)
        ok(/module\.exports\s*=\s*\{[\s\S]*?toParagraphs/.test(src), `${f} 导出了 toParagraphs`)
    })

    // 两个详情页都必须 require 本分包的 ./text（不能还指着主包）
    ;['subpackages/course/courses/detail.js', 'subpackages/notice/detail.js'].forEach((f) => {
        const src = stripComments(read(f))
        ok(/require\('\.\/text'\)/.test(src), `${f} 用 require('./text') 引用分段工具`)
        ok(/utils\/text/.test(src) === false, `${f} 不再引用主包 utils/text`)
    })
}

// ============================================ 结果
console.log('')
console.log(`通过 ${pass} 项，失败 ${fail} 项`)
process.exit(fail === 0 ? 0 : 1)
