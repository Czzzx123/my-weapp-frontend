// 公告页纯函数与「配置接线」测试 —— 不开模拟器。
//
// 为什么要有这个文件
// ==================
// 公告功能有一批「写错了不会报错、只会页面静悄悄不对」的地方：
//
//   - api.notices 键名漏了 -> request 里 url 变 undefined，报错在别的文件里
//   - 页面没进 app.json -> navigateTo 直接失败，控制台只说「页面不存在」
//   - WXSS 少一个 class -> 页面没样式，不报错不警告
//   - 首页公告还取 content 第一行 -> 标题/配图/日期丢了，看着「能用」
//   - 详情页把 404 当网络故障 -> 家长点一百次重试还是失败
//
// 这些都靠人眼看模拟器才能发现，而且很容易在下次改动里退化。
// 所以这里用「读源码 + 正则断言」把它们钉住。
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
    return fs.existsSync(path.join(ROOT, file))
}

// 去掉注释再断言。注释里会解释「为什么不能那样写」，
// 直接正则整段源码会把解释本身命中，得到假阳性。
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

// ================================================== ① 页面文件齐全
console.log('\n① 公告两个页面的四件套齐全')

const PAGE_FILES = [
    'subpackages/notice/list.js',
    'subpackages/notice/list.wxml',
    'subpackages/notice/list.wxss',
    'subpackages/notice/list.json',
    'subpackages/notice/detail.js',
    'subpackages/notice/detail.wxml',
    'subpackages/notice/detail.wxss',
    'subpackages/notice/detail.json'
]
PAGE_FILES.forEach((f) => ok(exists(f), `存在 ${f}`))

// ================================================== ② 路由注册
console.log('\n② app.json 在 notice 分包里注册了两个页面')

{
    // 2026-12-03 起公告页搬进了 subpackages/notice 分包：
    // 主包只剩 tabBar 三页 + login，其余全部下沉。
    // 所以这里不能再查 app.pages —— 公告页必须出现在 subPackages 里，
    // 而且要落在 root = 'subpackages/notice' 那个包里。
    const app = JSON.parse(read('app.json'))
    const subs = app.subPackages || app.subpackages || []
    const pack = subs.filter((p) => p.root === 'subpackages/notice')[0]
    ok(!!pack, 'app.json 有 root = subpackages/notice 的分包')
    if (pack) {
        ok(pack.pages.indexOf('list') >= 0, 'notice 分包含 list')
        ok(pack.pages.indexOf('detail') >= 0, 'notice 分包含 detail')
    }
    // 反向：公告页不能同时留在主包 pages 里，否则分包白做（页面仍占主包体积）
    ok(app.pages.indexOf('pages/notice/list') < 0,
        '主包 pages 里没有 pages/notice/list（真的下沉了）')
    ok(app.pages.indexOf('pages/notice/detail') < 0,
        '主包 pages 里没有 pages/notice/detail')

    // 公告页都自带 json，如果 app.json 再写 usingComponents 会互相覆盖
    const listCfg = JSON.parse(read('subpackages/notice/list.json'))
    eq(listCfg.navigationBarTitleText, '公告', '列表页标题')
    eq(listCfg.enablePullDownRefresh, true, '列表页开启下拉刷新（onPullDownRefresh 才有用）')
    const detailCfg = JSON.parse(read('subpackages/notice/detail.json'))
    eq(detailCfg.navigationBarTitleText, '公告详情', '详情页标题')
    // 详情页没有实现 onPullDownRefresh，开着下拉刷新会转圈但什么都不发生
    eq(detailCfg.enablePullDownRefresh, false,
        '详情页不开下拉刷新（页面没实现 onPullDownRefresh）')
}

// ============================================ ③ 接口键名
console.log('\n③ api 接口键名与调用方一致')

{
    // `settings.js` 里导出的键名是 2026-12-03 从 notice 改成 notices 的。
    // 漏改会导致 url = undefined + '1/'，报错信息完全不指向这里。
    const settings = stripComments(read('config/settings.js'))
    ok(/notices\s*:\s*rootUrl\s*\+\s*'\/notice\/'/.test(settings),
        'settings.js 导出 notices 键，指向 /notice/')

    const listSrc = stripComments(read('subpackages/notice/list.js'))
    const detailSrc = stripComments(read('subpackages/notice/detail.js'))
    ok(/api\.notices\b/.test(listSrc), '列表页用 api.notices')
    ok(/api\.notices\s*\+\s*this\._id\s*\+\s*'\//.test(detailSrc),
        '详情页用 api.notices + id + "/"')

    // 旧键名不能留：留着会让人以为有两套接口
    ok(/api\.notice\b/.test(listSrc + detailSrc) === false,
        '两个页面都没有用旧的 api.notice（单数）')
}

// ============================================ ④ 列表页逻辑
console.log('\n④ 列表页：四态与「失败时清空旧数据」')

