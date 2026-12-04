// 课程列表
//
// 数据来源：GET /smart/courses/（匿名可读）
//
// 这一页为什么是公开的
// --------------------
// 课程介绍是招生内容，和首页「上课日常」同一性质 —— 家长、来访咨询的人
// 都应该能看，不需要登录。所以这一页**没有任何登录门槛**，
// 不要照抄课表/课时页那套 `logged` 判断。
//
// 为什么不做分页
// --------------
// 课程是有限集合（十几门量级），一次给完最简单。真多到需要分页时，
// 后端加 `?page_size=` 就行，这个页面的请求方式不用改。
//
// 「不闪骨架屏」这条规则和 activity 页一致：
// 下拉刷新时如果无条件切回 loading，页面会先白一下再变回来，
// 观感像「刷新把数据弄丢了又找回来」。
import api from '../../../config/settings'
import request from '../../../utils/request'
import { track } from '../../../utils/track'

// 封面缺失时的兜底配色
//
// 六门课里现在一条封面都没有（后台还没传图）。如果没封面就留一块灰底，
// 列表看起来像「加载失败」。这里按课程名算一个固定的渐变 ——
// 同一门课每次进来颜色都一样，家长翻两次不会觉得页面在乱变；
// 和首页 Banner 的渐变卡是同一种视觉语言，不会突兀。
//
// **为什么不用 id 取模。** 一开始是 ``id % 4``，实测发现现有 6 门课的
// id 是 2/3/10/11/12/13，取模后得到 2/3/2/3/0/1 —— 只用到 3 种颜色，
// 还有两对撞色。原因是 id 有跳跃（老的 2、3，新加的从 10 起），
// 而跳跃间隔恰好是 4 的倍数。
//
// **为什么不用列表下标。** 目录顺序一变（后台调了排序、下架了一门），
// 同一门课的颜色就跟着变，那是纯噪音。
//
// 按名字哈希：跟着内容走，改名才变，排序无关。
var COVER_TONES = [
    'tone-blue',
    'tone-mint',
    'tone-purple',
    'tone-amber'
]

// 简单字符串哈希
//
// **用 FNV-1a 而不是 djb2。** 先是用的 djb2（h*33+c），实测现有 6 个中文
// 课名算出来的低两位只有 3 种取值 —— mint 一次都没分到，blue 用了 3 次。
// 这是短字符串 + 小取模时 djb2 的已知弱点（乘数 33 与 4 不互质，
// 低位几乎不受影响）。
//
// FNV-1a 的乘数是质数 16777619，异或再乘，低位也能充分扩散。
// 仍然不追求密码学强度，只要「名字不同 → 结果尽量不同」。
//
// ``>>> 0`` 保证转成 32 位无符号数：JS 位运算得到的是有符号结果，
// 负数取模在 JS 里仍然是负的（``-3 % 4 === -3``），下标越界会拿到
// undefined，那时 CSS 类名就是 ``undefined``，封面变透明。
function hashOf(text) {
    var s = String(text || '')
    var h = 2166136261   // FNV offset basis
    for (var i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i)
        // FNV prime = 16777619。直接乘会超出 32 位精度，用移位组合：
        // h * 16777619 === h*1 + h*2 + h*2^24 + h*2^8 + h*2^8 ... 精确写法见下
        // 这里用 Math.imul 保证 32 位整数乘法不丢精度（小程序基础库支持）
        h = Math.imul(h, 16777619) >>> 0
    }
    return h >>> 0
}

function toneOf(name) {
    var s = String(name || '').trim()
    // 空名字直接给第一色，不走哈希。
    // 哈希函数对空串会返回初始值，于是「没有名字」被映射成一个
    // 具体的颜色 —— 纯属巧合，改一次常量就变了。这种情况该显式处理。
    if (!s) return COVER_TONES[0]
    return COVER_TONES[hashOf(s) % COVER_TONES.length]
}

// 名称首字，用于没封面时撑住画面
//
// 取「无人机基础」的「无」而不是前两个字：方块是正方形，
// 两个字会挤成一团。英文课名（C++信息学奥赛）取第一个字符「C」。
function initialOf(name) {
    var s = String(name || '').trim()
    if (!s) return '?'
    return s.slice(0, 1)
}

// 给每门课补上前端要用的两个派生字段
//
// 为什么不在 WXML 里直接算：WXML 的表达式里没有函数调用，
// 拼接字符串和取首字都做不到，只能在 JS 里先算好塞进 data。
function decorate(list) {
    return (list || []).map(function (c) {
        c.tone = toneOf(c.name)
        c.initial = initialOf(c.name)
        return c
    })
}

Page({
    data: {
        // 四态互斥：loading / ready / empty / error
        //
        // 用单个字符串而不是三个布尔位，是因为布尔位能组合出
        // 「loading=true 且 error=true」这种自相矛盾的状态，
        // 而 WXML 里一旦判断顺序写错，就会同时显示两块内容。
        state: 'loading',
        courses: []
    },

    onLoad() {
        this.fetchCourses()
    },

    onShow() {
        track('page_view', { page_id: 'courses' })
    },

    onPullDownRefresh() {
        this.fetchCourses().then(function () {
            wx.stopPullDownRefresh()
        })
    },

    // 下拉刷新不闪骨架屏：已经出过结果（含空结果）就保持原样，
    // 只让数据在后台换掉。首次进入才显示 loading。
    fetchCourses() {
        var that = this
        var hasRendered = this.data.state === 'ready' || this.data.state === 'empty'
        if (!hasRendered) {
            this.setData({ state: 'loading' })
        }

        return request({
            url: api.courses,
            showLoading: false,
            showError: false
        })
            .then(function (res) {
                var list = (res && res.courses) || []
                if (!list.length) {
                    // 接口通了但没有课：这不是错误，是「还没上架」。
                    // 不要降级成假数据 —— 那会让运营误以为已经配好了。
                    that.setData({ state: 'empty', courses: [] })
                    return
                }
                that.setData({ state: 'ready', courses: decorate(list) })
            })
            .catch(function (err) {
                console.log('[课程] 加载失败:', err && err.type, err && err.code)
                // 失败时清空旧数据。否则「上次成功 6 条 → 这次失败」
                // 会变成上面写「加载失败」、下面列着 6 门课，
                // 一屏之内自相矛盾。
                that.setData({ state: 'error', courses: [] })
            })
    },

    onRetry() {
        this.fetchCourses()
    },

    // 点卡片进详情
    //
    // id 从 dataset 取出来恒为字符串，而接口里是数字 ——
    // 详情页按 id 拼 URL，字符串数字拼进去没问题（后端 int 转换会处理），
    // 所以这里不做强制类型转换。
    gotoDetail(e) {
        var id = e.currentTarget.dataset.id
        if (!id) return
        track('feedback_action', { type: 'course_open', page_id: 'courses' })
        wx.navigateTo({ url: '/subpackages/course/courses/detail?id=' + id })
    }
})