{
    const src = stripComments(read('subpackages/notice/list.js'))

    ok(/state:\s*'loading'/.test(src), '初始 state 是 loading')
    ok(/'empty'/.test(src), '有 empty 态（接口通了但没公告，不是错误）')
    ok(/'error'/.test(src), '有 error 态')
    ok(/'ready'/.test(src), '有 ready 态')

    // 这条是回归点：先前课程列表页踩过「上次成功 6 条 -> 这次失败」，
    // 结果是上面写「加载失败」下面还列着 6 条，一屏之内自相矛盾。
    const catchBlock = src.slice(src.indexOf('.catch('))
    ok(/state:\s*'error'[\s\S]{0,80}notices:\s*\[\]/.test(catchBlock),
        '失败时同时清空 notices（不留上一轮的数据）')

    // 下拉刷新不该闪骨架屏
    ok(/hasRendered/.test(src),
        '下拉刷新用 hasRendered 判断，不按 length（empty 也是有效结果）')

    // 公开页面，绝不能有登录门槛
    ok(/logged/.test(src) === false, '列表页没有登录门槛（公告是公开内容）')
    ok(/getStorageSync\(['"]token/.test(src) === false, '列表页不读 token')

    // 页面路径（分包后是 /subpackages/notice/detail，不是 /pages/notice/detail）
    ok(/url:\s*'\/subpackages\/notice\/detail\?id='\s*\+\s*id/.test(src),
        'gotoDetail 跳到 /subpackages/notice/detail?id=')
}

// ============================================ ⑤ 详情页逻辑
console.log('\n⑤ 详情页：404 与网络故障要分开')

{
    const src = stripComments(read('subpackages/notice/detail.js'))

    // *** 关键回归点 ***
    // utils/request.js 里 HTTP 40x 的 err.type 是 'http' 不是 'business'。
    // 只判 business 会把「公告不存在」当成网络故障，
    // 页面显示「重试」，家长重试一百次也还是 404。
    ok(/err\.code\s*===\s*404/.test(src),
        '用 err.code === 404 判断「不存在」（不是 err.type）')
    ok(/'notfound'/.test(src), '有 notfound 态，与 error 分开')
    ok(/state:\s*'notfound'/.test(src), '没有 id 时直接进 notfound，不发请求')

    // 已下线要提示
    ok(/status\s*===\s*'offline'/.test(src), '识别 offline 状态')
    ok(/isOffline/.test(src), '把 isOffline 写进 data 供 WXML 用')

    // 正文分段
    ok(/toParagraphs\(notice\.content\)/.test(src),
        '正文用 toParagraphs 分段，不是直接塞 <text>')
    // 2026-12-28 下沉：公告详情改用本分包 ./text（主包那份零引用会被代码质量判掉）
    ok(/require\('\.\/text'\)/.test(src), '从本分包 ./text 引用 toParagraphs')
    ok(/utils\/text/.test(src) === false, '不再引用主包 utils/text')

    // 返回逻辑：分享进来时没有上一页，navigateBack 会失败
    ok(/getCurrentPages\(\)/.test(src), 'goBack 先看页面栈深度')
    ok(/pages\.length\s*>\s*1/.test(src), '栈里只有一页时改用 redirectTo')

    // 分享
    const shareFn = sliceFn(src, /onShareAppMessage\(\)\s*\{/)
    ok(/path:\s*'\/subpackages\/notice\/detail\?id='\s*\+\s*n\.id/.test(shareFn),
        '分享路径带 id，朋友点进来能直接看这条')
    // 分享路径必须和分包后的真实路径一致 —— 写成旧路径时，
    // 分享卡片点开是「页面不存在」，而且只在别人手机上才暴露
    ok(/\/pages\/notice/.test(shareFn) === false,
        '分享路径里没有残留 /pages/notice（分包后是 /subpackages/notice）')
}

// ============================================ ⑥ 首页公告卡
console.log('\n⑥ 首页公告卡：不再取 content 第一行')

{
    const jsSrc = stripComments(read('pages/index/index.js'))
    const wxmlSrc = stripComments(read('pages/index/index.wxml'))

    // *** 关键回归点 ***
    // 原先写的是 `res.notice && res.notice.content` —— 只拿到正文文本，
    // 标题、配图、日期全丢，而且卡片点不动。
    ok(/res\.notice\.content/.test(jsSrc) === false,
        '不再从 notice 里取 content')
    ok(/patch\.notice\s*=\s*notice/.test(jsSrc),
        '把整个 notice 对象存进 data（含 title/img/date_label）')

    ok(/notice:\s*null/.test(jsSrc),
        'data.notice 初值是 null（不是写死的欢迎语）')
    ok(/欢迎来到未蓝科技/.test(jsSrc) === false,
        '删掉了写死的欢迎语（没有公告时不该假装有通知）')

    // 卡片必须可点，且「关闭」不能和「看详情」抢事件
    ok(/bindtap="gotoNotice"/.test(wxmlSrc), '卡片绑定 gotoNotice')
    ok(/catchtap="closeNotice"/.test(wxmlSrc),
        '关闭按钮用 catchtap（用 bindtap 会冒泡到卡片，一点就跳详情）')
    ok(/noticeVisible\s*&&\s*notice/.test(wxmlSrc),
        '显隐条件是 noticeVisible && notice（否则接口未回来时闪空卡）')
    ok(/notice\.title/.test(wxmlSrc), '渲染标题')
    ok(/notice\.summary_text/.test(wxmlSrc), '渲染摘要')

    // 样式：摘要原来被 nowrap 截成单行
    const cssSrc = read('pages/index/index.wxss')
    // 类名的右边界不能只写 \b：`notice-text` 会命中 `notice-text-x`，
    // 于是「样式改名了但 WXML 还挂旧名」这种错测不出来。
    // 要求后面紧跟 `{`（允许空白/逗号，覆盖 `.a, .b {` 的写法）。
    const textRule = cssSrc.match(/\.notice-text\s*[,{][\s\S]*?\}/)
    ok(textRule, '存在 .notice-text 规则')
    if (textRule) {
        ok(/white-space:\s*nowrap/.test(textRule[0]) === false,
            '.notice-text 去掉了 white-space:nowrap')
        ok(/-webkit-line-clamp:\s*2/.test(textRule[0]),
            '.notice-text 改成两行截断')
    }
}

// ============================================ ⑦ WXSS class 覆盖
console.log('\n⑦ WXML 用到的 class 在 WXSS 里都有定义')

{
    // 小程序页面样式不跨页生效：直接抄别的页面的 class 名会「有 class 没样式」，
    // 且不报错、不警告，只能靠肉眼发现页面长得不对。
    const APP_WXSS = read('app.wxss')

    ;[
        ['subpackages/notice/list.wxml', 'subpackages/notice/list.wxss'],
        ['subpackages/notice/detail.wxml', 'subpackages/notice/detail.wxss'],
        // 首页也一起查：公告卡改样式时最容易出现「WXSS 改了名、WXML 还挂旧名」，
        // 这种错在模拟器上只表现为「这段文字没两行截断」，很容易被当成没生效。
        ['pages/index/index.wxml', 'pages/index/index.wxss']
    ].forEach(function (pair) {
        const wxml = stripComments(read(pair[0]))
        const own = read(pair[1])
        // 取 class="..." 里所有类名（含 a b c 多个）
        const used = new Set()
        const re = /class="([^"]*)"/g
        let m
        while ((m = re.exec(wxml)) !== null) {
            m[1].split(/\s+/).forEach((c) => {
                // 动态 class（`course-{{item.theme}}`、`{{item.collected ? 'x' : ''}}`）
                // 运行时才定值，源码里查不到样式，跳过。
                // 不跳的话会得到一堆 `banner-{{item.theme` 这种半截 token。
                if (!c || /[{}'":?]/.test(c)) return
                used.add(c)
            })
        }
        // hover-class 也算（tapable-hover 就是这么用的）
        const hre = /hover-class="([^"]*)"/g
        while ((m = hre.exec(wxml)) !== null) {
            m[1].split(/\s+/).forEach((c) => {
                if (!c || /[{}'":?]/.test(c)) return
                used.add(c)
            })
        }

        const missing = []
        used.forEach(function (c) {
            // 本页 WXSS 有，或 app.wxss 有（通用类），都算有定义。
            //
            // 右边界必须紧跟 `{` 或 `,`，不能只写 \b —— \b 会让
            // `.notice-text` 命中 `.notice-text-x`，于是「样式改名了、
            // WXML 还挂着旧名」这种错（正是本轮踩过的）测不出来。
            const defined = (css) =>
                new RegExp('\\.' + c + '\\s*[,{]').test(css)
            if (!defined(own) && !defined(APP_WXSS)) missing.push(c)
        })
        eq(missing, [], `${pair[0]} 的 class 全部有样式（缺的会列出）`)
    })
}

// ============================================ ⑧ 多行截断写法
console.log('\n⑧ 多行截断：clamp 必须配 -webkit-box')

{
    // 同一段里写两次 display 会后写覆盖先写；
    // clamp 又只能配 -webkit-box。两件事撞在一起时很容易写错。
    ;['subpackages/notice/list.wxss', 'pages/index/index.wxss'].forEach(function (f) {
        // 必须先剥 CSS 注释：解释「为什么不能写 display:block」的那段文字
        // 本身就会被 display: 正则命中，得到假阳性。
        const css = stripComments(read(f))
        const rules = css.match(/\.[a-z-]+\s*\{[^}]*\}/g) || []
        rules.forEach(function (rule) {
            if (!/-webkit-line-clamp/.test(rule)) return
            const name = rule.match(/^\.[a-z-]+/)[0]
            const displays = rule.match(/display:\s*([a-z-]+)/g) || []
            eq(displays.length, 1, `${f} 的 ${name} 只写了一次 display`)
            eq(/display:\s*-webkit-box/.test(rule), true,
                `${f} 的 ${name} 用 -webkit-box（clamp 依赖它）`)
            ok(/overflow:\s*hidden/.test(rule),
                `${f} 的 ${name} 有 overflow:hidden`)
        })
    })
}

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`)
process.exit(fail ? 1 : 0)
